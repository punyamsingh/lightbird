// Reads media packets and decodes audio, some video and picture subtitles with FFmpeg. What decodes the
// first two is in decoders.h. JavaScript supplies the bytes
// through onRead, so a file is never copied whole.
//
// Functions marked ASYNC can wait for onRead. Asyncify allows one of them at a time
// per module instance, and no other call on the same Engine until it returns.

#include <limits.h>

#include <libavformat/avformat.h>
#include <libavutil/bprint.h>
#include <libavutil/pixdesc.h>

#include "decoders.h"

#define IO_BUFFER (64 * 1024)

// JavaScript reads this struct by offset. Keep doubles first and update wasm/README.md.
typedef struct PacketInfo {
  double pts, dts, duration;  // seconds, NaN when unknown
  uint8_t *data;
  int32_t size, stream, key;
} PacketInfo;

struct Engine {
  PacketInfo info;
  int id;
  int64_t size, position;  // size is -1 when unknown
  int aborted;
  AVFormatContext *format;
  AVPacket *packet;
  AVBPrint text;
  // See lb_picture_order.
  AVCodecParserContext *parser;
  AVCodecContext *parsed;
};

// Read by offset, like PacketInfo.
typedef struct SubtitleInfo {
  double start, end;  // seconds, end is NaN when only the next screen ends it
  int32_t width, height;  // of the screen that the pictures lie on, 0 when unknown
  int32_t pictures;
} SubtitleInfo;

// Read by offset, like PacketInfo.
typedef struct SubtitlePicture {
  int32_t x, y, width, height, stride;
  uint8_t *pixels;  // one byte each, an index into the colours
  uint8_t *colours;  // 256 times blue, green, red and alpha
} SubtitlePicture;

typedef struct SubtitleDecoder {
  SubtitleInfo info;
  SubtitlePicture picture;
  AVCodecContext *codec;
  AVPacket *packet;
  AVSubtitle screen;
} SubtitleDecoder;

// Resolves to the number of bytes written, 0 at the end, or a negative number on failure.
EM_ASYNC_JS(int, js_read, (int id, uint8_t *to, double offset, int size), {
  try {
    const bytes = await Module.onRead(id, offset, size);
    HEAPU8.set(bytes, to);
    return bytes.length;
  } catch {
    return -1;
  }
});

static int read_bytes(void *opaque, uint8_t *to, int size) {
  Engine *engine = opaque;
  if (engine->aborted) return AVERROR_EXIT;
  int count = js_read(engine->id, to, (double)engine->position, size);
  if (engine->aborted) return AVERROR_EXIT;
  if (count < 0) return AVERROR(EIO);
  if (count == 0) return AVERROR_EOF;
  engine->position += count;
  return count;
}

static int64_t seek_bytes(void *opaque, int64_t offset, int whence) {
  Engine *engine = opaque;
  whence &= ~AVSEEK_FORCE;
  if (whence == AVSEEK_SIZE) return engine->size >= 0 ? engine->size : AVERROR(ENOSYS);
  if (whence == SEEK_CUR) offset += engine->position;
  else if (whence == SEEK_END && engine->size >= 0) offset += engine->size;
  else if (whence != SEEK_SET) return AVERROR(EINVAL);
  if (offset < 0) return AVERROR(EINVAL);
  return engine->position = offset;
}

static const AVCodecParameters *stream_parameters(Engine *engine, int index) {
  return engine->format && index >= 0 && index < (int)engine->format->nb_streams
    ? engine->format->streams[index]->codecpar : NULL;
}

static int is_aborted(void *opaque) { return ((Engine *)opaque)->aborted; }

EMSCRIPTEN_KEEPALIVE Engine *lb_create(int id) {
  Engine *engine = av_mallocz(sizeof *engine);
  if (!engine) return NULL;
  engine->id = id;
  av_bprint_init(&engine->text, 0, AV_BPRINT_SIZE_UNLIMITED);
  engine->packet = av_packet_alloc();
  if (!engine->packet) av_freep(&engine);
  return engine;
}

// Open reads fail and the call that waits for them returns AVERROR_EXIT.
EMSCRIPTEN_KEEPALIVE void lb_abort(Engine *engine) { engine->aborted = 1; }

static void close_parser(Engine *engine) {
  av_parser_close(engine->parser);
  engine->parser = NULL;
  avcodec_free_context(&engine->parsed);
}

