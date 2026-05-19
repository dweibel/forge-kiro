// Integration tests for Express router + auth middleware
// Tests the full HTTP layer using supertest with mock TaskManager and HealthMonitor

import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createRouter } from '../../router.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import type { TaskManager } from '../../task-manager.js';
import type { HealthMonitor, HealthCheckResult } from '../../health.js';
import type {
  ForgeConfig,
  TaskPayload,
  TaskStatusResponse,
  TaskOutputResponse,
  HealthResponse,
} from '../../types.js';

// ─── Test Constants ──────────────────────────────────────────────────────────

const TEST_API_KEY = 'test-forge-key-12345';

const VALID_PAYLOAD = {
  description: 'Refactor the auth module',
  context: 'The auth module currently uses callbacks',
  toolConstraints: ['read_file', 'write_file'],
  contextBoundaries: ['src/auth/'],
};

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
    getStreamSubscription: () => undefined,
    getRunningCount: () => 0,
    getAvailableSlots: () => 3,
    isShuttingDown: () => false,
    getCapacity: () => 3,
    shutdown: async () => {},
    ...overrides,
  } as unknown as TaskManager;
}

function createMockHealthMonitor(
  result?: HealthCheckResult
): HealthMonitor {
  const defaultResult: HealthResponse = {
    status: 'healthy',
    version: '0.1.0',
    runningTasks: 0,
    availableSlots: 3,
    uptime: 120,
  };

  return {
    check: () => result ?? defaultResult,
  } as unknown as HealthMonitor;
}

// ─── App Factory ─────────────────────────────────────────────────────────────

