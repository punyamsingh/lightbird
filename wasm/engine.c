// Reads media packets and decodes audio, some video and picture subtitles with FFmpeg. JavaScript supplies the bytes
// through onRead, so a file is never copied whole.
//
// Functions marked ASYNC can wait for onRead. Asyncify allows one of them at a time
// per module instance, and no other call on the same Engine until it returns.

#include <emscripten.h>
#include <limits.h>
#include <math.h>
#include <stdint.h>

#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/bprint.h>
#include <libavutil/channel_layout.h>
#include <libavutil/opt.h>
#include <libavutil/pixdesc.h>
#include <libswresample/swresample.h>

#define IO_BUFFER (64 * 1024)
#define MAX_PLANES 8

// JavaScript reads this struct by offset. Keep doubles first and update wasm/README.md.
typedef struct PacketInfo {
  double pts, dts, duration;  // seconds, NaN when unknown
  uint8_t *data;
  int32_t size, stream, key;
} PacketInfo;

typedef struct Engine {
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
} Engine;

// Read by offset, like PacketInfo.
typedef struct AudioInfo {
  double pts;  // seconds, NaN when unknown
  int32_t samples, channels, rate;
  float *planes[MAX_PLANES];
} AudioInfo;

typedef struct AudioDecoder {
  AudioInfo info;
  AVCodecContext *codec;
  AVPacket *packet;
  AVFrame *frame;
  SwrContext *mixer;
  AVChannelLayout in_layout, out_layout;
  int in_format, in_rate, out_rate, max_channels;
  int capacity;
  uint8_t **planes;
} AudioDecoder;

// Read by offset, like PacketInfo.
typedef struct VideoInfo {
  double pts;  // seconds, NaN when unknown
  int32_t width, height;
  int32_t strides[3];
  uint8_t *planes[3];
} VideoInfo;

typedef struct VideoDecoder {
  VideoInfo info;
  AVCodecContext *codec;
  AVPacket *packet;
  AVFrame *frame;
} VideoDecoder;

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

static int is_aborted(void *opaque) { return ((Engine *)opaque)->aborted; }

static double seconds(int64_t value, AVRational base) {
  return value == AV_NOPTS_VALUE ? NAN : (double)value * av_q2d(base);
}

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

EMSCRIPTEN_KEEPALIVE void lb_audio_close(AudioDecoder *decoder) {
  if (!decoder) return;
  avcodec_free_context(&decoder->codec);
  av_packet_free(&decoder->packet);
  av_frame_free(&decoder->frame);
  swr_free(&decoder->mixer);
  av_channel_layout_uninit(&decoder->in_layout);
  av_channel_layout_uninit(&decoder->out_layout);
  if (decoder->planes) av_freep(&decoder->planes[0]);
  av_freep(&decoder->planes);
  av_free(decoder);
}

// Decodes to planar float. Media with more than max_channels is mixed down. rate 0
// keeps the media's sample rate. NULL when the codec is not in this build or its
// parameters are broken. The decoder can outlive the engine.
EMSCRIPTEN_KEEPALIVE AudioDecoder *lb_audio_open(Engine *engine, int index, int max_channels, int rate) {
  if (!engine->format || index < 0 || index >= (int)engine->format->nb_streams ||
      max_channels < 1 || max_channels > MAX_PLANES || rate < 0) return NULL;
  AVStream *stream = engine->format->streams[index];
  if (stream->codecpar->codec_type != AVMEDIA_TYPE_AUDIO) return NULL;
  const AVCodec *codec = avcodec_find_decoder(stream->codecpar->codec_id);
  AudioDecoder *decoder = codec ? av_mallocz(sizeof *decoder) : NULL;
  if (!decoder) return NULL;
  decoder->max_channels = max_channels;
  decoder->out_rate = rate;
  decoder->in_format = -1;
  decoder->codec = avcodec_alloc_context3(codec);
  decoder->packet = av_packet_alloc();
  decoder->frame = av_frame_alloc();
  if (decoder->codec && decoder->packet && decoder->frame &&
      avcodec_parameters_to_context(decoder->codec, stream->codecpar) >= 0) {
    // Input and output times are in microseconds, see lb_audio_send.
    decoder->codec->pkt_timebase = AV_TIME_BASE_Q;
    if (avcodec_open2(decoder->codec, codec, NULL) >= 0) return decoder;
  }
  lb_audio_close(decoder);
  return NULL;
}