static void close_input(Engine *engine) {
  close_parser(engine);
  AVIOContext *io = engine->format ? engine->format->pb : NULL;
  avformat_close_input(&engine->format);
  if (io) {
    av_freep(&io->buffer);
    avio_context_free(&io);
  }
}

EMSCRIPTEN_KEEPALIVE void lb_destroy(Engine *engine) {
  if (!engine) return;
  close_input(engine);
  av_packet_free(&engine->packet);
  av_bprint_finalize(&engine->text, NULL);
  av_free(engine);
}

// ASYNC. size is -1 when unknown. probe_bytes limits how much is read to identify
// streams whose headers are incomplete.
EMSCRIPTEN_KEEPALIVE int lb_open(Engine *engine, double size, int probe_bytes) {
  engine->size = (int64_t)size;
  uint8_t *buffer = av_malloc(IO_BUFFER);
  AVIOContext *io = buffer
    ? avio_alloc_context(buffer, IO_BUFFER, 0, engine, read_bytes, NULL, seek_bytes) : NULL;
  engine->format = io ? avformat_alloc_context() : NULL;
  if (!engine->format) {
    if (io) av_freep(&io->buffer);
    else av_free(buffer);
    avio_context_free(&io);
    return AVERROR(ENOMEM);
  }
  engine->format->pb = io;
  engine->format->flags |= AVFMT_FLAG_CUSTOM_IO;
  engine->format->interrupt_callback = (AVIOInterruptCB){ is_aborted, engine };
  if (probe_bytes > 0) engine->format->probesize = probe_bytes;

  int error = avformat_open_input(&engine->format, NULL, NULL, NULL);
  if (error < 0) {
    // The failed open freed the context but leaves custom IO to the caller.
    av_freep(&io->buffer);
    avio_context_free(&io);
    return error;
  }
  error = avformat_find_stream_info(engine->format, NULL);
  if (engine->aborted) error = AVERROR_EXIT;
  if (error < 0) close_input(engine);
  return error < 0 ? error : 0;
}

static void write_string(AVBPrint *out, const char *value) {
  av_bprint_chars(out, '"', 1);
  for (const unsigned char *c = (const unsigned char *)value; *c; c++) {
    if (*c == '"' || *c == '\\') av_bprintf(out, "\\%c", *c);
    else if (*c < 0x20) av_bprintf(out, "\\u%04x", *c);
    else av_bprint_chars(out, *c, 1);
  }
  av_bprint_chars(out, '"', 1);
}

static void write_field(AVBPrint *out, const char *name, const char *value) {
  if (!value) return;
  av_bprintf(out, ",\"%s\":", name);
  write_string(out, value);
}

static void write_tag(AVBPrint *out, const char *name, AVDictionary *tags, const char *key) {
  const AVDictionaryEntry *entry = av_dict_get(tags, key, NULL, 0);
  if (entry) write_field(out, name, entry->value);
}

static void write_time(AVBPrint *out, const char *name, double value) {
  if (isfinite(value)) av_bprintf(out, ",\"%s\":%.6f", name, value);
}

