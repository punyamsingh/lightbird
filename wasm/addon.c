// The decoders of an add-on, without a reader. The engine reads the packets, and JavaScript copies them here.
// Nothing in here waits, so there is no Asyncify.

#include <string.h>

#include "decoders.h"

struct Engine {
  AVCodecParameters *codec;
};

static const AVCodecParameters *stream_parameters(Engine *engine, int index) { return engine->codec; }

// Takes the bytes of lb_params for one stream. The result stands in for the engine in lb_audio_open and
// lb_video_open, where the number of the stream then does not matter. It lasts as long as the module. NULL
// when the bytes are from an engine with another FFmpeg.
EMSCRIPTEN_KEEPALIVE Engine *lb_source(const uint8_t *bytes) {
  uint32_t start[2];
  memcpy(start, bytes, sizeof start);
  const int fixed = sizeof start + sizeof(AVCodecParameters);
  if (start[1] != avcodec_version() || start[0] < fixed) return NULL;
  Engine *source = av_mallocz(sizeof *source);
  AVCodecParameters *codec = avcodec_parameters_alloc();
  if (!source || !codec) return NULL;
  memcpy(codec, bytes + sizeof start, sizeof *codec);
  codec->extradata_size = start[0] - fixed;
  if (codec->extradata_size) {
    codec->extradata = av_mallocz(codec->extradata_size + AV_INPUT_BUFFER_PADDING_SIZE);
    if (!codec->extradata) return NULL;
    memcpy(codec->extradata, bytes + fixed, codec->extradata_size);
  }
  source->codec = codec;
  return source;
}

int main(void) {
  av_log_set_level(AV_LOG_QUIET);
  return 0;
}
