// Feature: forge-execution-bridge, Property 4: Event sequence invariants

import type {
  ExecutionEvent,
  ToolCallEvent,
  OutputEvent,
  ProgressEvent,
  ResultEvent,
  ErrorEvent,
} from './types.js';

/**
 * EventSequencer assigns monotonically increasing sequence numbers and
 * ISO 8601 timestamps to execution events. One instance per task ensures
 * sequence numbers are scoped to a single task execution.
 */
export class EventSequencer {
  private counter: number = 1;

  /**
   * Create the next ExecutionEvent with an auto-incremented sequence number
   * and the current ISO 8601 timestamp.
   */
  next(
    type: ExecutionEvent['type'],
    data: ToolCallEvent | OutputEvent | ProgressEvent | ResultEvent | ErrorEvent,
  ): ExecutionEvent {
    return {
      type,
      sequence: this.counter++,
      timestamp: new Date().toISOString(),
      data,
    };
  }

  /**
   * Reset the internal counter back to 1 (for new tasks).
   */
  reset(): void {
    this.counter = 1;
  }

  /**
   * Return the last assigned sequence number, or 0 if no events have been created yet.
   */
  current(): number {
    return this.counter - 1;
  }
}
