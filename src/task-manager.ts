// Forge — Task Manager coordinating task lifecycle
// Requirements: 1.3, 2.1, 4.1, 9.3, 9.4, 9.5, 10.2, 10.3, 10.4

import { v4 as uuidv4 } from 'uuid';
import type {
  ForgeConfig,
  TaskPayload,
  TaskRecord,
  TaskStatusResponse,
  TaskOutputResponse,
  ExecutionEvent,
  SSESubscriber,
  ToolCallLogEntry,
  TaskError,
} from './types.js';
import { ConcurrencyGate } from './concurrency-gate.js';
import { OutputBuffer } from './output-buffer.js';
import { EventSequencer } from './event-sequencer.js';
import { ExecutionLogger } from './execution-logger.js';
import { TaskStateMachine } from './task-lifecycle.js';
import { ClaudeWorker, type QueryFunction } from './worker.js';

// ─── Internal Task Record (extends types.TaskRecord with state machine) ──────

interface InternalTaskRecord {
  id: string;
  stateMachine: TaskStateMachine;
  payload: TaskPayload;
  createdAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  outputBuffer: OutputBuffer;
  abortController: AbortController;
  error?: TaskError;
  result?: { summary: string; totalToolCalls: number; durationMs: number };
  subscribers: Set<SSESubscriber>;
  evictionTimer?: ReturnType<typeof setTimeout>;
}

// ─── Submit Result ───────────────────────────────────────────────────────────

export type TaskSubmitResult =
  | { taskId: string }
  | { error: 'at_capacity' };

// ─── Stream Subscription ─────────────────────────────────────────────────────

export interface StreamSubscription {
  subscribe: (cb: SSESubscriber) => void;
  unsubscribe: (cb: SSESubscriber) => void;
}

// ─── Task Manager ────────────────────────────────────────────────────────────

/**
 * Central coordinator for task lifecycle.
 *
 * Integrates:
 * - ConcurrencyGate for bounding concurrent executions
 * - OutputBuffer per task for disconnect resilience
 * - EventSequencer per task for monotonic sequence numbers
 * - ExecutionLogger for tool call pattern recording
 * - ClaudeWorker for SDK execution
 *
 * Implements 60-minute TTL eviction for completed/failed tasks.
 */
export class TaskManager {
  private readonly config: ForgeConfig;
  private readonly queryFn: QueryFunction;
  private readonly gate: ConcurrencyGate;
  private readonly logger: ExecutionLogger;
  private readonly tasks: Map<string, InternalTaskRecord> = new Map();
  private shuttingDown = false;

  constructor(config: ForgeConfig, queryFn: QueryFunction) {
    this.config = config;
    this.queryFn = queryFn;
    this.gate = new ConcurrencyGate(config.maxConcurrent);
    this.logger = new ExecutionLogger({
      logFilePath: config.logFilePath,
      maxLogFileBytes: config.maxLogFileBytes,
    });
  }

  /**
   * Submit a task for execution.
   *
   * - Tries to acquire a concurrency slot
   * - If no slot available: returns { error: 'at_capacity' }
   * - Otherwise: generates UUID, creates task record, starts async execution
   * - Returns { taskId }
   */
  submit(payload: TaskPayload): TaskSubmitResult {
    if (this.shuttingDown) {
      return { error: 'at_capacity' };
    }

    if (!this.gate.tryAcquire()) {
      return { error: 'at_capacity' };
    }

    const taskId = uuidv4();
    const record: InternalTaskRecord = {
      id: taskId,
      stateMachine: new TaskStateMachine(),
      payload,
      createdAt: new Date(),
      outputBuffer: new OutputBuffer(),
      abortController: new AbortController(),
      subscribers: new Set(),
    };

    this.tasks.set(taskId, record);

    // Fire and forget — start async execution
    this.executeTask(record).catch(() => {
      // Errors are handled inside executeTask; this catch prevents unhandled rejection
    });

    return { taskId };
  }

  /**
   * Get the current status of a task.
   */
  getStatus(taskId: string): TaskStatusResponse | undefined {
    const record = this.tasks.get(taskId);
    if (!record) return undefined;

    const response: TaskStatusResponse = {
      taskId: record.id,
      status: record.stateMachine.getStatus(),
      createdAt: record.createdAt.toISOString(),
      ...(record.startedAt && { startedAt: record.startedAt.toISOString() }),
      ...(record.completedAt && { completedAt: record.completedAt.toISOString() }),
      ...(record.error && { error: record.error }),
      ...(record.result && { result: record.result }),
      ...(record.payload.metadata && { metadata: record.payload.metadata }),
    };

    return response;
  }

  /**
   * Get buffered output events for a task.
   */
  getOutput(taskId: string): TaskOutputResponse | undefined {
    const record = this.tasks.get(taskId);
    if (!record) return undefined;

    const events = record.outputBuffer.getAll();
    return {
      taskId: record.id,
      events,
      totalEvents: record.outputBuffer.size(),
      bufferOverflow: record.outputBuffer.isFull(),
    };
  }

  /**
   * Get the internal task record for summary derivation.
   * Returns the raw record or undefined if not found.
   */
  getRecord(taskId: string): InternalTaskRecord | undefined {
    return this.tasks.get(taskId);
  }

