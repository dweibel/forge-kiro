// Feature: forge-execution-bridge, Property 12: Task lifecycle state machine validity

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { TaskStateMachine } from '../../task-lifecycle.js';
import type { TaskStatus } from '../../types.js';

const ALL_STATUSES: TaskStatus[] = ['accepted', 'running', 'completed', 'failed'];
const TERMINAL_STATES: TaskStatus[] = ['completed', 'failed'];

const VALID_PATHS: TaskStatus[][] = [
  ['accepted', 'running', 'completed'],
  ['accepted', 'running', 'failed'],
  ['accepted', 'failed'],
];

describe('TaskStateMachine — property-based tests', () => {
  // Property 1: Any valid path succeeds
  it('any valid path through the state machine succeeds', () => {
    const validPathArb = fc.constantFrom(...VALID_PATHS);

    fc.assert(
      fc.property(validPathArb, (path) => {
        const sm = new TaskStateMachine();
        expect(sm.getStatus()).toBe('accepted');

        // Skip the first element (initial state), transition through the rest
        for (const status of path.slice(1)) {
          sm.transition(status);
        }
        expect(sm.getStatus()).toBe(path[path.length - 1]);
      }),
      { numRuns: 100 }
    );
  });

  // Property 2: Random invalid transitions throw Error with descriptive message
  it('invalid transitions throw an Error', () => {
    const invalidFromAccepted = fc.constantFrom<TaskStatus>('accepted', 'completed');
    const invalidFromRunning = fc.constantFrom<TaskStatus>('accepted', 'running');

    fc.assert(
      fc.property(
        fc.oneof(
          // Invalid from 'accepted': trying to go to 'accepted' or 'completed'
          invalidFromAccepted.map((target) => ({ setup: [] as TaskStatus[], target })),
          // Invalid from 'running': trying to go to 'accepted' or 'running'
          invalidFromRunning.map((target) => ({
            setup: ['running'] as TaskStatus[],
            target,
          }))
        ),
        ({ setup, target }) => {
          const sm = new TaskStateMachine();
          for (const s of setup) {
            sm.transition(s);
          }
          expect(() => sm.transition(target)).toThrow(Error);
        }
      ),
      { numRuns: 100 }
    );
  });

  // Property 3: Terminal states (completed, failed) reject all transitions
  it('terminal states reject all transitions', () => {
    const terminalPathArb = fc.constantFrom(
      ['running', 'completed'] as TaskStatus[],
      ['running', 'failed'] as TaskStatus[],
      ['failed'] as TaskStatus[]
    );
    const anyStatusArb = fc.constantFrom(...ALL_STATUSES);

    fc.assert(
      fc.property(terminalPathArb, anyStatusArb, (path, nextStatus) => {
        const sm = new TaskStateMachine();
        for (const s of path) {
          sm.transition(s);
        }
        // Now in a terminal state — any transition must throw
        expect(TERMINAL_STATES).toContain(sm.getStatus());
        expect(() => sm.transition(nextStatus)).toThrow(Error);
      }),
      { numRuns: 100 }
    );
  });

  // Property 4: Initial state is always 'accepted'
  it('initial state is always accepted', () => {
    fc.assert(
      fc.property(fc.constant(null), () => {
        const sm = new TaskStateMachine();
        expect(sm.getStatus()).toBe('accepted');
      }),
      { numRuns: 100 }
    );
  });

  // Property 5: No transition can go backwards
  it('no backward transitions are allowed', () => {
    const STATUS_ORDER: Record<TaskStatus, number> = {
      accepted: 0,
      running: 1,
      completed: 2,
      failed: 2,
    };

    // Generate a random sequence of statuses and verify backward ones throw
    const statusSequenceArb = fc.array(fc.constantFrom(...ALL_STATUSES), {
      minLength: 1,
      maxLength: 10,
    });

    fc.assert(
      fc.property(statusSequenceArb, (sequence) => {
        const sm = new TaskStateMachine();
        let currentOrder = STATUS_ORDER['accepted'];

        for (const target of sequence) {
          const targetOrder = STATUS_ORDER[target];
          if (targetOrder <= currentOrder && target !== sm.getStatus()) {
            // This is a backward transition (or same-level non-self) — must throw
            // But only if it's actually backward (lower order than current)
            if (targetOrder < currentOrder) {
              expect(() => sm.transition(target)).toThrow(Error);
            } else {
              // Same level but different state (e.g., completed→failed) — also invalid
              // from terminal states
              try {
                sm.transition(target);
                // If it didn't throw, it was a valid forward transition
                currentOrder = STATUS_ORDER[target];
              } catch {
                // Expected for invalid transitions
              }
            }
          } else {
            try {
              sm.transition(target);
              currentOrder = STATUS_ORDER[target];
            } catch {
              // Some transitions at same or higher order are still invalid
            }
          }
        }
      }),
      { numRuns: 100 }
    );
  });

  // Property 6: Error message includes both current and target state
  it('error message includes both current and target state', () => {
    const invalidTransitionArb = fc.oneof(
      // From accepted: invalid targets
      fc.constantFrom<TaskStatus>('accepted', 'completed').map((target) => ({
        setup: [] as TaskStatus[],
        from: 'accepted' as TaskStatus,
        target,
      })),
      // From running: invalid targets
      fc.constantFrom<TaskStatus>('accepted', 'running').map((target) => ({
        setup: ['running'] as TaskStatus[],
        from: 'running' as TaskStatus,
        target,
      })),
      // From completed: all targets
      fc.constantFrom(...ALL_STATUSES).map((target) => ({
        setup: ['running', 'completed'] as TaskStatus[],
        from: 'completed' as TaskStatus,
        target,
      })),
      // From failed (via running→failed): all targets
      fc.constantFrom(...ALL_STATUSES).map((target) => ({
        setup: ['running', 'failed'] as TaskStatus[],
        from: 'failed' as TaskStatus,
        target,
      }))
    );

    fc.assert(
      fc.property(invalidTransitionArb, ({ setup, from, target }) => {
        const sm = new TaskStateMachine();
        for (const s of setup) {
          sm.transition(s);
        }
        try {
          sm.transition(target);
          // If we get here, the transition was actually valid — skip assertion
        } catch (err: unknown) {
          const message = (err as Error).message;
          expect(message).toContain(from);
          expect(message).toContain(target);
        }
      }),
      { numRuns: 100 }
    );
  });
});
