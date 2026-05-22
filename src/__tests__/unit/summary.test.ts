// Unit tests for GET /tasks/:id/summary endpoint
// Validates: Requirements 1.2, 1.3, 1.6, 1.7, 2.4, 2.5, 6.1, 6.3

import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createRouter } from '../../router.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import type { TaskManager } from '../../task-manager.js';
import type { HealthMonitor } from '../../health.js';
import type { ForgeConfig, ExecutionEvent } from '../../types.js';
import { OutputBuffer } from '../../output-buffer.js';

// ─── Test Constants ──────────────────────────────────────────────────────────

const TEST_API_KEY = 'test-forge-key-summary';

const MINIMAL_CONFIG: ForgeConfig = {
  port: 3100,
  apiKey: TEST_API_KEY,
  openrouterApiKey: 'sk-or-test',
  openrouterModel: 'anthropic/claude-sonnet-4',
  openrouterBaseUrl: 'https://openrouter.ai/api/v1',
  openrouterMaxTokens: 16384,
  maxConcurrent: 3,
  outputRetentionMs: 3_600_000,
  maxEventsPerTask: 10_000,
  maxPayloadBytes: 1_048_576,
  logFilePath: '/tmp/forge-test.log',
  maxLogFileBytes: 10_485_760,
  sessionTimeoutMs: 3_600_000,
};

// ─── Mock Factories ──────────────────────────────────────────────────────────

function createMockTaskManager(overrides: Partial<TaskManager> = {}): TaskManager {
  return {
    submit: () => ({ taskId: 'test-id' }),
    getStatus: () => undefined,
    getOutput: () => undefined,
    getRecord: () => undefined,
    getStreamSubscription: () => undefined,
    getRunningCount: () => 0,
    getAvailableSlots: () => 3,
    isShuttingDown: () => false,
    getCapacity: () => 3,
    shutdown: async () => {},
    ...overrides,
  } as unknown as TaskManager;
}

function createMockHealthMonitor(): HealthMonitor {
  return {
    check: () => ({
      status: 'healthy',
      version: '0.1.0',
      runningTasks: 0,
      availableSlots: 3,
      uptime: 120,
    }),
  } as unknown as HealthMonitor;
}

/**
 * Creates a mock InternalTaskRecord with the given status and optional events/error/result.
 */
function createMockRecord(opts: {
  id?: string;
  status: 'accepted' | 'running' | 'completed' | 'failed';
  events?: ExecutionEvent[];
  error?: { category: string; message: string };
  result?: { summary: string; totalToolCalls: number; durationMs: number };
}) {
  const outputBuffer = new OutputBuffer();
  if (opts.events) {
    for (const event of opts.events) {
      outputBuffer.append(event);
    }
  }

  return {
    id: opts.id ?? 'task-123',
    stateMachine: { getStatus: () => opts.status },
    payload: { description: 'test', context: 'ctx', toolConstraints: [], contextBoundaries: [] },
    createdAt: new Date(),
    outputBuffer,
    abortController: new AbortController(),
    error: opts.error,
    result: opts.result,
    subscribers: new Set(),
  };
}

