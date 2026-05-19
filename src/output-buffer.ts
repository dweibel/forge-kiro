import type { ExecutionEvent } from './types.js';

/**
 * Per-task circular buffer of execution events.
 * Maximum capacity: 10,000 events. When full, oldest events are discarded (ring buffer behavior).
 */
export class OutputBuffer {
  private readonly maxCapacity = 10_000;
  private ring: (ExecutionEvent | undefined)[];
  private head = 0; // next write position
  private count = 0;

  constructor() {
    this.ring = new Array(this.maxCapacity);
  }

  append(event: ExecutionEvent): void {
    this.ring[this.head] = event;
    this.head = (this.head + 1) % this.maxCapacity;
    if (this.count < this.maxCapacity) {
      this.count++;
    }
  }

  getAll(): ExecutionEvent[] {
    if (this.count === 0) return [];

    const result: ExecutionEvent[] = new Array(this.count);
    // Start reading from the oldest element
    const start = this.count < this.maxCapacity ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      result[i] = this.ring[(start + i) % this.maxCapacity]!;
    }
    return result;
  }

  getFrom(sequence: number): ExecutionEvent[] {
    const all = this.getAll();
    // Binary search for the first event with seq >= sequence
    let lo = 0;
    let hi = all.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (all[mid].sequence < sequence) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return all.slice(lo);
  }

  size(): number {
    return this.count;
  }

  isFull(): boolean {
    return this.count >= this.maxCapacity;
  }
}
