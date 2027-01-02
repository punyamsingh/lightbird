// Temporary: engine.c with what an add-on needs (full.c), or a decoder without a reader (pack.c).
import { readFileSync, writeFileSync } from 'node:fs';

const [kind, pack = ''] = process.argv.slice(2);
const code = readFileSync('engine.c', 'utf8').replaceAll('\r\n', '\n')
  // Ten bits become eight, as the player needs them.
  .replace(`  if (frame->format != AV_PIX_FMT_YUV420P &&`, `  if (frame->format == AV_PIX_FMT_YUV420P10) {
    for (int i = 0; i < 3; i++) {
      int w = i ? (frame->width + 1) >> 1 : frame->width, h = i ? (frame->height + 1) >> 1 : frame->height;
      for (int y = 0; y < h; y++) {
        uint8_t *to = frame->data[i] + y * frame->linesize[i];
        const uint16_t *from = (const uint16_t *)to;
        for (int x = 0; x < w; x++) tenbit[x] = from[x] >> 2;
        memcpy(out10[i] + y * w, tenbit, w);
      }
      frame->linesize[i] = w;
    }
    for (int i = 0; i < 3; i++) frame->data[i] = out10[i];
  } else if (frame->format != AV_PIX_FMT_YUV420P &&`)
  .replace('EMSCRIPTEN_KEEPALIVE int lb_video_receive', `static uint8_t tenbit[8192];
static uint8_t *out10[3];
static int planes10(const AVFrame *frame) {
  if (frame->format != AV_PIX_FMT_YUV420P10 || out10[0]) return 0;
  for (int i = 0; i < 3; i++) if (!(out10[i] = av_malloc(frame->width * frame->height))) return -1;
  return 0;
}
EMSCRIPTEN_KEEPALIVE int lb_video_receive`)
  .replace('  if (error < 0) return error;\n  if (frame->format == AV_PIX', '  if (error < 0) return error;\n  if (planes10(frame)) return -1;\n  if (frame->format == AV_PIX');
if (!code.includes('planes10(frame))')) throw new Error('ten bits');
const at = (text, from = 0) => {
  const found = code.indexOf(text, from);
  if (found < 0) throw new Error(`engine.c has no "${text}"`);
  return found;
};
const subtitles = `
typedef struct SubtitleDecoder {
  double pts, start, end;
  int32_t count, width, height;
  AVCodecContext *codec;
  AVPacket *packet;
  AVSubtitle now;
} SubtitleDecoder;
EMSCRIPTEN_KEEPALIVE SubtitleDecoder *lb_subtitle_open(Engine *engine, int index) {
  const AVCodecParameters *from = engine->format->streams[index]->codecpar;
  const AVCodec *codec = avcodec_find_decoder(from->codec_id);
  if (!codec || from->codec_type != AVMEDIA_TYPE_SUBTITLE) return NULL;
  SubtitleDecoder *decoder = av_mallocz(sizeof *decoder);
  decoder->codec = avcodec_alloc_context3(codec);
  decoder->packet = av_packet_alloc();
  if (avcodec_parameters_to_context(decoder->codec, from) < 0) return NULL;
  decoder->codec->pkt_timebase = AV_TIME_BASE_Q;
  return avcodec_open2(decoder->codec, codec, NULL) < 0 ? NULL : decoder;
}
EMSCRIPTEN_KEEPALIVE uint8_t *lb_subtitle_buffer(SubtitleDecoder *decoder, int size) {
  av_packet_unref(decoder->packet);
  return size > 0 && av_new_packet(decoder->packet, size) >= 0 ? decoder->packet->data : NULL;
}
// 1 when there is a new screen, which can be empty.
EMSCRIPTEN_KEEPALIVE int lb_subtitle_send(SubtitleDecoder *decoder, double pts) {
  int got = 0;
  decoder->packet->pts = isfinite(pts) ? llrint(pts * AV_TIME_BASE) : AV_NOPTS_VALUE;
  avsubtitle_free(&decoder->now);
  int error = avcodec_decode_subtitle2(decoder->codec, &decoder->now, &got, decoder->packet);
  if (error < 0 || !got) return error < 0 ? error : 0;
  decoder->pts = seconds(decoder->now.pts, AV_TIME_BASE_Q);
  decoder->start = decoder->now.start_display_time / 1000.0;
  decoder->end = decoder->now.end_display_time / 1000.0;
  decoder->count = decoder->now.num_rects;
  decoder->width = decoder->codec->width;
  decoder->height = decoder->codec->height;
  return 1;
}
EMSCRIPTEN_KEEPALIVE int32_t *lb_subtitle_rect(SubtitleDecoder *decoder, int i) {
  static int32_t out[7];
  AVSubtitleRect *r = decoder->now.rects[i];
  out[0] = r->x; out[1] = r->y; out[2] = r->w; out[3] = r->h; out[4] = r->linesize[0];
  out[5] = (int32_t)(uintptr_t)r->data[0]; out[6] = (int32_t)(uintptr_t)r->data[1];
  return out;
}
`;
const params = `
// The size, the parameters as they are in memory, and the extradata. For a pack of the same FFmpeg only.
EMSCRIPTEN_KEEPALIVE uint8_t *lb_params(Engine *engine, int index) {
  const AVCodecParameters *from = engine->format->streams[index]->codecpar;
  int32_t size = 4 + sizeof *from + from->extradata_size;
  uint8_t *out = av_malloc(size);
  if (!out) return NULL;
  memcpy(out, &size, 4);
  memcpy(out + 4, from, sizeof *from);
  if (from->extradata_size) memcpy(out + 4 + sizeof *from, from->extradata, from->extradata_size);
  return out;
}
`;
const audio = at('EMSCRIPTEN_KEEPALIVE void lb_audio_close');
const video = at('EMSCRIPTEN_KEEPALIVE void lb_video_close');
const end = at('// The message stays valid until the next call.');
const tail = code.slice(end);
const withString = (text) => text.replace('#include <stdint.h>\n', '#include <stdint.h>\n#include <string.h>\n');

