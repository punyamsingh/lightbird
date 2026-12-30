export interface PcmChunk {
  /** Media time of the first sample, in seconds. */
  time: number;
  sampleRate: number;
  /** One array per channel, all the same length. Order as in Web Audio. */
  channels: Float32Array[];
}

export interface PcmSource {
  /**
   * Decoded audio in order. Starts with the chunk that contains `from`, or the last one before it
   * when that ended less than 30 seconds earlier. Only decodes ahead as chunks are taken. Aborting ends the iteration with an AbortError.
   */
  read(from: number, signal: AbortSignal): AsyncIterable<PcmChunk>;
}
