// Forge — Task lifecycle state machine
// Feature: forge-execution-bridge, Property 12: Task lifecycle state machine validity

import type { TaskStatus } from './types.js';

/**
 * Valid transitions:
 *   accepted → running → completed
 *   accepted → running → failed
 *   accepted → failed (instantiation timeout — direct skip)
 */
const VALID_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  accepted: ['running', 'failed'],
  running: ['completed', 'failed'],
  completed: [],
  failed: [],
};

export class TaskStateMachine {
  private status: TaskStatus;

  constructor() {
    this.status = 'accepted';
  }

  getStatus(): TaskStatus {
    return this.status;
  }

  transition(newStatus: TaskStatus): void {
    const allowed = VALID_TRANSITIONS[this.status];
    if (!allowed.includes(newStatus)) {
      throw new Error(
        `Invalid transition from '${this.status}' to '${newStatus}'`
      );
    }
    this.status = newStatus;
  }
}