if (kind === 'full') {
  writeFileSync('full.c', withString(`${code.slice(0, end)}${params}${pack.includes('subtitles') ? subtitles : ''}\n${tail}`));
} else {
  const structs = code.slice(at('// Read by offset, like PacketInfo.'), at('// Resolves to the number of bytes written'));
  writeFileSync('pack.c', withString(`#include <emscripten.h>
#include <math.h>
#include <stdint.h>

#include <libavcodec/avcodec.h>
#include <libavutil/channel_layout.h>
#include <libavutil/avutil.h>
#include <libavutil/error.h>
#include <libavutil/log.h>
#include <libavutil/mem.h>
#include <libavutil/opt.h>
${pack.includes('audio') ? '#include <libswresample/swresample.h>' : 'struct SwrContext; typedef struct SwrContext SwrContext;'}
#define MAX_PLANES 8

// Stands in for the reader, so that the functions below are the same as in the engine.
typedef struct AVStream { AVCodecParameters *codecpar; } AVStream;
typedef struct Format { unsigned nb_streams; AVStream *streams[1]; } Format;
typedef struct Engine { Format *format; } Engine;

EMSCRIPTEN_KEEPALIVE Engine *lb_source(const uint8_t *params) {
  Engine *engine = av_mallocz(sizeof *engine);
  Format *format = engine->format = av_mallocz(sizeof *format);
  AVStream *stream = format->streams[0] = av_mallocz(sizeof *stream);
  AVCodecParameters *to = stream->codecpar = avcodec_parameters_alloc();
  format->nb_streams = 1;
  memcpy(to, params + 4, sizeof *to);
  to->coded_side_data = NULL;
  to->nb_coded_side_data = 0;
  to->ch_layout.opaque = NULL;
  if (to->ch_layout.order == AV_CHANNEL_ORDER_CUSTOM) {
    to->ch_layout.order = AV_CHANNEL_ORDER_UNSPEC;
    to->ch_layout.u.mask = 0;
  }
  to->extradata = NULL;
  if (to->extradata_size) {
    to->extradata = av_mallocz(to->extradata_size + AV_INPUT_BUFFER_PADDING_SIZE);
    memcpy(to->extradata, params + 4 + sizeof *to, to->extradata_size);
  }
  return engine;
}

static double seconds(int64_t value, AVRational base) {
  return value == AV_NOPTS_VALUE ? NAN : (double)value * av_q2d(base);
}

${structs}
${pack.includes('audio') ? code.slice(audio, video) : ''}
${pack.includes('video') ? code.slice(video, end) : ''}
${pack.includes('subtitles') ? subtitles : ''}
${tail}`));
}