// JSON that stays valid until the next lb_describe or lb_destroy.
EMSCRIPTEN_KEEPALIVE const char *lb_describe(Engine *engine) {
  AVFormatContext *format = engine->format;
  AVBPrint *out = &engine->text;
  av_bprint_clear(out);
  if (!format) return "{}";
  av_bprintf(out, "{\"format\":");
  write_string(out, format->iformat->name);
  write_time(out, "duration", seconds(format->duration, AV_TIME_BASE_Q));
  write_time(out, "start", seconds(format->start_time, AV_TIME_BASE_Q));
  av_bprintf(out, ",\"streams\":[");
  for (unsigned i = 0; i < format->nb_streams; i++) {
    AVStream *stream = format->streams[i];
    AVCodecParameters *codec = stream->codecpar;
    const char *type = av_get_media_type_string(codec->codec_type);
    av_bprintf(out, "%s{\"index\":%u,\"type\":", i ? "," : "", i);
    write_string(out, type ? type : "unknown");
    write_field(out, "codec", avcodec_get_name(codec->codec_id));
    write_field(out, "profileName", avcodec_profile_name(codec->codec_id, codec->profile));
    write_tag(out, "language", stream->metadata, "language");
    write_tag(out, "title", stream->metadata, "title");
    write_time(out, "duration", seconds(stream->duration, stream->time_base));
    av_bprintf(out, ",\"profile\":%d,\"level\":%d,\"bitRate\":%lld,\"extradata\":%u,\"extradataSize\":%d",
               codec->profile, codec->level, (long long)codec->bit_rate,
               (unsigned)(uintptr_t)codec->extradata, codec->extradata_size);
    av_bprintf(out, ",\"default\":%s,\"forced\":%s,\"attachedPicture\":%s",
               stream->disposition & AV_DISPOSITION_DEFAULT ? "true" : "false",
               stream->disposition & AV_DISPOSITION_FORCED ? "true" : "false",
               stream->disposition & AV_DISPOSITION_ATTACHED_PIC ? "true" : "false");
    if (codec->codec_type == AVMEDIA_TYPE_VIDEO) {
      AVRational rate = stream->avg_frame_rate.num ? stream->avg_frame_rate : stream->r_frame_rate;
      av_bprintf(out, ",\"width\":%d,\"height\":%d,\"decodable\":%s", codec->width, codec->height,
                 avcodec_find_decoder(codec->codec_id) ? "true" : "false");
      if (rate.num && rate.den) write_time(out, "frameRate", av_q2d(rate));
      AVRational shape = av_guess_sample_aspect_ratio(format, stream, NULL);
      if (shape.num > 0 && shape.den > 0) av_bprintf(out, ",\"pixelShape\":[%d,%d]", shape.num, shape.den);
      write_field(out, "pixelFormat", av_get_pix_fmt_name(codec->format));
      write_field(out, "primaries", av_color_primaries_name(codec->color_primaries));
      write_field(out, "transfer", av_color_transfer_name(codec->color_trc));
      write_field(out, "matrix", av_color_space_name(codec->color_space));
      write_field(out, "range", av_color_range_name(codec->color_range));
    } else if (codec->codec_type == AVMEDIA_TYPE_AUDIO) {
      char layout[64] = "";
      av_channel_layout_describe(&codec->ch_layout, layout, sizeof layout);
      av_bprintf(out, ",\"channels\":%d,\"sampleRate\":%d,\"decodable\":%s",
                 codec->ch_layout.nb_channels, codec->sample_rate,
                 avcodec_find_decoder(codec->codec_id) ? "true" : "false");
      write_field(out, "layout", layout);
    } else if (codec->codec_type == AVMEDIA_TYPE_SUBTITLE) {
      av_bprintf(out, ",\"decodable\":%s", avcodec_find_decoder(codec->codec_id) ? "true" : "false");
    }
    av_bprint_chars(out, '}', 1);
  }
  av_bprintf(out, "],\"chapters\":[");
  for (unsigned i = 0; i < format->nb_chapters; i++) {
    AVChapter *chapter = format->chapters[i];
    av_bprintf(out, "%s{\"index\":%u", i ? "," : "", i);
    write_time(out, "start", seconds(chapter->start, chapter->time_base));
    write_time(out, "end", seconds(chapter->end, chapter->time_base));
    write_tag(out, "title", chapter->metadata, "title");
    av_bprint_chars(out, '}', 1);
  }
  av_bprintf(out, "]}");
  return av_bprint_is_complete(out) ? out->str : NULL;
}

// What an add-on's lb_source takes: the number of bytes, the version of libavcodec, the parameters as they
// are in memory, and the codec's own header. Valid until the next lb_params, lb_describe or lb_destroy.
EMSCRIPTEN_KEEPALIVE const char *lb_params(Engine *engine, int index) {
  const AVCodecParameters *from = stream_parameters(engine, index);
  if (!from) return NULL;
  AVCodecParameters copy = *from;
  // Pointers mean nothing in another memory.
  copy.extradata = NULL;
  copy.coded_side_data = NULL;
  copy.nb_coded_side_data = 0;
  copy.ch_layout.opaque = NULL;
  if (copy.ch_layout.order == AV_CHANNEL_ORDER_CUSTOM) {
    copy.ch_layout.order = AV_CHANNEL_ORDER_UNSPEC;
    copy.ch_layout.u.mask = 0;
  }
  uint32_t start[2] = { sizeof start + sizeof copy + from->extradata_size, avcodec_version() };
  AVBPrint *out = &engine->text;
  av_bprint_clear(out);
  av_bprint_append_data(out, (const char *)start, sizeof start);
  av_bprint_append_data(out, (const char *)&copy, sizeof copy);
  av_bprint_append_data(out, (const char *)from->extradata, from->extradata_size);
  return av_bprint_is_complete(out) ? out->str : NULL;
}

