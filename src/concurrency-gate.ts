// Feature: forge-execution-bridge, Property 13: Concurrency gate invariant

/**
 * ConcurrencyGate — A counting semaphore for bounding concurrent task executions.
 *
 * Enforces a configurable maximum capacity (1–10). Tasks must acquire a slot
 * before execution and release it upon completion. When all slots are occupied,
 * new acquisitions are rejected.
 */
export class ConcurrencyGate {
  private readonly _capacity: number;
  private _active: number;

  /**
   * @param capacity Maximum number of concurrent slots (integer 1–10)
   * @throws {RangeError} If capacity is not an integer in the range 1–10
   */
  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10) {
      throw new RangeError(
        `ConcurrencyGate capacity must be an integer between 1 and 10, got: ${capacity}`
      );
    }
    this._capacity = capacity;
    this._active = 0;
  }

  /**
   * Attempts to acquire a concurrency slot.
   * @returns true if a slot was acquired, false if at capacity
   */
  tryAcquire(): boolean {
    if (this._active >= this._capacity) {
      return false;
    }
    this._active++;
    return true;
  }

  /**
   * Releases a previously acquired concurrency slot.
   * @throws {Error} If no slots are currently acquired
   */
  release(): void {
    if (this._active <= 0) {
      throw new Error('ConcurrencyGate: cannot release — no slots are currently acquired');
    }
    this._active--;
  }

  /**
   * Returns the number of available (unoccupied) slots.
   */
  available(): number {
    return this._capacity - this._active;
  }

  /**
   * Returns the configured maximum capacity.
   */
  capacity(): number {
    return this._capacity;
  }
}