function createTestApp(taskManager?: TaskManager) {
  const app = express();
  const tm = taskManager ?? createMockTaskManager();
  const hm = createMockHealthMonitor();

  app.use(createAuthMiddleware(MINIMAL_CONFIG.apiKey));
  app.use(createRouter(tm, hm, MINIMAL_CONFIG));

  return app;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('GET /tasks/:id/summary', () => {
  it('returns 404 when task does not exist', async () => {
    const tm = createMockTaskManager({
      getRecord: () => undefined,
    } as Partial<TaskManager>);
    const app = createTestApp(tm);

    const res = await request(app)
      .get('/tasks/nonexistent-id/summary')
      .set('Authorization', `Bearer ${TEST_API_KEY}`);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Task not found');
  });

  it('returns 409 when task is still running', async () => {
    const record = createMockRecord({ status: 'running' });
    const tm = createMockTaskManager({
      getRecord: () => record,
    } as Partial<TaskManager>);
    const app = createTestApp(tm);

    const res = await request(app)
      .get('/tasks/task-123/summary')
      .set('Authorization', `Bearer ${TEST_API_KEY}`);

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Task is not yet complete');
  });

  it('returns 409 when task is accepted (not yet running)', async () => {
    const record = createMockRecord({ status: 'accepted' });
    const tm = createMockTaskManager({
      getRecord: () => record,
    } as Partial<TaskManager>);
    const app = createTestApp(tm);

    const res = await request(app)
      .get('/tasks/task-123/summary')
      .set('Authorization', `Bearer ${TEST_API_KEY}`);

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Task is not yet complete');
  });

  it('returns 200 with valid summary for a completed task', async () => {
    const events: ExecutionEvent[] = [
      {
        type: 'tool_call',
        sequence: 0,
        timestamp: '2025-01-01T00:00:01.000Z',
        data: { toolName: 'read_file', input: { path: '/src/main.ts' }, durationMs: 50 },
      },
      {
        type: 'tool_call',
        sequence: 1,
        timestamp: '2025-01-01T00:00:02.000Z',
        data: { toolName: 'write_file', input: { path: '/src/utils.ts' }, durationMs: 80 },
      },
      {
        type: 'tool_call',
        sequence: 2,
        timestamp: '2025-01-01T00:00:03.000Z',
        data: { toolName: 'read_file', input: { path: '/src/config.ts' }, durationMs: 30 },
      },
    ];

    const record = createMockRecord({
      id: 'task-completed-1',
      status: 'completed',
      events,
      result: { summary: 'Refactored auth module', totalToolCalls: 3, durationMs: 4500 },
    });

    const tm = createMockTaskManager({
      getRecord: () => record,
    } as Partial<TaskManager>);
    const app = createTestApp(tm);

    const res = await request(app)
      .get('/tasks/task-completed-1/summary')
      .set('Authorization', `Bearer ${TEST_API_KEY}`);

    expect(res.status).toBe(200);
    expect(res.body.taskId).toBe('task-completed-1');
    expect(res.body.status).toBe('completed');
    expect(res.body.summary).toBe('Refactored auth module');
    expect(res.body.durationMs).toBe(4500);
    expect(res.body.toolsUsed).toEqual(expect.arrayContaining(['read_file', 'write_file']));
    expect(res.body.toolsUsed).toHaveLength(2); // deduplicated
    expect(res.body.filesModified).toEqual(['/src/utils.ts']);
    expect(res.body.errorDigest).toBeNull();
  });

  it('returns 200 with errorDigest populated for a failed task', async () => {
    const events: ExecutionEvent[] = [
      {
        type: 'tool_call',
        sequence: 0,
        timestamp: '2025-01-01T00:00:01.000Z',
        data: { toolName: 'read_file', input: { path: '/src/main.ts' }, durationMs: 50 },
      },
    ];

    const record = createMockRecord({
      id: 'task-failed-1',
      status: 'failed',
      events,
      error: { category: 'sdk_error', message: 'API rate limit exceeded' },
      result: { summary: '', totalToolCalls: 1, durationMs: 2000 },
    });

    const tm = createMockTaskManager({
      getRecord: () => record,
    } as Partial<TaskManager>);
    const app = createTestApp(tm);

    const res = await request(app)
      .get('/tasks/task-failed-1/summary')
      .set('Authorization', `Bearer ${TEST_API_KEY}`);

    expect(res.status).toBe(200);
    expect(res.body.taskId).toBe('task-failed-1');
    expect(res.body.status).toBe('failed');
    expect(res.body.errorDigest).toBe('sdk_error: API rate limit exceeded');
    expect(res.body.toolsUsed).toEqual(['read_file']);
    expect(res.body.filesModified).toEqual([]);
    expect(res.body.durationMs).toBe(2000);
  });

  it('returns empty arrays for toolsUsed and filesModified when no tool calls recorded', async () => {
    const events: ExecutionEvent[] = [
      {
        type: 'progress',
        sequence: 0,
        timestamp: '2025-01-01T00:00:01.000Z',
        data: { phase: 'initializing' },
      },
      {
        type: 'result',
        sequence: 1,
        timestamp: '2025-01-01T00:00:02.000Z',
        data: { status: 'completed', summary: 'No tools needed', totalToolCalls: 0 },
      },
    ];

    const record = createMockRecord({
      id: 'task-no-tools',
      status: 'completed',
      events,
      result: { summary: 'No tools needed', totalToolCalls: 0, durationMs: 1000 },
    });

    const tm = createMockTaskManager({
      getRecord: () => record,
    } as Partial<TaskManager>);
    const app = createTestApp(tm);

    const res = await request(app)
      .get('/tasks/task-no-tools/summary')
      .set('Authorization', `Bearer ${TEST_API_KEY}`);

    expect(res.status).toBe(200);
    expect(res.body.taskId).toBe('task-no-tools');
    expect(res.body.status).toBe('completed');
    expect(res.body.toolsUsed).toEqual([]);
    expect(res.body.filesModified).toEqual([]);
    expect(res.body.errorDigest).toBeNull();
    expect(res.body.durationMs).toBe(1000);
  });

  it('returns 401 when no auth header is provided', async () => {
    const app = createTestApp();

    const res = await request(app)
      .get('/tasks/task-123/summary');

    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Unauthorized');
  });
});
