// Feature: forge-execution-bridge — Comprehensive tests for TaskManager
// Validates: Requirements 1.3, 2.1, 4.1, 9.3, 9.4, 9.5, 10.2, 10.3, 10.4

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { TaskManager } from '../../task-manager.js';
import type { QueryFunction, SDKQueryResult } from '../../worker.js';
import type { ForgeConfig, TaskPayload, ExecutionEvent } from '../../types.js';

// ─── Test Helpers ────────────────────────────────────────────────────────────

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'forge-tm-test-'));
}

function makeConfig(tempDir: string, overrides?: Partial<ForgeConfig>): ForgeConfig {
  return {
    port: 3100,
    apiKey: 'test-key',
    openrouterApiKey: 'sk-or-test',
    openrouterModel: 'anthropic/claude-sonnet-4',
    openrouterBaseUrl: 'https://openrouter.ai/api/v1',
    openrouterMaxTokens: 16384,
    maxConcurrent: 3,
    outputRetentionMs: 60_000,
    maxEventsPerTask: 10_000,
    maxPayloadBytes: 1_048_576,
    logFilePath: join(tempDir, 'execution.log'),
    maxLogFileBytes: 104_857_600,
    sessionTimeoutMs: 30_000,
    ...overrides,
  };
}

const validPayload: TaskPayload = {
  description: 'Test task',
  context: 'Test context',
  toolConstraints: ['Read', 'Write'],
  contextBoundaries: ['/workspace'],
};

/** UUID v4 regex pattern */
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Poll for a task to reach a specific status, with timeout.
 */
