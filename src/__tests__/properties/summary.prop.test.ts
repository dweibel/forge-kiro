// Feature: ai-api-optimization, Properties 1–4: Summary derivation correctness

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { deriveSummary, type TaskSummaryResponse, type SummaryInput } from '../../summary.js';
import { OutputBuffer } from '../../output-buffer.js';
import type { ExecutionEvent, ToolCallEvent, TaskError } from '../../types.js';

/**
 * Validates: Requirements 1.1, 1.4, 1.5, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8
 */

// ─── Generators ──────────────────────────────────────────────────────────────

/** Generate a tool name (alphanumeric, 1–30 chars) */
const arbToolName = fc.stringOf(fc.char().filter((c) => /[a-z_]/.test(c)), { minLength: 1, maxLength: 30 });

/** Generate a file path */
const arbFilePath = fc.stringOf(fc.char().filter((c) => /[a-z0-9/._\-]/.test(c)), { minLength: 1, maxLength: 100 });

/** Generate a tool_call event with a given sequence number */
function arbToolCallEvent(seq: number): fc.Arbitrary<ExecutionEvent> {
  return fc.record({
    toolName: arbToolName,
    input: fc.constant({} as Record<string, unknown>),
    durationMs: fc.nat({ max: 10000 }),
  }).map((data) => ({
    type: 'tool_call' as const,
    sequence: seq,
    timestamp: new Date().toISOString(),
    data: data as ToolCallEvent,
  }));
}

/** Generate a write tool_call event (toolName starts with "write") */
function arbWriteToolCallEvent(seq: number): fc.Arbitrary<ExecutionEvent> {
  return fc.record({
    toolName: fc.constantFrom('write_file', 'write_to_file', 'write_config'),
    input: fc.record({ path: arbFilePath }).map((r) => r as Record<string, unknown>),
    durationMs: fc.nat({ max: 10000 }),
  }).map((data) => ({
    type: 'tool_call' as const,
    sequence: seq,
    timestamp: new Date().toISOString(),
    data: data as ToolCallEvent,
  }));
}

/** Generate a non-tool_call event (stdout, stderr, progress) */
function arbOtherEvent(seq: number): fc.Arbitrary<ExecutionEvent> {
  return fc.constantFrom('stdout', 'stderr', 'progress').map((type) => ({
    type: type as ExecutionEvent['type'],
    sequence: seq,
    timestamp: new Date().toISOString(),
    data: type === 'progress' ? { phase: 'executing' as const } : { content: 'output' },
  }));
}

/** Generate a mixed sequence of execution events */
const arbEventSequence: fc.Arbitrary<ExecutionEvent[]> = fc.array(
  fc.nat({ max: 2 }),
  { minLength: 0, maxLength: 50 },
).chain((choices) =>
  fc.tuple(
    ...choices.map((choice, idx) => {
      const seq = idx + 1;
      if (choice === 0) return arbToolCallEvent(seq);
      if (choice === 1) return arbWriteToolCallEvent(seq);
      return arbOtherEvent(seq);
    }),
  ),
);

/** Generate a task status */
const arbStatus = fc.constantFrom('completed' as const, 'failed' as const);

/** Generate a TaskError */
const arbTaskError: fc.Arbitrary<TaskError> = fc.record({
  category: fc.constantFrom('sdk_error' as const, 'timeout' as const, 'tool_failure' as const, 'context_limit' as const, 'unknown' as const),
  message: fc.string({ minLength: 1, maxLength: 1000 }),
});

/** Build a SummaryInput from generated data */
function buildSummaryInput(
  status: 'completed' | 'failed',
  events: ExecutionEvent[],
  error?: TaskError,
): SummaryInput {
  const outputBuffer = new OutputBuffer();
  for (const event of events) {
    outputBuffer.append(event);
  }
  return {
    id: 'task-' + Math.random().toString(36).slice(2, 10),
    status,
    outputBuffer,
    error: status === 'failed' ? (error ?? { category: 'unknown', message: 'test failure' }) : undefined,
    result: { summary: 'Task completed successfully', durationMs: 1234, totalToolCalls: events.filter((e) => e.type === 'tool_call').length },
  };
}

// ─── Property 1: Summary derivation produces a flat, complete response ───────