// Returns where to copy a packet of this size before lb_audio_send.
EMSCRIPTEN_KEEPALIVE uint8_t *lb_audio_buffer(AudioDecoder *decoder, int size) {
  av_packet_unref(decoder->packet);
  return size > 0 && av_new_packet(decoder->packet, size) >= 0 ? decoder->packet->data : NULL;
}

// Sends the packet in lb_audio_buffer. Call lb_audio_receive until it returns 0 first.
EMSCRIPTEN_KEEPALIVE int lb_audio_send(AudioDecoder *decoder, double pts) {
  if (!decoder->packet->size) return AVERROR(EINVAL);
  decoder->packet->pts = isfinite(pts) ? llrint(pts * AV_TIME_BASE) : AV_NOPTS_VALUE;
  int error = avcodec_send_packet(decoder->codec, decoder->packet);
  av_packet_unref(decoder->packet);
  return error;
}

// Tells the decoder that no packets follow, so that it returns what it holds.
EMSCRIPTEN_KEEPALIVE int lb_audio_end(AudioDecoder *decoder) {
  return avcodec_send_packet(decoder->codec, NULL);
}

static int prepare_mixer(AudioDecoder *decoder, const AVFrame *frame) {
  if (decoder->mixer && decoder->in_format == frame->format && decoder->in_rate == frame->sample_rate &&
      !av_channel_layout_compare(&decoder->in_layout, &frame->ch_layout)) return 0;

  int channels = FFMIN(frame->ch_layout.nb_channels, decoder->max_channels);
  int rate = decoder->out_rate ? decoder->out_rate : frame->sample_rate;
  swr_free(&decoder->mixer);
  av_channel_layout_uninit(&decoder->out_layout);
  int error = av_channel_layout_copy(&decoder->in_layout, &frame->ch_layout);
  if (error < 0) return error;
  if (channels == frame->ch_layout.nb_channels) error = av_channel_layout_copy(&decoder->out_layout, &frame->ch_layout);
  else av_channel_layout_default(&decoder->out_layout, channels);
  if (error < 0) return error;
  error = swr_alloc_set_opts2(&decoder->mixer, &decoder->out_layout, AV_SAMPLE_FMT_FLTP, rate,
                              &frame->ch_layout, frame->format, frame->sample_rate, 0, NULL);
  if (error < 0) return error;
  // Keeps a downmix of loud channels from clipping.
  av_opt_set_double(decoder->mixer, "rematrix_maxval", 1.0, 0);
  if ((error = swr_init(decoder->mixer)) < 0) {
    swr_free(&decoder->mixer);
    return error;
  }
  decoder->in_format = frame->format;
  decoder->in_rate = frame->sample_rate;
  decoder->info.channels = channels;
  decoder->info.rate = rate;
  decoder->capacity = 0;
  return 0;
}

// Returns the number of samples per channel, described by the decoder's AudioInfo until
// the next call. 0 means send another packet, AVERROR_EOF that all audio is out.
EMSCRIPTEN_KEEPALIVE int lb_audio_receive(AudioDecoder *decoder) {
  AVFrame *frame = decoder->frame;
  int error = avcodec_receive_frame(decoder->codec, frame);
  if (error == AVERROR(EAGAIN)) return 0;
  if (error < 0) return error;
  if (frame->ch_layout.nb_channels < 1 || frame->sample_rate < 1) error = AVERROR_INVALIDDATA;
  else error = prepare_mixer(decoder, frame);
  if (error < 0) goto done;

  AudioInfo *info = &decoder->info;
  int64_t held = swr_get_delay(decoder->mixer, info->rate);
  int wanted = swr_get_out_samples(decoder->mixer, frame->nb_samples);
  if (wanted > decoder->capacity) {
    if (decoder->planes) av_freep(&decoder->planes[0]);
    av_freep(&decoder->planes);
    decoder->capacity = 0;
    error = av_samples_alloc_array_and_samples(&decoder->planes, NULL, info->channels, wanted, AV_SAMPLE_FMT_FLTP, 0);
    if (error < 0) goto done;
    decoder->capacity = wanted;
  }
  error = swr_convert(decoder->mixer, decoder->planes, decoder->capacity,
                      (const uint8_t **)frame->extended_data, frame->nb_samples);
  if (error < 0) goto done;
  info->pts = seconds(frame->best_effort_timestamp, AV_TIME_BASE_Q) - (double)held / info->rate;
  info->samples = error;
  for (int i = 0; i < info->channels; i++) info->planes[i] = (float *)decoder->planes[i];
done:
  av_frame_unref(frame);
  // The mixer can hold back a whole short frame. 0 would mean "send more".
  return error == 0 ? lb_audio_receive(decoder) : error;
}

