// Feature: forge-execution-bridge, Property 13: Concurrency gate invariant

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { ConcurrencyGate } from '../../concurrency-gate.js';

/**
 * Property 13: Concurrency gate invariant
 *
 * For any capacity C (1–10) and any random sequence of acquire/release operations:
 * - Active count never exceeds C
 * - tryAcquire() returns false when exactly at capacity
 * - release() increases available by exactly 1
 * - After release, a previously-rejected acquire succeeds
 * - Constructor throws RangeError for capacity outside 1–10
 * - release() throws when no slots are acquired
 * - available() + active always equals capacity
 */

type Op = 'acquire' | 'release';

/** Arbitrary for valid capacity values (1–10) */
const validCapacity = fc.integer({ min: 1, max: 10 });

/** Arbitrary for invalid capacity values (outside 1–10) */
const invalidCapacity = fc.oneof(
  fc.integer({ min: -100, max: 0 }),
  fc.integer({ min: 11, max: 200 }),
  fc.double({ min: 1.1, max: 9.9, noNaN: true }),
);

/** Arbitrary for a random sequence of acquire/release operations */
const opSequence = fc.array(
  fc.constantFrom<Op>('acquire', 'release'),
  { minLength: 1, maxLength: 200 },
);

describe('Property 13: Concurrency gate invariant', () => {
  it('active count never exceeds capacity after random acquire/release sequences', () => {
    fc.assert(
      fc.property(validCapacity, opSequence, (capacity, ops) => {
        const gate = new ConcurrencyGate(capacity);
        let active = 0;

        for (const op of ops) {
          if (op === 'acquire') {
            const acquired = gate.tryAcquire();
            if (acquired) active++;
          } else {
            // Only release if we have active slots
            if (active > 0) {
              gate.release();
              active--;
            }
          }

          // Invariant: active count never exceeds capacity
          expect(active).toBeLessThanOrEqual(capacity);
          expect(active).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('tryAcquire() returns false when exactly at capacity', () => {
    fc.assert(
      fc.property(validCapacity, (capacity) => {
        const gate = new ConcurrencyGate(capacity);

        // Fill to capacity
        for (let i = 0; i < capacity; i++) {
          expect(gate.tryAcquire()).toBe(true);
        }

        // Next acquire should fail
        expect(gate.tryAcquire()).toBe(false);
        expect(gate.available()).toBe(0);
      }),
      { numRuns: 100 },
    );
  });

  it('release() increases available by exactly 1', () => {
    fc.assert(
      fc.property(
        validCapacity,
        fc.integer({ min: 1, max: 10 }),
        (capacity, acquireCount) => {
          const count = Math.min(acquireCount, capacity);
          const gate = new ConcurrencyGate(capacity);

          // Acquire some slots
          for (let i = 0; i < count; i++) {
            gate.tryAcquire();
          }

          // Release one and check available increased by exactly 1
          const beforeAvailable = gate.available();
          gate.release();
          const afterAvailable = gate.available();

          expect(afterAvailable).toBe(beforeAvailable + 1);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('after release, a previously-rejected acquire succeeds', () => {
    fc.assert(
      fc.property(validCapacity, (capacity) => {
        const gate = new ConcurrencyGate(capacity);

        // Fill to capacity
        for (let i = 0; i < capacity; i++) {
          gate.tryAcquire();
        }

        // Confirm rejection
        expect(gate.tryAcquire()).toBe(false);

        // Release one slot
        gate.release();

        // Now acquire should succeed
        expect(gate.tryAcquire()).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('constructor throws RangeError for capacity outside 1–10', () => {
    fc.assert(
      fc.property(invalidCapacity, (capacity) => {
        expect(() => new ConcurrencyGate(capacity)).toThrow(RangeError);
      }),
      { numRuns: 100 },
    );
  });

  it('release() throws when no slots are acquired', () => {
    fc.assert(
      fc.property(validCapacity, (capacity) => {
        const gate = new ConcurrencyGate(capacity);

        // No slots acquired — release should throw
        expect(() => gate.release()).toThrow(Error);
      }),
      { numRuns: 100 },
    );
  });

  it('available() + active always equals capacity', () => {
    fc.assert(
      fc.property(validCapacity, opSequence, (capacity, ops) => {
        const gate = new ConcurrencyGate(capacity);
        let active = 0;

        for (const op of ops) {
          if (op === 'acquire') {
            const acquired = gate.tryAcquire();
            if (acquired) active++;
          } else {
            if (active > 0) {
              gate.release();
              active--;
            }
          }

          // Invariant: available + active === capacity
          expect(gate.available() + active).toBe(capacity);
          expect(gate.capacity()).toBe(capacity);
        }
      }),
      { numRuns: 100 },
    );
  });
});
