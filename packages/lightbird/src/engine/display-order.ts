import type { Packet } from './demuxer';

/** No codec shows a frame later than this many frames after it is decoded. */
export const MAX_REORDER = 16;

/**
 * Gives packets the times at which they are shown, for AVI files, which only count them. The frames
 * that a file holds fill those times in the order that the packets themselves state.
 */
export class DisplayOrder {
  /** In decoding order. The time of the first is not known yet. */
  private waiting: Packet[] = [];
  private times: number[] = [];
  private highest = -Infinity;

  /** Returns the packets whose times are now known, in decoding order. */
  add(packet: Packet): Packet[] {
    // Stands for a frame that the encoder left out.
    if (!packet.size) return [];
    const order = packet.order!;
    // The numbers start again.
    const before = packet.key && order <= this.highest ? this.end() : [];
    this.highest = Math.max(this.highest, order);
    const { memory, data, size } = packet;
    this.waiting.push({ ...packet, time: NaN, memory: memory.slice(data, data + size), data: 0 });
    this.times.push(packet.decodeTime);
    return [...before, ...this.settle(MAX_REORDER)];
  }

  end(): Packet[] {
    this.highest = -Infinity;
    return this.settle(0);
  }

  private settle(keep: number): Packet[] {
    const open = this.waiting.filter(({ time }) => Number.isNaN(time)).sort((a, b) => a.order! - b.order!);
    for (const packet of open.slice(0, Math.max(0, open.length - keep))) packet.time = this.times.shift()!;
    const first = this.waiting.findIndex(({ time }) => Number.isNaN(time));
    return this.waiting.splice(0, first < 0 ? this.waiting.length : first);
  }
}