// Call after a seek.
EMSCRIPTEN_KEEPALIVE void lb_audio_flush(AudioDecoder *decoder) {
  avcodec_flush_buffers(decoder->codec);
  av_packet_unref(decoder->packet);
  swr_free(&decoder->mixer);
}

EMSCRIPTEN_KEEPALIVE void lb_video_close(VideoDecoder *decoder) {
  if (!decoder) return;
  avcodec_free_context(&decoder->codec);
  av_packet_free(&decoder->packet);
  av_frame_free(&decoder->frame);
  av_free(decoder);
}

// NULL when the codec is not in this build or its parameters are broken. The decoder can
// outlive the engine.
EMSCRIPTEN_KEEPALIVE VideoDecoder *lb_video_open(Engine *engine, int index) {
  if (!engine->format || index < 0 || index >= (int)engine->format->nb_streams) return NULL;
  AVStream *stream = engine->format->streams[index];
  if (stream->codecpar->codec_type != AVMEDIA_TYPE_VIDEO) return NULL;
  const AVCodec *codec = avcodec_find_decoder(stream->codecpar->codec_id);
  VideoDecoder *decoder = codec ? av_mallocz(sizeof *decoder) : NULL;
  if (!decoder) return NULL;
  decoder->codec = avcodec_alloc_context3(codec);
  decoder->packet = av_packet_alloc();
  decoder->frame = av_frame_alloc();
  if (decoder->codec && decoder->packet && decoder->frame &&
      avcodec_parameters_to_context(decoder->codec, stream->codecpar) >= 0) {
    // Input and output times are in microseconds, see lb_video_send.
    decoder->codec->pkt_timebase = AV_TIME_BASE_Q;
    if (avcodec_open2(decoder->codec, codec, NULL) >= 0) return decoder;
  }
  lb_video_close(decoder);
  return NULL;
}

// Returns where to copy a packet of this size before lb_video_send.
EMSCRIPTEN_KEEPALIVE uint8_t *lb_video_buffer(VideoDecoder *decoder, int size) {
  av_packet_unref(decoder->packet);
  return size > 0 && av_new_packet(decoder->packet, size) >= 0 ? decoder->packet->data : NULL;
}

static int64_t microseconds(double value) {
  return isfinite(value) ? llrint(value * AV_TIME_BASE) : AV_NOPTS_VALUE;
}

// Sends the packet in lb_video_buffer. Call lb_video_receive until it returns 0 first.
EMSCRIPTEN_KEEPALIVE int lb_video_send(VideoDecoder *decoder, double pts, double dts, int key) {
  if (!decoder->packet->size) return AVERROR(EINVAL);
  decoder->packet->pts = microseconds(pts);
  decoder->packet->dts = microseconds(dts);
  if (key) decoder->packet->flags |= AV_PKT_FLAG_KEY;
  int error = avcodec_send_packet(decoder->codec, decoder->packet);
  av_packet_unref(decoder->packet);
  return error;
}

// Tells the decoder that no packets follow, so that it returns what it holds.
EMSCRIPTEN_KEEPALIVE int lb_video_end(VideoDecoder *decoder) {
  return avcodec_send_packet(decoder->codec, NULL);
}

// 1 for a picture, described by the decoder's VideoInfo until the next call. 0 means send
// another packet, AVERROR_EOF that all pictures are out. Pictures are YUV 4:2:0 with 8 bits,
// and others fail with AVERROR_PATCHWELCOME.
EMSCRIPTEN_KEEPALIVE int lb_video_receive(VideoDecoder *decoder) {
  AVFrame *frame = decoder->frame;
  int error = avcodec_receive_frame(decoder->codec, frame);
  if (error == AVERROR(EAGAIN)) return 0;
  if (error < 0) return error;
  if (frame->format != AV_PIX_FMT_YUV420P && frame->format != AV_PIX_FMT_YUVJ420P) {
    av_frame_unref(frame);
    return AVERROR_PATCHWELCOME;
  }
  VideoInfo *info = &decoder->info;
  info->pts = seconds(frame->best_effort_timestamp, AV_TIME_BASE_Q);
  info->width = frame->width;
  info->height = frame->height;
  for (int i = 0; i < 3; i++) {
    info->strides[i] = frame->linesize[i];
    info->planes[i] = frame->data[i];
  }
  return 1;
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