async function waitForStatus(
  tm: TaskManager,
  taskId: string,
  status: string,
  timeoutMs = 5000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = tm.getStatus(taskId);
    if (s && s.status === status) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Task ${taskId} did not reach status '${status}' within ${timeoutMs}ms`);
}

function cleanupTempDir(tempDir: string): void {
  try {
    const files = readdirSync(tempDir);
    for (const file of files) {
      unlinkSync(join(tempDir, file));
    }
    rmdirSync(tempDir);
  } catch {
    // ignore cleanup errors
  }
}

// ─── 1. Unit Tests (Synchronous Methods) ────────────────────────────────────

describe('TaskManager — Unit Tests (synchronous methods)', () => {
  let tempDir: string;
  let config: ForgeConfig;
  let neverResolvingQuery: QueryFunction;
  let tm: TaskManager;

  beforeEach(() => {
    vi.useFakeTimers();
    tempDir = makeTempDir();
    config = makeConfig(tempDir);
    // Query that never resolves — tasks stay in accepted/running state
    neverResolvingQuery = vi.fn().mockImplementation(() => new Promise(() => {}));
    tm = new TaskManager(config, neverResolvingQuery);
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanupTempDir(tempDir);
  });

  it('submit() returns an object with a valid UUID taskId', () => {
    const result = tm.submit(validPayload);
    expect(result).toHaveProperty('taskId');
    expect((result as { taskId: string }).taskId).toMatch(UUID_REGEX);
  });

  it('submit() returns { error: "at_capacity" } when concurrency limit reached', () => {
    // Fill all 3 slots
    for (let i = 0; i < config.maxConcurrent; i++) {
      const r = tm.submit(validPayload);
      expect(r).toHaveProperty('taskId');
    }
    // Next submission should be rejected
    const result = tm.submit(validPayload);
    expect(result).toEqual({ error: 'at_capacity' });
  });

  it('submit() returns { error: "at_capacity" } after shutdown() is called', async () => {
    // Start shutdown (don't await — it polls with real setTimeout internally)
    const shutdownPromise = tm.shutdown();
    // Advance timers so the shutdown loop can proceed
    await vi.advanceTimersByTimeAsync(250);

    const result = tm.submit(validPayload);
    expect(result).toEqual({ error: 'at_capacity' });

    // Let shutdown complete (no running tasks, so it should finish quickly)
    await vi.advanceTimersByTimeAsync(60_000);
    await shutdownPromise;
  });

  it('getStatus() returns undefined for non-existent taskId', () => {
    expect(tm.getStatus('non-existent-id')).toBeUndefined();
  });

  it('getStatus() returns TaskStatusResponse with correct fields for existing task', () => {
    const result = tm.submit(validPayload) as { taskId: string };
    const status = tm.getStatus(result.taskId);

    expect(status).toBeDefined();
    expect(status!.taskId).toBe(result.taskId);
    expect(['accepted', 'running']).toContain(status!.status);
    expect(status!.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('getOutput() returns undefined for non-existent taskId', () => {
    expect(tm.getOutput('non-existent-id')).toBeUndefined();
  });

  it('getOutput() returns TaskOutputResponse for existing task', () => {
    const result = tm.submit(validPayload) as { taskId: string };
    const output = tm.getOutput(result.taskId);

    expect(output).toBeDefined();
    expect(output!.taskId).toBe(result.taskId);
    expect(output!.events).toBeInstanceOf(Array);
    expect(typeof output!.totalEvents).toBe('number');
    expect(typeof output!.bufferOverflow).toBe('boolean');
  });

  it('getStreamSubscription() returns undefined for non-existent taskId', () => {
    expect(tm.getStreamSubscription('non-existent-id')).toBeUndefined();
  });

  it('getStreamSubscription() returns subscribe/unsubscribe functions for existing task', () => {
    const result = tm.submit(validPayload) as { taskId: string };
    const sub = tm.getStreamSubscription(result.taskId);

    expect(sub).toBeDefined();
    expect(typeof sub!.subscribe).toBe('function');
    expect(typeof sub!.unsubscribe).toBe('function');
  });

  it('getRunningCount() reflects number of active tasks', () => {
    expect(tm.getRunningCount()).toBe(0);

    tm.submit(validPayload);
    expect(tm.getRunningCount()).toBe(1);

    tm.submit(validPayload);
    expect(tm.getRunningCount()).toBe(2);
  });

  it('getAvailableSlots() decreases after submit', () => {
    expect(tm.getAvailableSlots()).toBe(config.maxConcurrent);

    tm.submit(validPayload);
    expect(tm.getAvailableSlots()).toBe(config.maxConcurrent - 1);

    tm.submit(validPayload);
    expect(tm.getAvailableSlots()).toBe(config.maxConcurrent - 2);
  });

  it('getCapacity() returns configured maxConcurrent', () => {
    expect(tm.getCapacity()).toBe(config.maxConcurrent);
  });

  it('isShuttingDown() returns false initially, true after shutdown()', async () => {
    expect(tm.isShuttingDown()).toBe(false);

    const shutdownPromise = tm.shutdown();
    expect(tm.isShuttingDown()).toBe(true);

    // Let shutdown complete
    await vi.advanceTimersByTimeAsync(60_000);
    await shutdownPromise;
  });

  it('task IDs are unique across multiple submissions', () => {
    const ids = new Set<string>();
    for (let i = 0; i < config.maxConcurrent; i++) {
      const result = tm.submit(validPayload) as { taskId: string };
      ids.add(result.taskId);
    }
    expect(ids.size).toBe(config.maxConcurrent);
  });
});

// ─── 2. Integration Tests (Async Execution Lifecycle) ────────────────────────

describe('TaskManager — Integration Tests (async lifecycle)', () => {
  let tempDir: string;
  let config: ForgeConfig;

  beforeEach(() => {
    tempDir = makeTempDir();
    config = makeConfig(tempDir);
  });

  afterEach(() => {
    cleanupTempDir(tempDir);
  });

  function makeSuccessQuery(): QueryFunction {
    return vi.fn().mockResolvedValue({
      messages: [
        {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'tool-1', name: 'Read', input: { path: '/file.ts' } },
            { type: 'text', text: 'Read the file.' },
          ],
        },
      ],
      resultText: 'Task completed successfully',
      isError: false,
    } satisfies SDKQueryResult);
  }

  function makeFailingQuery(): QueryFunction {
    return vi.fn().mockRejectedValue({
      type: 'authentication_failed',
      message: 'Invalid API key',
    });
  }

  it('successful task transitions from accepted/running to completed', async () => {
    const tm = new TaskManager(config, makeSuccessQuery());
    const result = tm.submit(validPayload) as { taskId: string };

    await waitForStatus(tm, result.taskId, 'completed');

    const status = tm.getStatus(result.taskId);
    expect(status!.status).toBe('completed');
    expect(status!.completedAt).toBeDefined();
    expect(status!.result).toBeDefined();
    expect(status!.result!.summary).toBe('Task completed successfully');
  });

  it('failed task transitions to failed with error details', async () => {
    const tm = new TaskManager(config, makeFailingQuery());
    const result = tm.submit(validPayload) as { taskId: string };

    await waitForStatus(tm, result.taskId, 'failed');

    const status = tm.getStatus(result.taskId);
    expect(status!.status).toBe('failed');
    expect(status!.error).toBeDefined();
    expect(status!.error!.category).toBeDefined();
    expect(status!.error!.message).toBeDefined();
  });

  it('after completion, getOutput() returns execution events', async () => {
    const tm = new TaskManager(config, makeSuccessQuery());
    const result = tm.submit(validPayload) as { taskId: string };

    await waitForStatus(tm, result.taskId, 'completed');

    const output = tm.getOutput(result.taskId);
    expect(output).toBeDefined();
    expect(output!.events.length).toBeGreaterThan(0);
    // Should contain progress, tool_call, stdout, and result events
    const types = output!.events.map(e => e.type);
    expect(types).toContain('progress');
    expect(types).toContain('result');
  });

  it('subscribers receive events during execution', async () => {
    const tm = new TaskManager(config, makeSuccessQuery());
    const result = tm.submit(validPayload) as { taskId: string };

    const receivedEvents: ExecutionEvent[] = [];
    const sub = tm.getStreamSubscription(result.taskId);
    expect(sub).toBeDefined();
    sub!.subscribe((event) => {
      receivedEvents.push(event);
    });

    await waitForStatus(tm, result.taskId, 'completed');

    // Subscriber should have received events
    expect(receivedEvents.length).toBeGreaterThan(0);
    const types = receivedEvents.map(e => e.type);
    expect(types).toContain('progress');
  });

  it('concurrency slot is released after task completes', async () => {
    const tm = new TaskManager(config, makeSuccessQuery());

    expect(tm.getAvailableSlots()).toBe(3);

    const result = tm.submit(validPayload) as { taskId: string };
    // Slot consumed
    expect(tm.getAvailableSlots()).toBeLessThan(3);

    await waitForStatus(tm, result.taskId, 'completed');

    // Slot released
    expect(tm.getAvailableSlots()).toBe(3);
  });

  it('multiple concurrent tasks all complete independently', async () => {
    const tm = new TaskManager(config, makeSuccessQuery());

    const ids: string[] = [];
    for (let i = 0; i < config.maxConcurrent; i++) {
      const r = tm.submit(validPayload) as { taskId: string };
      ids.push(r.taskId);
    }

    // Wait for all to complete
    await Promise.all(ids.map(id => waitForStatus(tm, id, 'completed')));

    for (const id of ids) {
      const status = tm.getStatus(id);
      expect(status!.status).toBe('completed');
    }
  });

  it('one task failing does not affect other running tasks', async () => {
    // Alternate between success and failure queries
    let callCount = 0;
    const mixedQuery: QueryFunction = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 2) {
        return Promise.reject({ type: 'api_error', message: 'Simulated failure' });
      }
      return Promise.resolve({
        messages: [
          { role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
        ],
        resultText: 'Success',
        isError: false,
      } satisfies SDKQueryResult);
    });

    const tm = new TaskManager(config, mixedQuery);

    const r1 = tm.submit(validPayload) as { taskId: string };
    const r2 = tm.submit(validPayload) as { taskId: string };
    const r3 = tm.submit(validPayload) as { taskId: string };

    // Wait for all to reach a terminal state by polling
    async function waitForTerminal(taskId: string, timeoutMs = 8000): Promise<void> {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const s = tm.getStatus(taskId);
        if (s && (s.status === 'completed' || s.status === 'failed')) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error(`Task ${taskId} did not reach terminal state within ${timeoutMs}ms`);
    }

    await Promise.all([
      waitForTerminal(r1.taskId),
      waitForTerminal(r2.taskId),
      waitForTerminal(r3.taskId),
    ]);

    // All tasks should be in a terminal state
    const statuses = [r1, r2, r3].map(r => tm.getStatus(r.taskId)!.status);
    for (const s of statuses) {
      expect(['completed', 'failed']).toContain(s);
    }

    // At least one should have completed and at least one should have failed
    expect(statuses).toContain('completed');
    expect(statuses).toContain('failed');
  }, 10_000);

  it('evicts task after outputRetentionMs', async () => {
    vi.useFakeTimers();
    // Use a fast-completing query so we don't fight with fake timers on the worker timeout
    const fastQuery: QueryFunction = vi.fn().mockResolvedValue({
      messages: [],
      resultText: 'Done',
      isError: false,
    } satisfies SDKQueryResult);

    const shortRetentionConfig = makeConfig(tempDir, { outputRetentionMs: 5_000 });
    const tm = new TaskManager(shortRetentionConfig, fastQuery);

    const result = tm.submit(validPayload) as { taskId: string };

    // Let the task execute (advance past the 30s worker timeout guard)
    await vi.advanceTimersByTimeAsync(0);
    // Allow microtasks to settle
    await vi.advanceTimersByTimeAsync(0);

    // Task should be completed
    const status = tm.getStatus(result.taskId);
    expect(status).toBeDefined();
    expect(status!.status).toBe('completed');

    // Advance past eviction TTL
    await vi.advanceTimersByTimeAsync(5_000);

    // Task should be evicted
    expect(tm.getStatus(result.taskId)).toBeUndefined();

    vi.useRealTimers();
  });
});

// ─── 3. Property-Based Tests (Concurrency Invariant) ─────────────────────────

describe('TaskManager — Property-Based Tests (concurrency invariants)', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = makeTempDir();
  });

  afterEach(() => {
    cleanupTempDir(tempDir);
  });

  it('running count never exceeds maxConcurrent for any number of submissions', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 4, max: 12 }),
        fc.integer({ min: 1, max: 5 }),
        async (numSubmissions, maxConcurrent) => {
          // Clamp maxConcurrent to valid range for ConcurrencyGate (1-10)
          const clampedMax = Math.min(Math.max(maxConcurrent, 1), 10);
          const localTempDir = makeTempDir();
          const localConfig = makeConfig(localTempDir, { maxConcurrent: clampedMax });

          // Use a query that resolves after a small random delay
          const query: QueryFunction = vi.fn().mockImplementation(
            () => new Promise(resolve => {
              setTimeout(() => resolve({
                messages: [],
                resultText: 'Done',
                isError: false,
              }), Math.random() * 10);
            }),
          );

          const tm = new TaskManager(localConfig, query);

          // Submit more tasks than maxConcurrent
          for (let i = 0; i < numSubmissions; i++) {
            tm.submit(validPayload);
            // Invariant: running count never exceeds maxConcurrent
            expect(tm.getRunningCount()).toBeLessThanOrEqual(clampedMax);
          }

          cleanupTempDir(localTempDir);
        },
      ),
      { numRuns: 20 },
    );
  });

  it('every submitted task that gets a taskId eventually reaches a terminal state', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 6 }),
        async (numTasks) => {
          const localTempDir = makeTempDir();
          const localConfig = makeConfig(localTempDir, { maxConcurrent: 3 });

          const query: QueryFunction = vi.fn().mockImplementation(
            () => new Promise(resolve => {
              setTimeout(() => resolve({
                messages: [],
                resultText: 'Done',
                isError: false,
              }), 5 + Math.random() * 15);
            }),
          );

          const tm = new TaskManager(localConfig, query);
          const taskIds: string[] = [];

          for (let i = 0; i < numTasks; i++) {
            const result = tm.submit(validPayload);
            if ('taskId' in result) {
              taskIds.push(result.taskId);
            }
          }

          // Wait for all accepted tasks to complete
          for (const id of taskIds) {
            await waitForStatus(tm, id, 'completed', 10_000).catch(() =>
              waitForStatus(tm, id, 'failed', 5_000),
            );
          }

          // All tasks with IDs should be in terminal state
          for (const id of taskIds) {
            const status = tm.getStatus(id);
            expect(status).toBeDefined();
            expect(['completed', 'failed']).toContain(status!.status);
          }

          cleanupTempDir(localTempDir);
        },
      ),
      { numRuns: 10 },
    );
  });

  it('task IDs are always unique across any number of submissions', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10 }),
        (numTasks) => {
          const localTempDir = makeTempDir();
          const localConfig = makeConfig(localTempDir, { maxConcurrent: 10 });

          const query: QueryFunction = vi.fn().mockImplementation(() => new Promise(() => {}));
          const tm = new TaskManager(localConfig, query);

          const ids = new Set<string>();
          for (let i = 0; i < numTasks; i++) {
            const result = tm.submit(validPayload);
            if ('taskId' in result) {
              ids.add(result.taskId);
            }
          }

          // All IDs should be unique
          const resultCount = Array.from({ length: numTasks }, (_, i) => i)
            .map(() => tm) // just to count
            .length;
          // The number of unique IDs should equal the number of successful submissions
          const successCount = ids.size;
          // Re-count: submit numTasks, some may be at_capacity if numTasks > maxConcurrent
          // But since maxConcurrent is 10 and numTasks <= 10, all should succeed
          expect(ids.size).toBe(numTasks);

          cleanupTempDir(localTempDir);
        },
      ),
      { numRuns: 30 },
    );
  });
});