describe('Property 1: Summary derivation produces a flat, complete response', () => {
  it('deriveSummary produces a JSON object with exactly the required fields, correct types, and no nested objects', () => {
    fc.assert(
      fc.property(
        arbStatus,
        arbEventSequence,
        arbTaskError,
        (status, events, error) => {
          const input = buildSummaryInput(status, events, error);
          const result = deriveSummary(input);

          // Exactly the required fields
          const keys = Object.keys(result).sort();
          expect(keys).toEqual(['durationMs', 'errorDigest', 'filesModified', 'status', 'summary', 'taskId', 'toolsUsed']);

          // Type checks
          expect(typeof result.taskId).toBe('string');
          expect(['completed', 'failed']).toContain(result.status);
          expect(typeof result.summary).toBe('string');
          expect(typeof result.durationMs).toBe('number');
          expect(Number.isInteger(result.durationMs)).toBe(true);
          expect(result.durationMs).toBeGreaterThanOrEqual(0);
          expect(Array.isArray(result.toolsUsed)).toBe(true);
          expect(Array.isArray(result.filesModified)).toBe(true);
          expect(result.errorDigest === null || typeof result.errorDigest === 'string').toBe(true);

          // No nested objects in arrays
          for (const tool of result.toolsUsed) {
            expect(typeof tool).toBe('string');
          }
          for (const file of result.filesModified) {
            expect(typeof file).toBe('string');
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── Property 2: Tool and file deduplication ─────────────────────────────────

describe('Property 2: Tool and file deduplication', () => {
  it('toolsUsed equals the deduplicated set of toolName values from tool_call events', () => {
    fc.assert(
      fc.property(
        arbEventSequence,
        (events) => {
          const input = buildSummaryInput('completed', events);
          const result = deriveSummary(input);

          // Compute expected deduplicated tool names
          const expectedTools = new Set<string>();
          for (const event of events) {
            if (event.type === 'tool_call') {
              const data = event.data as ToolCallEvent;
              expectedTools.add(data.toolName);
            }
          }

          // Result should contain exactly the deduplicated set (order doesn't matter)
          expect(new Set(result.toolsUsed)).toEqual(expectedTools);
          // No duplicates
          expect(result.toolsUsed.length).toBe(new Set(result.toolsUsed).size);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('filesModified equals the deduplicated set of file paths from write tool_call events', () => {
    fc.assert(
      fc.property(
        arbEventSequence,
        (events) => {
          const input = buildSummaryInput('completed', events);
          const result = deriveSummary(input);

          // Compute expected deduplicated file paths from write tool calls
          const expectedFiles = new Set<string>();
          for (const event of events) {
            if (event.type === 'tool_call') {
              const data = event.data as ToolCallEvent;
              if (data.toolName.startsWith('write')) {
                const filePath = (data.input as Record<string, unknown>).path;
                if (typeof filePath === 'string' && filePath.length > 0) {
                  expectedFiles.add(filePath);
                }
              }
            }
          }

          // Result should contain exactly the deduplicated set
          expect(new Set(result.filesModified)).toEqual(expectedFiles);
          // No duplicates
          expect(result.filesModified.length).toBe(new Set(result.filesModified).size);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── Property 3: Error digest correctness ────────────────────────────────────

describe('Property 3: Error digest correctness', () => {
  it('for failed tasks, errorDigest is a non-empty string of at most 500 characters', () => {
    fc.assert(
      fc.property(
        arbEventSequence,
        arbTaskError,
        (events, error) => {
          const input = buildSummaryInput('failed', events, error);
          const result = deriveSummary(input);

          expect(result.errorDigest).not.toBeNull();
          expect(typeof result.errorDigest).toBe('string');
          expect(result.errorDigest!.length).toBeGreaterThan(0);
          expect(result.errorDigest!.length).toBeLessThanOrEqual(500);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('for completed tasks, errorDigest is null', () => {
    fc.assert(
      fc.property(
        arbEventSequence,
        (events) => {
          const input = buildSummaryInput('completed', events);
          const result = deriveSummary(input);

          expect(result.errorDigest).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── Property 4: Array size cap ──────────────────────────────────────────────

describe('Property 4: Array size cap', () => {
  it('toolsUsed contains at most 200 items even with more than 200 unique tool names', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 201, max: 350 }),
        (uniqueToolCount) => {
          // Generate events with uniqueToolCount distinct tool names
          const events: ExecutionEvent[] = [];
          for (let i = 0; i < uniqueToolCount; i++) {
            events.push({
              type: 'tool_call',
              sequence: i + 1,
              timestamp: new Date().toISOString(),
              data: {
                toolName: `tool_${i.toString().padStart(4, '0')}`,
                input: {},
                durationMs: 10,
              } as ToolCallEvent,
            });
          }

          const input = buildSummaryInput('completed', events);
          const result = deriveSummary(input);

          expect(result.toolsUsed.length).toBeLessThanOrEqual(200);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('filesModified contains at most 200 items even with more than 200 unique file paths', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 201, max: 350 }),
        (uniqueFileCount) => {
          // Generate write events with uniqueFileCount distinct file paths
          const events: ExecutionEvent[] = [];
          for (let i = 0; i < uniqueFileCount; i++) {
            events.push({
              type: 'tool_call',
              sequence: i + 1,
              timestamp: new Date().toISOString(),
              data: {
                toolName: 'write_file',
                input: { path: `/src/file_${i.toString().padStart(4, '0')}.ts` },
                durationMs: 10,
              } as ToolCallEvent,
            });
          }

          const input = buildSummaryInput('completed', events);
          const result = deriveSummary(input);

          expect(result.filesModified.length).toBeLessThanOrEqual(200);
        },
      ),
      { numRuns: 100 },
    );
  });
});
