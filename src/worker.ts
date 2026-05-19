// Forge — Claude Worker wrapping Claude Code SDK query() call
// Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6

import type {
  TaskPayload,
  TaskRecord,
  ExecutionEvent,
  TaskError,
} from './types.js';
import { EventSequencer } from './event-sequencer.js';
import {
  transformAssistantMessage,
  createResultEvent,
  createErrorEvent,
  createProgressEvent,
  type SdkAssistantMessage,
} from './message-transformer.js';
import { mapSdkError } from './error-mapping.js';

// ─── SDK Interface Types (Dependency Injection) ──────────────────────────────

export interface SDKQueryOptions {
  prompt: string;
  allowedTools?: string[];
  cwd?: string;
  maxTurns?: number;
  systemPrompt?: string;
  permissionMode?: string;
  settingSources?: unknown[];
  includePartialMessages?: boolean;
  abortController?: AbortController;
}

export interface SDKQueryResult {
  messages: SDKMessage[];
  resultText?: string;
  isError?: boolean;
}

export interface SDKMessage {
  role: string;
  content: SDKContentBlock[];
}

export interface SDKContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

/**
 * Type signature for the Claude Code SDK's query() function.
 * Accepts query options and returns a result with messages.
 * Injected via constructor for testability.
 */
export type QueryFunction = (options: SDKQueryOptions) => Promise<SDKQueryResult>;

// ─── Constants ───────────────────────────────────────────────────────────────

/** Session instantiation timeout in milliseconds (30 seconds) */
const SESSION_TIMEOUT_MS = 30_000;

// ─── Claude Worker ───────────────────────────────────────────────────────────

/**
 * ClaudeWorker wraps a single Claude Code SDK query() call.
 *
 * Accepts a QueryFunction via constructor injection so the actual SDK
 * dependency can be swapped for a mock in tests.
 *
 * Execution flow:
 * 1. Emit 'initializing' progress event
 * 2. Build SDK query options from TaskPayload
 * 3. Call query() with a 30-second instantiation timeout
 * 4. Emit 'executing' progress event
 * 5. Transform returned messages into ExecutionEvents (yielded one by one)
 * 6. Emit 'finalizing' progress event
 * 7. Emit terminal result or error event
 */
export class ClaudeWorker {
  private readonly query: QueryFunction;
  private abortController: AbortController | null = null;

  constructor(query: QueryFunction) {
    this.query = query;
  }

  /**
   * Execute a task by calling the Claude Code SDK query() function.
   * Yields ExecutionEvents as an AsyncGenerator for streaming.
   *
   * @param task - The TaskRecord containing payload and abort controller
   */
  async *execute(task: TaskRecord): AsyncGenerator<ExecutionEvent> {
    const sequencer = new EventSequencer();
    this.abortController = task.abortController;

    // Phase: initializing
    yield createProgressEvent('initializing', sequencer);

    try {
      // Build SDK query options from the payload
      const queryOptions = this.buildQueryOptions(task.payload, task.abortController);

      // Call the SDK with a 30-second instantiation timeout
      const sdkResult = await this.queryWithTimeout(queryOptions, task.abortController);

      // Phase: executing
      yield createProgressEvent('executing', sequencer);

      // Process SDK messages into ExecutionEvents
      let totalToolCalls = 0;
      for (const message of sdkResult.messages) {
        // Check abort between messages
        if (task.abortController.signal.aborted) {
          const taskError: TaskError = {
            category: 'timeout',
            message: 'Task execution was aborted',
          };
          yield createErrorEvent(taskError.category, taskError.message, sequencer);
          return;
        }

        if (message.role === 'assistant') {
          const assistantMsg: SdkAssistantMessage = {
            role: 'assistant',
            content: message.content,
          };
          const messageEvents = transformAssistantMessage(assistantMsg, sequencer);

          // Yield each event individually for streaming
          for (const event of messageEvents) {
            yield event;
          }

          // Count tool calls
          totalToolCalls += message.content.filter(b => b.type === 'tool_use').length;
        }
      }

      // Phase: finalizing
      yield createProgressEvent('finalizing', sequencer);

      // Determine final status
      if (sdkResult.isError) {
        const taskError: TaskError = {
          category: 'unknown',
          message: sdkResult.resultText ?? 'Task completed with error',
        };
        yield createErrorEvent(taskError.category, taskError.message, sequencer);
        return;
      }

      // Emit terminal result event
      const summary = sdkResult.resultText ?? 'Task completed successfully';
      yield createResultEvent('completed', summary, totalToolCalls, sequencer);
    } catch (error: unknown) {
      // Check if aborted
      if (task.abortController.signal.aborted) {
        const taskError: TaskError = {
          category: 'timeout',
          message: 'Task execution was aborted',
        };
        yield createErrorEvent(taskError.category, taskError.message, sequencer);
        return;
      }

      // Map SDK error to TaskError
      const taskError = mapSdkError(error);
      yield createErrorEvent(taskError.category, taskError.message, sequencer);
    }
  }