function createTestApp(
  taskManager?: TaskManager,
  healthMonitor?: HealthMonitor,
  config?: ForgeConfig
) {
  const app = express();
  const cfg = config ?? MINIMAL_CONFIG;
  const tm = taskManager ?? createMockTaskManager();
  const hm = healthMonitor ?? createMockHealthMonitor();

  app.use(createAuthMiddleware(cfg.apiKey));
  app.use(createRouter(tm, hm, cfg));

  return app;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('Router Integration', () => {
  // ─── Auth Middleware ─────────────────────────────────────────────────────────

  describe('Auth Middleware', () => {
    it('GET /health without auth → 200 (auth skipped)', async () => {
      const app = createTestApp();
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
    });

    it('POST /tasks without auth → 401', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/tasks')
        .send(VALID_PAYLOAD);
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Unauthorized');
    });

    it('POST /tasks with invalid key → 401', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/tasks')
        .set('Authorization', 'Bearer wrong-key')
        .send(VALID_PAYLOAD);
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Unauthorized');
    });

    it('POST /tasks with valid key → passes through to handler', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/tasks')
        .set('Authorization', `Bearer ${TEST_API_KEY}`)
        .send(VALID_PAYLOAD);
      // Should reach the handler (201 with valid payload)
      expect(res.status).toBe(201);
    });
  });

  // ─── POST /tasks ────────────────────────────────────────────────────────────

  describe('POST /tasks', () => {
    it('valid payload → 201 with taskId, status, streamUrl', async () => {
      const tm = createMockTaskManager({
        submit: () => ({ taskId: 'abc-123' }),
      } as Partial<TaskManager>);
      const app = createTestApp(tm);

      const res = await request(app)
        .post('/tasks')
        .set('Authorization', `Bearer ${TEST_API_KEY}`)
        .send(VALID_PAYLOAD);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        taskId: 'abc-123',
        status: 'accepted',
        streamUrl: '/tasks/abc-123/stream',
      });
    });

    it('invalid payload (missing description) → 400 with error details', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/tasks')
        .set('Authorization', `Bearer ${TEST_API_KEY}`)
        .send({
          context: 'some context',
          toolConstraints: ['read_file'],
          contextBoundaries: [],
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details).toBeInstanceOf(Array);
      expect(res.body.details.length).toBeGreaterThan(0);
      expect(res.body.details[0].field).toBe('description');
    });

    it('oversized payload (>1MB) → 413', async () => {
      const app = createTestApp();
      // Create a payload larger than 1MB
      const oversized = 'x'.repeat(1_048_577 + 100);

      const res = await request(app)
        .post('/tasks')
        .set('Authorization', `Bearer ${TEST_API_KEY}`)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ description: oversized }));

      expect(res.status).toBe(413);
      expect(res.body.error).toBe('Payload too large');
    });

    it('at capacity (mock returns error) → 429', async () => {
      const tm = createMockTaskManager({
        submit: () => ({ error: 'at_capacity' as const }),
      } as Partial<TaskManager>);
      const app = createTestApp(tm);

      const res = await request(app)
        .post('/tasks')
        .set('Authorization', `Bearer ${TEST_API_KEY}`)
        .send(VALID_PAYLOAD);

      expect(res.status).toBe(429);
      expect(res.body.error).toBe('Service at capacity');
    });
  });

  // ─── GET /tasks/:id/status ──────────────────────────────────────────────────

  describe('GET /tasks/:id/status', () => {
    it('existing task → 200 with status response', async () => {
      const statusResponse: TaskStatusResponse = {
        taskId: 'task-1',
        status: 'running',
        createdAt: '2025-01-01T00:00:00.000Z',
        startedAt: '2025-01-01T00:00:01.000Z',
      };

      const tm = createMockTaskManager({
        getStatus: (id: string) => (id === 'task-1' ? statusResponse : undefined),
      } as Partial<TaskManager>);
      const app = createTestApp(tm);

      const res = await request(app)
        .get('/tasks/task-1/status')
        .set('Authorization', `Bearer ${TEST_API_KEY}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual(statusResponse);
    });

    it('non-existent task → 404', async () => {
      const tm = createMockTaskManager({
        getStatus: () => undefined,
      } as Partial<TaskManager>);
      const app = createTestApp(tm);

      const res = await request(app)
        .get('/tasks/nonexistent/status')
        .set('Authorization', `Bearer ${TEST_API_KEY}`);

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Task not found');
    });
  });

  // ─── GET /tasks/:id/output ──────────────────────────────────────────────────

  describe('GET /tasks/:id/output', () => {
    it('existing task → 200 with output response', async () => {
      const outputResponse: TaskOutputResponse = {
        taskId: 'task-1',
        events: [
          {
            type: 'progress',
            sequence: 0,
            timestamp: '2025-01-01T00:00:01.000Z',
            data: { phase: 'initializing' },
          },
        ],
        totalEvents: 1,
        bufferOverflow: false,
      };

      const tm = createMockTaskManager({
        getOutput: (id: string) => (id === 'task-1' ? outputResponse : undefined),
      } as Partial<TaskManager>);
      const app = createTestApp(tm);

      const res = await request(app)
        .get('/tasks/task-1/output')
        .set('Authorization', `Bearer ${TEST_API_KEY}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual(outputResponse);
    });

    it('non-existent task → 404', async () => {
      const tm = createMockTaskManager({
        getOutput: () => undefined,
      } as Partial<TaskManager>);
      const app = createTestApp(tm);

      const res = await request(app)
        .get('/tasks/nonexistent/output')
        .set('Authorization', `Bearer ${TEST_API_KEY}`);

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Task not found');
    });
  });

  // ─── GET /health ────────────────────────────────────────────────────────────

  describe('GET /health', () => {
    it('healthy → 200 with HealthResponse shape', async () => {
      const healthResponse: HealthResponse = {
        status: 'healthy',
        version: '0.1.0',
        runningTasks: 1,
        availableSlots: 2,
        uptime: 300,
      };

      const hm = createMockHealthMonitor(healthResponse);
      const app = createTestApp(undefined, hm);

      const res = await request(app).get('/health');

      expect(res.status).toBe(200);
      expect(res.body).toEqual(healthResponse);
      expect(res.body.status).toBe('healthy');
      expect(res.body).toHaveProperty('version');
      expect(res.body).toHaveProperty('runningTasks');
      expect(res.body).toHaveProperty('availableSlots');
      expect(res.body).toHaveProperty('uptime');
    });

    it('unavailable (shutting down) → 503', async () => {
      const hm = createMockHealthMonitor({
        unavailable: true,
        reason: 'Service is shutting down',
      });
      const app = createTestApp(undefined, hm);

      const res = await request(app).get('/health');

      expect(res.status).toBe(503);
      expect(res.body.error).toBe('Service is shutting down');
    });
  });
});
