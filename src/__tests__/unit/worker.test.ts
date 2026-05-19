// Feature: forge-execution-bridge — Unit tests for ClaudeWorker
// Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ClaudeWorker } from '../../worker.js';
import type { SDKQueryOptions, SDKQueryResult, QueryFunction } from '../../worker.js';
import type { TaskRecord, TaskPayload, ExecutionEvent } from '../../types.js';

// ─── Test Helpers ────────────────────────────────────────────────────────────

function buildTaskRecord(overrides?: Partial<TaskPayload>): TaskRecord {
  const payload: TaskPayload = {
    description: 'Test task description',
    context: 'Test context for the task',
    toolConstraints: ['Read', 'Write', 'Bash'],
    contextBoundaries: ['/workspace/project'],
    maxTurns: 10,
    systemPrompt: 'You are a helpful assistant',
    ...overrides,
  };

  return {
    id: 'task-001',
    status: 'running',
    payload,
    createdAt: new Date(),
    startedAt: new Date(),
    events: [],
    abortController: new AbortController(),
    subscribers: new Set(),
  };
}

async function collectEvents(gen: AsyncGenerator<ExecutionEvent>): Promise<ExecutionEvent[]> {
  const events: ExecutionEvent[] = [];
  for await (const event of gen) {
    events.push(event);
  }
  return events;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ClaudeWorker', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ─── Happy Path ──────────────────────────────────────────────────────────

  describe('happy path execution', () => {
    it('yields progress, tool_call, stdout, and result events in correct order', async () => {
      const mockQuery: QueryFunction = vi.fn().mockResolvedValue({
        messages: [
          {
            role: 'assistant',
            content: [
              { type: 'tool_use', id: 'tool-1', name: 'Read', input: { path: '/file.ts' } },
              { type: 'text', text: 'I read the file contents.' },
              { type: 'tool_use', id: 'tool-2', name: 'Write', input: { path: '/out.ts', content: 'code' } },
            ],
          },
        ],
        resultText: 'Task completed successfully',
        isError: false,
      } satisfies SDKQueryResult);

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      // Verify event type sequence
      const types = events.map(e => e.type);
      expect(types).toEqual([
        'progress',   // initializing
        'progress',   // executing
        'tool_call',  // Read
        'stdout',     // text block
        'tool_call',  // Write
        'progress',   // finalizing
        'result',     // terminal
      ]);

      // Verify progress phases
      const progressEvents = events.filter(e => e.type === 'progress');
      expect(progressEvents[0].data).toEqual({ phase: 'initializing' });
      expect(progressEvents[1].data).toEqual({ phase: 'executing' });
      expect(progressEvents[2].data).toEqual({ phase: 'finalizing' });

      // Verify tool_call events
      const toolCalls = events.filter(e => e.type === 'tool_call');
      expect(toolCalls[0].data).toMatchObject({ toolName: 'Read', input: { path: '/file.ts' } });
      expect(toolCalls[1].data).toMatchObject({ toolName: 'Write', input: { path: '/out.ts', content: 'code' } });

      // Verify stdout event
      const stdoutEvents = events.filter(e => e.type === 'stdout');
      expect(stdoutEvents[0].data).toEqual({ content: 'I read the file contents.' });

      // Verify result event
      const resultEvent = events.find(e => e.type === 'result');
      expect(resultEvent!.data).toEqual({
        status: 'completed',
        summary: 'Task completed successfully',
        totalToolCalls: 2,
      });
    });

    it('assigns monotonically increasing sequence numbers', async () => {
      const mockQuery: QueryFunction = vi.fn().mockResolvedValue({
        messages: [
          {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Hello' },
            ],
          },
        ],
        resultText: 'Done',
        isError: false,
      });

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      for (let i = 1; i < events.length; i++) {
        expect(events[i].sequence).toBeGreaterThan(events[i - 1].sequence);
      }
    });

    it('assigns ISO 8601 timestamps to all events', async () => {
      const mockQuery: QueryFunction = vi.fn().mockResolvedValue({
        messages: [],
        resultText: 'Done',
        isError: false,
      });

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      for (const event of events) {
        expect(event.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      }
    });
  });

  // ─── buildQueryOptions ───────────────────────────────────────────────────

  describe('buildQueryOptions', () => {
    it('maps payload fields correctly to SDK options', () => {
      const mockQuery: QueryFunction = vi.fn();
      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const abortController = new AbortController();

      const options = worker.buildQueryOptions(task.payload, abortController);

      // description + context → prompt
      expect(options.prompt).toBe('Test task description\n\nTest context for the task');

      // toolConstraints → allowedTools
      expect(options.allowedTools).toEqual(['Read', 'Write', 'Bash']);

      // contextBoundaries[0] → cwd
      expect(options.cwd).toBe('/workspace/project');

      // maxTurns
      expect(options.maxTurns).toBe(10);

      // systemPrompt
      expect(options.systemPrompt).toBe('You are a helpful assistant');

      // permissionMode
      expect(options.permissionMode).toBe('bypassPermissions');

      // abortController is passed through
      expect(options.abortController).toBe(abortController);
    });

    it('uses process.cwd() when contextBoundaries is empty', () => {
      const mockQuery: QueryFunction = vi.fn();
      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord({ contextBoundaries: [] });
      const abortController = new AbortController();

      const options = worker.buildQueryOptions(task.payload, abortController);

      expect(options.cwd).toBe(process.cwd());
    });

    it('omits maxTurns when not specified in payload', () => {
      const mockQuery: QueryFunction = vi.fn();
      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord({ maxTurns: undefined });
      const abortController = new AbortController();

      const options = worker.buildQueryOptions(task.payload, abortController);

      expect(options.maxTurns).toBeUndefined();
    });

    it('omits systemPrompt when not specified in payload', () => {
      const mockQuery: QueryFunction = vi.fn();
      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord({ systemPrompt: undefined });
      const abortController = new AbortController();

      const options = worker.buildQueryOptions(task.payload, abortController);

      expect(options.systemPrompt).toBeUndefined();
    });

    it('sets settingSources to empty array', () => {
      const mockQuery: QueryFunction = vi.fn();
      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const abortController = new AbortController();

      const options = worker.buildQueryOptions(task.payload, abortController);

      expect(options.settingSources).toEqual([]);
    });

    it('sets includePartialMessages to false', () => {
      const mockQuery: QueryFunction = vi.fn();
      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const abortController = new AbortController();

      const options = worker.buildQueryOptions(task.payload, abortController);

      expect((options as Record<string, unknown>).includePartialMessages).toBe(false);
    });
  });

  // ─── Error Handling ──────────────────────────────────────────────────────

  describe('error handling', () => {
    it('yields error event when query throws an SDK error', async () => {
      const mockQuery: QueryFunction = vi.fn().mockRejectedValue({
        type: 'authentication_failed',
        message: 'Invalid API key',
      });

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      const types = events.map(e => e.type);
      expect(types).toContain('error');

      const errorEvent = events.find(e => e.type === 'error');
      expect(errorEvent!.data).toMatchObject({
        category: 'sdk_error',
        message: expect.stringContaining('Authentication failed'),
      });
    });

    it('yields error event with timeout category for timeout errors', async () => {
      const mockQuery: QueryFunction = vi.fn().mockRejectedValue({
        type: 'timeout',
        message: 'Connection timed out',
      });

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      const errorEvent = events.find(e => e.type === 'error');
      expect(errorEvent!.data).toMatchObject({
        category: 'timeout',
      });
    });

    it('yields error event with context_limit category for token limit errors', async () => {
      const mockQuery: QueryFunction = vi.fn().mockRejectedValue({
        type: 'max_output_tokens',
        message: 'Output token limit exceeded',
      });

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      const errorEvent = events.find(e => e.type === 'error');
      expect(errorEvent!.data).toMatchObject({
        category: 'context_limit',
      });
    });

    it('always emits initializing progress before error', async () => {
      const mockQuery: QueryFunction = vi.fn().mockRejectedValue(new Error('unexpected'));

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      expect(events[0].type).toBe('progress');
      expect(events[0].data).toEqual({ phase: 'initializing' });
    });
  });

  // ─── Abort Handling ──────────────────────────────────────────────────────

  describe('abort handling', () => {
    it('yields timeout error when abort is signaled during query execution', async () => {
      vi.useFakeTimers();

      // Query that never resolves (simulates a hanging SDK call)
      const mockQuery: QueryFunction = vi.fn().mockImplementation(() => {
        return new Promise(() => {
          // Never resolves — timeout will fire
        });
      });

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();

      const eventsPromise = collectEvents(worker.execute(task));

      // Advance past the 30-second timeout
      await vi.advanceTimersByTimeAsync(30_000);

      const events = await eventsPromise;

      const errorEvent = events.find(e => e.type === 'error');
      expect(errorEvent).toBeDefined();
      expect(errorEvent!.data).toMatchObject({
        category: 'timeout',
      });

      vi.useRealTimers();
    });

    it('yields timeout error when externally aborted before query resolves', async () => {
      vi.useFakeTimers();

      const mockQuery: QueryFunction = vi.fn().mockImplementation(() => {
        return new Promise(() => {
          // Never resolves
        });
      });

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();

      const eventsPromise = collectEvents(worker.execute(task));

      // Externally abort after a short delay
      await vi.advanceTimersByTimeAsync(100);
      task.abortController.abort();

      // Allow microtasks to settle
      await vi.advanceTimersByTimeAsync(0);

      const events = await eventsPromise;

      const errorEvent = events.find(e => e.type === 'error');
      expect(errorEvent).toBeDefined();
      expect(errorEvent!.data).toMatchObject({
        category: 'timeout',
        message: expect.stringContaining('aborted'),
      });

      vi.useRealTimers();
    });

    it('abort() method signals the abort controller', async () => {
      vi.useFakeTimers();

      // Query that never resolves so we can abort mid-flight
      const mockQuery: QueryFunction = vi.fn().mockImplementation(() => {
        return new Promise(() => {});
      });

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();

      // Start execution (sets internal abortController)
      const eventsPromise = collectEvents(worker.execute(task));

      // Let the generator advance to the query call
      await vi.advanceTimersByTimeAsync(0);

      // Abort via the worker's public method
      worker.abort();

      expect(task.abortController.signal.aborted).toBe(true);

      // Let the abort propagate
      await vi.advanceTimersByTimeAsync(0);

      const events = await eventsPromise;
      const errorEvent = events.find(e => e.type === 'error');
      expect(errorEvent).toBeDefined();
      expect(errorEvent!.data).toMatchObject({
        category: 'timeout',
      });

      vi.useRealTimers();
    });
  });

  // ─── SDK Error Result (isError=true) ─────────────────────────────────────

  describe('SDK error result (isError=true)', () => {
    it('yields error event when SDK returns isError=true', async () => {
      const mockQuery: QueryFunction = vi.fn().mockResolvedValue({
        messages: [
          {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Attempting task...' },
            ],
          },
        ],
        resultText: 'Task failed due to permission denied',
        isError: true,
      } satisfies SDKQueryResult);

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      const types = events.map(e => e.type);
      // Should still have progress events and message events before the error
      expect(types).toContain('progress');
      expect(types).toContain('error');
      expect(types).not.toContain('result');

      const errorEvent = events.find(e => e.type === 'error');
      expect(errorEvent!.data).toMatchObject({
        category: 'unknown',
        message: 'Task failed due to permission denied',
      });
    });

    it('yields error with default message when resultText is undefined', async () => {
      const mockQuery: QueryFunction = vi.fn().mockResolvedValue({
        messages: [],
        isError: true,
      } satisfies SDKQueryResult);

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      const errorEvent = events.find(e => e.type === 'error');
      expect(errorEvent).toBeDefined();
      expect(errorEvent!.data).toMatchObject({
        category: 'unknown',
        message: 'Task completed with error',
      });
    });
  });

  // ─── Empty Messages ──────────────────────────────────────────────────────

  describe('empty messages', () => {
    it('yields progress events and result with 0 tool calls when messages is empty', async () => {
      const mockQuery: QueryFunction = vi.fn().mockResolvedValue({
        messages: [],
        resultText: 'No actions needed',
        isError: false,
      } satisfies SDKQueryResult);

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      const types = events.map(e => e.type);
      expect(types).toEqual([
        'progress',   // initializing
        'progress',   // executing
        'progress',   // finalizing
        'result',     // terminal
      ]);

      // Verify progress phases
      const progressEvents = events.filter(e => e.type === 'progress');
      expect(progressEvents[0].data).toEqual({ phase: 'initializing' });
      expect(progressEvents[1].data).toEqual({ phase: 'executing' });
      expect(progressEvents[2].data).toEqual({ phase: 'finalizing' });

      // Verify result has 0 tool calls
      const resultEvent = events.find(e => e.type === 'result');
      expect(resultEvent!.data).toEqual({
        status: 'completed',
        summary: 'No actions needed',
        totalToolCalls: 0,
      });
    });

    it('uses default summary when resultText is undefined', async () => {
      const mockQuery: QueryFunction = vi.fn().mockResolvedValue({
        messages: [],
        isError: false,
      } satisfies SDKQueryResult);

      const worker = new ClaudeWorker(mockQuery);
      const task = buildTaskRecord();
      const events = await collectEvents(worker.execute(task));

      const resultEvent = events.find(e => e.type === 'result');
      expect(resultEvent!.data).toMatchObject({
        summary: 'Task completed successfully',
        totalToolCalls: 0,
      });
    });
  });
});
