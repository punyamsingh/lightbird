// Decodes sound and pictures. Part of engine.c and of each add-on, so that JavaScript calls the same
// functions in both.

#include <emscripten.h>
#include <math.h>
#include <stdint.h>

#include <libavcodec/avcodec.h>
#include <libavutil/channel_layout.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>

#define MAX_PLANES 8

typedef struct Engine Engine;

// What the decoder of a stream has to know, or NULL when there is no such stream.
static const AVCodecParameters *stream_parameters(Engine *engine, int index);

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

static double seconds(int64_t value, AVRational base) {
  return value == AV_NOPTS_VALUE ? NAN : (double)value * av_q2d(base);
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
  const AVCodecParameters *from = stream_parameters(engine, index);
  if (!from || from->codec_type != AVMEDIA_TYPE_AUDIO ||
      max_channels < 1 || max_channels > MAX_PLANES || rate < 0) return NULL;
  const AVCodec *codec = avcodec_find_decoder(from->codec_id);
  AudioDecoder *decoder = codec ? av_mallocz(sizeof *decoder) : NULL;
  if (!decoder) return NULL;
  decoder->max_channels = max_channels;
  decoder->out_rate = rate;
  decoder->in_format = -1;
  decoder->codec = avcodec_alloc_context3(codec);
  decoder->packet = av_packet_alloc();
  decoder->frame = av_frame_alloc();
  if (decoder->codec && decoder->packet && decoder->frame &&
      avcodec_parameters_to_context(decoder->codec, from) >= 0) {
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
  const AVCodecParameters *from = stream_parameters(engine, index);
  if (!from || from->codec_type != AVMEDIA_TYPE_VIDEO) return NULL;
  const AVCodec *codec = avcodec_find_decoder(from->codec_id);
  VideoDecoder *decoder = codec ? av_mallocz(sizeof *decoder) : NULL;
  if (!decoder) return NULL;
  decoder->codec = avcodec_alloc_context3(codec);
  decoder->packet = av_packet_alloc();
  decoder->frame = av_frame_alloc();
  if (decoder->codec && decoder->packet && decoder->frame &&
      avcodec_parameters_to_context(decoder->codec, from) >= 0) {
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