  /**
   * Abort the current task execution by signaling the AbortController.
   */
  abort(): void {
    if (this.abortController && !this.abortController.signal.aborted) {
      this.abortController.abort();
    }
  }

  /**
   * Call the SDK query function with a 30-second instantiation timeout.
   * If the query doesn't resolve within the timeout, the abort controller
   * is signaled and a timeout error is thrown.
   */
  private async queryWithTimeout(
    options: SDKQueryOptions,
    abortController: AbortController,
  ): Promise<SDKQueryResult> {
    return new Promise<SDKQueryResult>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        abortController.abort();
        reject({ type: 'timeout', message: 'Session instantiation timed out after 30 seconds' });
      }, SESSION_TIMEOUT_MS);

      // Listen for external abort (e.g., task cancellation)
      const onAbort = () => {
        clearTimeout(timeoutId);
        reject({ type: 'timeout', message: 'Task execution was aborted' });
      };

      if (abortController.signal.aborted) {
        clearTimeout(timeoutId);
        reject({ type: 'timeout', message: 'Task execution was aborted' });
        return;
      }

      abortController.signal.addEventListener('abort', onAbort, { once: true });

      this.query(options)
        .then((result) => {
          clearTimeout(timeoutId);
          abortController.signal.removeEventListener('abort', onAbort);
          resolve(result);
        })
        .catch((err) => {
          clearTimeout(timeoutId);
          abortController.signal.removeEventListener('abort', onAbort);
          reject(err);
        });
    });
  }

  /**
   * Build SDK query options from a TaskPayload.
   *
   * Maps payload fields to SDK options:
   * - description + context → prompt
   * - toolConstraints → allowedTools
   * - contextBoundaries → cwd (first boundary or process.cwd())
   * - maxTurns → maxTurns
   * - systemPrompt → systemPrompt
   * - permissionMode → 'bypassPermissions' (headless execution)
   * - settingSources → [] (no filesystem settings)
   * - includePartialMessages → false (full messages only)
   * - abortController → per-task abort controller
   */
  buildQueryOptions(payload: TaskPayload, abortController: AbortController): SDKQueryOptions {
    const prompt = `${payload.description}\n\n${payload.context}`;
    const cwd = payload.contextBoundaries.length > 0
      ? payload.contextBoundaries[0]
      : process.cwd();

    const options: SDKQueryOptions = {
      prompt,
      allowedTools: payload.toolConstraints,
      cwd,
      permissionMode: 'bypassPermissions',
      settingSources: [],
      includePartialMessages: false,
      abortController,
    };

    if (payload.maxTurns !== undefined) {
      options.maxTurns = payload.maxTurns;
    }

    if (payload.systemPrompt !== undefined) {
      options.systemPrompt = payload.systemPrompt;
    }

    return options;
  }
}
