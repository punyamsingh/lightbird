// Temporary: cuts engine.c into a reader without decoders, or a decoder without a reader.
import { readFileSync, writeFileSync } from 'node:fs';

const [kind, pack = ''] = process.argv.slice(2);
if (kind === 'engine') process.exit();
const code = readFileSync('engine.c', 'utf8').replaceAll('\r\n', '\n');
const at = (text, from = 0) => {
  const found = code.indexOf(text, from);
  if (found < 0) throw new Error(`engine.c has no "${text}"`);
  return found;
};
const audio = at('EMSCRIPTEN_KEEPALIVE void lb_audio_close');
const video = at('EMSCRIPTEN_KEEPALIVE void lb_video_close');
const tail = code.slice(at('// The message stays valid until the next call.'));

if (kind === 'core') {
  const reader = code.slice(0, audio).replace('#include <libswresample/swresample.h>\n', '').replace('SwrContext *mixer', 'struct SwrContext *mixer');
  writeFileSync('core.c', `${reader}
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

${tail}`.replace('#include <stdint.h>\n', '#include <stdint.h>\n#include <string.h>\n'));
} else {
  const structs = code.slice(at('// Read by offset, like PacketInfo.'), at('// Resolves to the number of bytes written'));
  writeFileSync('pack.c', `#include <emscripten.h>
#include <math.h>
#include <stdint.h>
#include <string.h>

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
${pack.includes('audio') ? code.slice(audio, code.lastIndexOf('\n\n', video) + 2) : ''}
${pack.includes('video') ? code.slice(video, at('// The message stays valid until the next call.')) : ''}
${tail}`);
}
