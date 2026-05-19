// Feature: forge-execution-bridge, Property 5: Event transformation preserves SDK message data
// Requirements: 3.2, 3.3, 3.4, 3.5, 3.6

import type {
  ExecutionEvent,
  ToolCallEvent,
  OutputEvent,
  ProgressEvent,
  ResultEvent,
  ErrorEvent,
  TaskError,
} from './types.js';
import { EventSequencer } from './event-sequencer.js';

// ─── SDK Message Types (local definitions — no SDK package dependency) ───────

export interface SdkToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface SdkToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
}

export interface SdkTextBlock {
  type: 'text';
  text: string;
}

export type SdkContentBlock = SdkToolUseBlock | SdkToolResultBlock | SdkTextBlock;

/** General content block type for loose SDK message compatibility */
export interface SdkGenericContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: string;
}

export interface SdkAssistantMessage {
  role: 'assistant';
  content: SdkGenericContentBlock[];
}

export interface SdkResultMessage {
  type: 'result';
  subtype: string;
  cost_usd: number;
  duration_ms: number;
  duration_api_ms: number;
  is_error: boolean;
  num_turns: number;
  result?: string;
  total_cost_usd: number;
}

// ─── Pure Transformer Functions (return data objects) ────────────────────────

/**
 * Convert an SDK tool_use block to a ToolCallEvent data object.
 *
 * @param block - The SDK tool_use content block
 * @param result - The tool result string, if available
 * @param durationMs - How long the tool call took in milliseconds
 */
export function transformToolUse(
  block: SdkToolUseBlock,
  result: string | undefined,
  durationMs: number,
): ToolCallEvent {
  return {
    toolName: block.name,
    input: block.input,
    result,
    durationMs,
  };
}

/**
 * Convert text content to an OutputEvent data object.
 *
 * @param text - The text content
 * @param isStderr - If true, this is stderr content (affects event type selection by caller)
 */
export function transformTextContent(text: string, isStderr?: boolean): OutputEvent {
  return {
    content: text,
  };
}

/**
 * Convert an SDK result message to either a ResultEvent (success) or ErrorEvent (failure).
 *
 * @param msg - The SDK result message
 * @param totalToolCalls - Total number of tool calls made during execution
 */
export function transformResult(
  msg: SdkResultMessage,
  totalToolCalls: number,
): ResultEvent | ErrorEvent {
  if (msg.is_error) {
    const category = mapResultSubtypeToCategory(msg.subtype);
    return {
      category,
      message: msg.result ?? `Task failed: ${msg.subtype}`,
    } satisfies ErrorEvent;
  }

  return {
    status: 'completed',
    summary: msg.result ?? 'Task completed successfully',
    totalToolCalls,
  } satisfies ResultEvent;
}

/**
 * Create a ProgressEvent data object.
 *
 * @param phase - The execution phase
 */
export function transformProgress(
  phase: 'initializing' | 'executing' | 'finalizing',
): ProgressEvent {
  return {
    phase,
  };
}

// ─── Sequencer-Coupled Functions (used by worker.ts) ─────────────────────────

/**
 * Transform an SDK assistant message into ExecutionEvents.
 * Iterates content blocks and maps:
 * - `tool_use` blocks → `tool_call` events
 * - `text` blocks → `stdout` events
 */
export function transformAssistantMessage(
  message: SdkAssistantMessage,
  sequencer: EventSequencer,
): ExecutionEvent[] {
  const events: ExecutionEvent[] = [];

  for (const block of message.content) {
    if (block.type === 'tool_use') {
      const toolBlock: SdkToolUseBlock = {
        type: 'tool_use',
        id: block.id ?? '',
        name: block.name ?? 'unknown',
        input: block.input ?? {},
      };
      events.push(
        sequencer.next('tool_call', transformToolUse(toolBlock, undefined, 0)),
      );
    } else if (block.type === 'text') {
      events.push(
        sequencer.next('stdout', transformTextContent(block.text ?? '')),
      );
    }
  }

  return events;
}

/**
 * Create a tool_call event representing a tool result with duration.
 */
export function transformToolResult(
  toolName: string,
  result: string,
  durationMs: number,
  sequencer: EventSequencer,
): ExecutionEvent {
  return sequencer.next('tool_call', {
    toolName,
    input: {},
    result,
    durationMs,
  });
}

/**
 * Create a terminal `result` event indicating task completion.
 */
export function createResultEvent(
  status: 'completed' | 'failed',
  summary: string,
  totalToolCalls: number,
  sequencer: EventSequencer,
): ExecutionEvent {
  return sequencer.next('result', {
    status,
    summary,
    totalToolCalls,
  });
}

/**
 * Create a terminal `error` event.
 */
export function createErrorEvent(
  category: TaskError['category'],
  message: string,
  sequencer: EventSequencer,
): ExecutionEvent {
  return sequencer.next('error', {
    category,
    message,
  });
}

/**
 * Create a `progress` event indicating execution phase transition.
 */
export function createProgressEvent(
  phase: 'initializing' | 'executing' | 'finalizing',
  sequencer: EventSequencer,
): ExecutionEvent {
  return sequencer.next('progress', transformProgress(phase));
}

// ─── Internal Helpers ────────────────────────────────────────────────────────

/**
 * Map an SDK result subtype to an error category.
 */
function mapResultSubtypeToCategory(
  subtype: string,
): TaskError['category'] {
  switch (subtype) {
    case 'error_max_turns':
      return 'tool_failure';
    case 'error_timeout':
      return 'timeout';
    case 'error_context_limit':
    case 'max_output_tokens':
      return 'context_limit';
    case 'error_sdk':
    case 'error_authentication':
    case 'error_rate_limit':
      return 'sdk_error';
    default:
      return 'unknown';
  }
}
