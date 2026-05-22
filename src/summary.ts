// Forge — Task Summary derivation for AI-optimized responses
// Requirements: 1.1, 1.4, 1.5, 1.6, 1.7, 1.8, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8

import type { ExecutionEvent, TaskError, TaskResult, ToolCallEvent } from './types.js';
import type { OutputBuffer } from './output-buffer.js';

// ─── Response Interface ──────────────────────────────────────────────────────

/**
 * Flat, AI-optimized summary of a completed or failed task.
 * Contains only scalar fields and string arrays — no nested objects.
 */
export interface TaskSummaryResponse {
  taskId: string;
  status: 'completed' | 'failed';
  summary: string;
  durationMs: number;
  toolsUsed: string[];       // deduplicated, max 200 items
  filesModified: string[];   // deduplicated, max 200 items
  errorDigest: string | null;
}

// ─── Input Interface ─────────────────────────────────────────────────────────

/**
 * Minimal shape of an internal task record needed for summary derivation.
 * Matches the fields available on TaskManager's InternalTaskRecord.
 */
export interface SummaryInput {
  id: string;
  status: 'completed' | 'failed';
  outputBuffer: OutputBuffer;
  error?: TaskError;
  result?: TaskResult;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const MAX_ARRAY_ITEMS = 200;
const MAX_ERROR_DIGEST_LENGTH = 500;

// ─── Derivation Logic ────────────────────────────────────────────────────────

/**
 * Derives a flat summary response from a completed/failed task record.
 *
 * - toolsUsed: deduplicated tool names from tool_call events, capped at 200
 * - filesModified: deduplicated file paths from write tool_call events, capped at 200
 * - errorDigest: error.category + ': ' + error.message, truncated to 500 chars (null if completed)
 * - durationMs: from record.result.durationMs
 * - summary: from record.result.summary
 */
export function deriveSummary(record: SummaryInput): TaskSummaryResponse {
  const events = record.outputBuffer.getAll();

  const toolsUsed = deriveToolsUsed(events);
  const filesModified = deriveFilesModified(events);
  const errorDigest = deriveErrorDigest(record.status, record.error);

  return {
    taskId: record.id,
    status: record.status,
    summary: record.result?.summary ?? '',
    durationMs: record.result?.durationMs ?? 0,
    toolsUsed,
    filesModified,
    errorDigest,
  };
}

// ─── Internal Helpers ────────────────────────────────────────────────────────

/**
 * Extracts deduplicated tool names from tool_call events, capped at MAX_ARRAY_ITEMS.
 */
function deriveToolsUsed(events: ExecutionEvent[]): string[] {
  const toolNames = new Set<string>();

  for (const event of events) {
    if (event.type === 'tool_call') {
      const data = event.data as ToolCallEvent;
      toolNames.add(data.toolName);
      if (toolNames.size >= MAX_ARRAY_ITEMS) break;
    }
  }

  return Array.from(toolNames);
}

/**
 * Extracts deduplicated file paths from write tool_call events, capped at MAX_ARRAY_ITEMS.
 * A "write" tool_call is one where toolName starts with "write".
 * The file path is extracted from event.data.input — using the `path` key or the first string value.
 */
function deriveFilesModified(events: ExecutionEvent[]): string[] {
  const filePaths = new Set<string>();

  for (const event of events) {
    if (event.type === 'tool_call') {
      const data = event.data as ToolCallEvent;
      if (data.toolName.startsWith('write')) {
        const filePath = extractFilePath(data.input);
        if (filePath) {
          filePaths.add(filePath);
          if (filePaths.size >= MAX_ARRAY_ITEMS) break;
        }
      }
    }
  }

  return Array.from(filePaths);
}

/**
 * Extracts a file path from a tool_call input object.
 * Looks for a `path` key first, then falls back to the first string value.
 */
function extractFilePath(input: Record<string, unknown>): string | null {
  // Prefer explicit 'path' key
  if (typeof input.path === 'string' && input.path.length > 0) {
    return input.path;
  }

  // Fallback: first string value in the input object
  for (const value of Object.values(input)) {
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }

  return null;
}

/**
 * Derives the error digest from task error info.
 * Returns null for completed tasks, or "category: message" truncated to 500 chars for failed tasks.
 */
function deriveErrorDigest(
  status: 'completed' | 'failed',
  error?: TaskError
): string | null {
  if (status === 'completed') {
    return null;
  }

  if (!error) {
    return 'unknown: Task failed without error details';
  }

  const digest = `${error.category}: ${error.message}`;
  if (digest.length <= MAX_ERROR_DIGEST_LENGTH) {
    return digest;
  }

  return digest.slice(0, MAX_ERROR_DIGEST_LENGTH);
}