// Packets of a stream that is off are skipped. All streams start on.
EMSCRIPTEN_KEEPALIVE int lb_select(Engine *engine, int stream, int on) {
  if (!engine->format || stream < 0 || stream >= (int)engine->format->nb_streams) return AVERROR(EINVAL);
  engine->format->streams[stream]->discard = on ? AVDISCARD_DEFAULT : AVDISCARD_ALL;
  return 0;
}

// ASYNC. 1 for a packet, 0 at the end. The engine's PacketInfo describes the packet
// until the next call.
EMSCRIPTEN_KEEPALIVE int lb_read_packet(Engine *engine) {
  if (!engine->format) return AVERROR(EINVAL);
  AVPacket *packet = engine->packet;
  int error;
  do {
    av_packet_unref(packet);
    error = av_read_frame(engine->format, packet);
    if (engine->aborted) return AVERROR_EXIT;
    // Opening the media queues packets of every stream, also of those switched off since.
  } while (error >= 0 && engine->format->streams[packet->stream_index]->discard >= AVDISCARD_ALL);
  // A failed read must not look like the end of the media.
  if (error == AVERROR_EOF && engine->format->pb->error < 0 && engine->format->pb->error != AVERROR_EOF) {
    error = engine->format->pb->error;
  }
  if (error == AVERROR_EOF) return 0;
  if (error < 0) return error;
  AVRational base = engine->format->streams[packet->stream_index]->time_base;
  engine->info = (PacketInfo){
    .pts = seconds(packet->pts, base),
    .dts = seconds(packet->dts, base),
    .duration = packet->duration > 0 ? seconds(packet->duration, base) : NAN,
    .data = packet->data,
    .size = packet->size,
    .stream = packet->stream_index,
    .key = !!(packet->flags & AV_PKT_FLAG_KEY),
  };
  return 1;
}

// Where the last packet is shown among the others, for H.264 in containers that do not say when,
// such as AVI. Numbers start again at a key frame. INT_MIN when unknown. Needs every packet of the
// stream from a key frame on.
EMSCRIPTEN_KEEPALIVE int lb_picture_order(Engine *engine) {
  AVPacket *packet = engine->packet;
  if (!engine->format || !packet->size) return INT_MIN;
  const AVCodecParameters *codec = engine->format->streams[packet->stream_index]->codecpar;
  if (codec->codec_id != AV_CODEC_ID_H264) return INT_MIN;
  if (!engine->parser) {
    engine->parser = av_parser_init(AV_CODEC_ID_H264);
    engine->parsed = avcodec_alloc_context3(NULL);
    if (!engine->parser || !engine->parsed || avcodec_parameters_to_context(engine->parsed, codec) < 0) {
      close_parser(engine);
      return INT_MIN;
    }
    engine->parser->flags |= PARSER_FLAG_COMPLETE_FRAMES;
  }
  uint8_t *data;
  int size;
  av_parser_parse2(engine->parser, engine->parsed, &data, &size, packet->data, packet->size,
                   AV_NOPTS_VALUE, AV_NOPTS_VALUE, 0);
  return engine->parser->output_picture_number;
}

// ASYNC. Moves to the last key frame at or before time.
EMSCRIPTEN_KEEPALIVE int lb_seek(Engine *engine, int stream, double time) {
  if (!engine->format || stream < 0 || stream >= (int)engine->format->nb_streams || !isfinite(time)) {
    return AVERROR(EINVAL);
  }
  av_packet_unref(engine->packet);
  close_parser(engine);
  // A read error from before the seek must not end the next read.
  engine->format->pb->error = 0;
  engine->format->pb->eof_reached = 0;
  int64_t target = (int64_t)floor(time / av_q2d(engine->format->streams[stream]->time_base));
  int error = av_seek_frame(engine->format, stream, target, AVSEEK_FLAG_BACKWARD);
  return engine->aborted ? AVERROR_EXIT : error < 0 ? error : 0;
}

