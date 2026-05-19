// Feature: forge-execution-bridge, Property 6: Output buffer ordering and capacity invariant

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { OutputBuffer } from '../../output-buffer.js';
import type { ExecutionEvent } from '../../types.js';

/**
 * Validates: Requirements 4.2, 4.3, 4.6
 *
 * Property 6: Output buffer ordering and capacity invariant
 * - For any sequence of N events appended to an OutputBuffer:
 *   - if N ≤ 10,000, getAll() returns all N events in insertion order
 *   - if N > 10,000, getAll() returns exactly the most recent 10,000 in order
 *   - getFrom(sequence) returns only events with sequence ≥ the given value, in order
 *   - size() returns min(N, 10,000)
 *   - isFull() returns true iff N ≥ 10,000
 */

const MAX_CAPACITY = 10_000;

/** Generate an ExecutionEvent with a given sequence number */
function makeEvent(sequence: number): ExecutionEvent {
  return {
    type: 'progress',
    sequence,
    timestamp: new Date().toISOString(),
    data: { phase: 'executing' },
  };
}

/** Append N events with sequential sequence numbers starting from 1 */
function fillBuffer(buffer: OutputBuffer, count: number): void {
  for (let i = 1; i <= count; i++) {
    buffer.append(makeEvent(i));
  }
}

describe('Property 6: Output buffer ordering and capacity invariant', () => {
  it('getAll() returns all N events in insertion order when N ≤ 10,000', () => {
    fc.assert(
      fc.property(
        // Use a smaller range for fast iteration; boundary values are tested separately
        fc.integer({ min: 0, max: 5_000 }),
        (n) => {
          const buffer = new OutputBuffer();
          fillBuffer(buffer, n);

          const all = buffer.getAll();

          // Should return exactly N events
          expect(all).toHaveLength(n);

          // Should be in insertion order (sequence numbers ascending)
          for (let i = 0; i < all.length; i++) {
            expect(all[i].sequence).toBe(i + 1);
          }

          // Size should match
          expect(buffer.size()).toBe(n);

          // Should not be full
          if (n < MAX_CAPACITY) {
            expect(buffer.isFull()).toBe(false);
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 30_000);

  it('getAll() returns exactly the most recent 10,000 events in order when N > 10,000', () => {
    fc.assert(
      fc.property(
        // Test overflow with N in range [10,001..12,000] to keep runtime reasonable
        fc.integer({ min: MAX_CAPACITY + 1, max: 12_000 }),
        (n) => {
          const buffer = new OutputBuffer();
          fillBuffer(buffer, n);

          const all = buffer.getAll();

          // Should return exactly 10,000 events
          expect(all).toHaveLength(MAX_CAPACITY);

          // Should be the most recent 10,000 in insertion order
          const expectedStartSeq = n - MAX_CAPACITY + 1;
          for (let i = 0; i < all.length; i++) {
            expect(all[i].sequence).toBe(expectedStartSeq + i);
          }

          // Size should be capped at MAX_CAPACITY
          expect(buffer.size()).toBe(MAX_CAPACITY);

          // Buffer should report full
          expect(buffer.isFull()).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);

  it('boundary: exactly 10,000 events fills buffer completely', () => {
    const buffer = new OutputBuffer();
    fillBuffer(buffer, MAX_CAPACITY);

    const all = buffer.getAll();
    expect(all).toHaveLength(MAX_CAPACITY);
    expect(all[0].sequence).toBe(1);
    expect(all[MAX_CAPACITY - 1].sequence).toBe(MAX_CAPACITY);
    expect(buffer.size()).toBe(MAX_CAPACITY);
    expect(buffer.isFull()).toBe(true);
  });

  it('boundary: 20,000 events retains only the most recent 10,000', () => {
    const buffer = new OutputBuffer();
    fillBuffer(buffer, 20_000);

    const all = buffer.getAll();
    expect(all).toHaveLength(MAX_CAPACITY);
    // Most recent 10,000 means sequences 10,001..20,000
    expect(all[0].sequence).toBe(10_001);
    expect(all[MAX_CAPACITY - 1].sequence).toBe(20_000);
    expect(buffer.size()).toBe(MAX_CAPACITY);
    expect(buffer.isFull()).toBe(true);
  }, 60_000);

  it('getFrom(seq) returns only events with sequence ≥ seq, in order', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5_000 }),
        fc.integer({ min: 1, max: 5_000 }),
        (n, querySeq) => {
          const buffer = new OutputBuffer();
          fillBuffer(buffer, n);

          const result = buffer.getFrom(querySeq);

          // All returned events should have sequence >= querySeq
          for (const event of result) {
            expect(event.sequence).toBeGreaterThanOrEqual(querySeq);
          }

          // Events should be in order
          for (let i = 1; i < result.length; i++) {
            expect(result[i].sequence).toBeGreaterThan(result[i - 1].sequence);
          }

          // Verify completeness: every event in the buffer with seq >= querySeq should be present
          const allEvents = buffer.getAll();
          const expectedEvents = allEvents.filter((e) => e.sequence >= querySeq);
          expect(result).toHaveLength(expectedEvents.length);
          for (let i = 0; i < result.length; i++) {
            expect(result[i].sequence).toBe(expectedEvents[i].sequence);
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 30_000);

  it('getFrom(seq) works correctly when buffer has overflowed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MAX_CAPACITY + 1, max: 11_000 }),
        fc.nat({ max: 11_000 }),
        (n, querySeq) => {
          const buffer = new OutputBuffer();
          fillBuffer(buffer, n);

          const result = buffer.getFrom(querySeq);

          // All returned events should have sequence >= querySeq
          for (const event of result) {
            expect(event.sequence).toBeGreaterThanOrEqual(querySeq);
          }

          // Events should be in order
          for (let i = 1; i < result.length; i++) {
            expect(result[i].sequence).toBeGreaterThan(result[i - 1].sequence);
          }

          // The buffer only retains the most recent MAX_CAPACITY events
          const oldestRetained = n - MAX_CAPACITY + 1;
          const effectiveQuerySeq = Math.max(querySeq, oldestRetained);
          const expectedCount = Math.max(0, n - effectiveQuerySeq + 1);
          expect(result).toHaveLength(expectedCount);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);

  it('size() returns min(N, 10,000)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 12_000 }),
        (n) => {
          const buffer = new OutputBuffer();
          fillBuffer(buffer, n);

          expect(buffer.size()).toBe(Math.min(n, MAX_CAPACITY));
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);

  it('isFull() returns true iff N >= 10,000', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 12_000 }),
        (n) => {
          const buffer = new OutputBuffer();
          fillBuffer(buffer, n);

          if (n >= MAX_CAPACITY) {
            expect(buffer.isFull()).toBe(true);
          } else {
            expect(buffer.isFull()).toBe(false);
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