  /**
   * Get a stream subscription interface for SSE streaming.
   * Returns subscribe/unsubscribe callbacks for real-time event delivery.
   */
  getStreamSubscription(taskId: string): StreamSubscription | undefined {
    const record = this.tasks.get(taskId);
    if (!record) return undefined;

    return {
      subscribe: (cb: SSESubscriber) => {
        record.subscribers.add(cb);
      },
      unsubscribe: (cb: SSESubscriber) => {
        record.subscribers.delete(cb);
      },
    };
  }

  /**
   * Return count of tasks with status 'running' or 'accepted'.
   */
  getRunningCount(): number {
    let count = 0;
    for (const record of this.tasks.values()) {
      const status = record.stateMachine.getStatus();
      if (status === 'accepted' || status === 'running') {
        count++;
      }
    }
    return count;
  }

  /**
   * Graceful shutdown:
   * 1. Stop accepting new tasks
   * 2. Wait for running tasks to complete (with 60s grace period)
   * 3. Abort remaining tasks after grace period
   * 4. Flush execution log
   */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;

    const gracePeriodMs = 60_000;
    const deadline = Date.now() + gracePeriodMs;

    // Wait for running tasks to complete
    while (this.getRunningCount() > 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 250));
    }

    // Abort any remaining running tasks
    for (const record of this.tasks.values()) {
      const status = record.stateMachine.getStatus();
      if (status === 'accepted' || status === 'running') {
        record.abortController.abort();
      }
    }

    // Clear eviction timers
    for (const record of this.tasks.values()) {
      if (record.evictionTimer) {
        clearTimeout(record.evictionTimer);
      }
    }

    // Flush execution log (rotate if needed)
    await this.logger.rotate();
  }

  /**
   * Check if the manager is in shutdown state.
   */
  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  /**
   * Get the concurrency gate for health reporting.
   */
  getAvailableSlots(): number {
    return this.gate.available();
  }

  /**
   * Get the concurrency gate capacity for health reporting.
   */
  getCapacity(): number {
    return this.gate.capacity();
  }

  // ─── Internal Execution ──────────────────────────────────────────────────────

  private async executeTask(record: InternalTaskRecord): Promise<void> {
    try {
      // Transition to 'running'
      record.stateMachine.transition('running');
      record.startedAt = new Date();

      // Create worker and execute as AsyncGenerator
      const worker = new ClaudeWorker(this.queryFn);

      // Build a TaskRecord-compatible object for the worker
      const taskRecord: TaskRecord = {
        id: record.id,
        status: record.stateMachine.getStatus(),
        payload: record.payload,
        createdAt: record.createdAt,
        startedAt: record.startedAt,
        events: [],
        abortController: record.abortController,
        subscribers: record.subscribers,
      };

      let totalToolCalls = 0;
      let lastEventType: string | undefined;
      let hasError = false;

      // Consume the AsyncGenerator, processing events as they arrive
      for await (const event of worker.execute(taskRecord)) {
        record.outputBuffer.append(event);
        this.notifySubscribers(record, event);

        // Log tool calls to execution logger
        if (event.type === 'tool_call') {
          totalToolCalls++;
          const toolData = event.data as { toolName: string; input: Record<string, unknown>; result?: string; durationMs: number };
          const logEntry: ToolCallLogEntry = {
            taskId: record.id,
            timestamp: event.timestamp,
            toolName: toolData.toolName,
            durationMs: toolData.durationMs,
            outcome: 'success',
            ...(record.payload.metadata?.projectId && { projectId: record.payload.metadata.projectId }),
            ...(record.payload.metadata?.caller && { caller: record.payload.metadata.caller }),
            ...(record.payload.metadata?.sessionId && { sessionId: record.payload.metadata.sessionId }),
          };
          this.logger.logToolCall(logEntry);
        }

        // Track terminal events
        if (event.type === 'error') {
          hasError = true;
          const errorData = event.data as { category: TaskError['category']; message: string };
          record.error = { category: errorData.category, message: errorData.message };
        }

        if (event.type === 'result') {
          const resultData = event.data as { status: string; summary: string; totalToolCalls: number };
          record.result = {
            summary: resultData.summary,
            totalToolCalls: resultData.totalToolCalls,
            durationMs: Date.now() - (record.startedAt?.getTime() ?? Date.now()),
          };
        }

        lastEventType = event.type;
      }

      // Determine final state based on terminal event
      if (hasError) {
        record.stateMachine.transition('failed');
      } else {
        record.stateMachine.transition('completed');
      }

      record.completedAt = new Date();
    } catch (error: unknown) {
      // If task is still in a non-terminal state, transition to failed
      const status = record.stateMachine.getStatus();
      if (status === 'accepted' || status === 'running') {
        if (status === 'accepted') {
          record.stateMachine.transition('failed');
        } else {
          record.stateMachine.transition('failed');
        }
        record.error = {
          category: 'unknown',
          message: error instanceof Error ? error.message : 'Unknown execution error',
        };
        record.completedAt = new Date();
      }
    } finally {
      // Release concurrency slot
      this.gate.release();

      // Schedule eviction after outputRetentionMs (60 minutes)
      this.scheduleEviction(record);
    }
  }

  private notifySubscribers(record: InternalTaskRecord, event: ExecutionEvent): void {
    for (const subscriber of record.subscribers) {
      try {
        subscriber(event);
      } catch {
        // Remove broken subscribers silently
        record.subscribers.delete(subscriber);
      }
    }
  }

  private scheduleEviction(record: InternalTaskRecord): void {
    record.evictionTimer = setTimeout(() => {
      this.tasks.delete(record.id);
    }, this.config.outputRetentionMs);
  }
}