EMSCRIPTEN_KEEPALIVE void lb_subtitle_close(SubtitleDecoder *decoder) {
  if (!decoder) return;
  avsubtitle_free(&decoder->screen);
  avcodec_free_context(&decoder->codec);
  av_packet_free(&decoder->packet);
  av_free(decoder);
}

// For subtitles that are pictures. NULL when the codec is not in this build or its parameters
// are broken. The decoder can outlive the engine.
EMSCRIPTEN_KEEPALIVE SubtitleDecoder *lb_subtitle_open(Engine *engine, int index) {
  if (!engine->format || index < 0 || index >= (int)engine->format->nb_streams) return NULL;
  AVStream *stream = engine->format->streams[index];
  if (stream->codecpar->codec_type != AVMEDIA_TYPE_SUBTITLE) return NULL;
  const AVCodec *codec = avcodec_find_decoder(stream->codecpar->codec_id);
  SubtitleDecoder *decoder = codec ? av_mallocz(sizeof *decoder) : NULL;
  if (!decoder) return NULL;
  decoder->codec = avcodec_alloc_context3(codec);
  decoder->packet = av_packet_alloc();
  if (decoder->codec && decoder->packet &&
      avcodec_parameters_to_context(decoder->codec, stream->codecpar) >= 0) {
    // Input and output times are in microseconds, see lb_subtitle_send.
    decoder->codec->pkt_timebase = AV_TIME_BASE_Q;
    if (avcodec_open2(decoder->codec, codec, NULL) >= 0) return decoder;
  }
  lb_subtitle_close(decoder);
  return NULL;
}

// Returns where to copy a packet of this size before lb_subtitle_send.
EMSCRIPTEN_KEEPALIVE uint8_t *lb_subtitle_buffer(SubtitleDecoder *decoder, int size) {
  av_packet_unref(decoder->packet);
  return size > 0 && av_new_packet(decoder->packet, size) >= 0 ? decoder->packet->data : NULL;
}

// Decodes the packet in lb_subtitle_buffer. 1 for a screen, described by the decoder's
// SubtitleInfo until the next call. It replaces the one before, and can be empty. 0 means
// that the packet was only a part of one.
EMSCRIPTEN_KEEPALIVE int lb_subtitle_send(SubtitleDecoder *decoder, double pts) {
  if (!decoder->packet->size) return AVERROR(EINVAL);
  AVSubtitle *screen = &decoder->screen;
  avsubtitle_free(screen);
  decoder->packet->pts = microseconds(pts);
  int found = 0;
  int error = avcodec_decode_subtitle2(decoder->codec, screen, &found, decoder->packet);
  av_packet_unref(decoder->packet);
  if (error < 0) return error;
  if (!found) return 0;
  double time = seconds(screen->pts, AV_TIME_BASE_Q);
  decoder->info = (SubtitleInfo){
    .start = time + screen->start_display_time / 1000.0,
    .end = screen->end_display_time && screen->end_display_time != UINT32_MAX
      ? time + screen->end_display_time / 1000.0 : NAN,
    .width = decoder->codec->width,
    .height = decoder->codec->height,
    .pictures = screen->num_rects,
  };
  return 1;
}

// One picture of the last screen, until the next call. Its size is 0 where it is damaged.
EMSCRIPTEN_KEEPALIVE SubtitlePicture *lb_subtitle_picture(SubtitleDecoder *decoder, int index) {
  if (index < 0 || index >= (int)decoder->screen.num_rects) return NULL;
  const AVSubtitleRect *rect = decoder->screen.rects[index];
  int drawn = rect->type == SUBTITLE_BITMAP && rect->data[0] && rect->data[1];
  decoder->picture = (SubtitlePicture){
    .x = rect->x, .y = rect->y,
    .width = drawn ? rect->w : 0, .height = drawn ? rect->h : 0,
    .stride = rect->linesize[0],
    .pixels = rect->data[0],
    .colours = rect->data[1],
  };
  return &decoder->picture;
}

// The message stays valid until the next call.
EMSCRIPTEN_KEEPALIVE const char *lb_error(int code) {
  static char message[AV_ERROR_MAX_STRING_SIZE];
  return av_make_error_string(message, sizeof message, code);
}

EMSCRIPTEN_KEEPALIVE const char *lb_version(void) { return av_version_info(); }

int main(void) {
  av_log_set_level(AV_LOG_QUIET);
  return 0;
}
