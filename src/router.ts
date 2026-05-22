// Forge — Express Router
// Requirements: 1.1, 1.2, 1.3, 1.6, 2.9, 3.1, 3.6, 4.3, 4.4, 4.5, 6.1, 6.3, 6.5, 9.5, 9.6

import { Router, json } from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { TaskManager } from './task-manager.js';
import type { HealthMonitor, HealthCheckResult } from './health.js';
import type { ForgeConfig, ExecutionEvent, SSESubscriber } from './types.js';
import { validatePayload } from './validation.js';
import { deriveSummary } from './summary.js';

/**
 * Creates the Express router with all Forge API endpoints.
 *
 * Endpoints:
 * - POST /tasks — Submit a task
 * - GET /tasks/:id/status — Get task status
 * - GET /tasks/:id/output — Get buffered output
 * - GET /tasks/:id/summary — AI-optimized task summary (completed/failed only)
 * - GET /tasks/:id/stream — SSE stream with reconnection replay
 * - GET /health — Health check (no auth)
 */
export function createRouter(
  taskManager: TaskManager,
  healthMonitor: HealthMonitor,
  config: ForgeConfig
): Router {
  const router = Router();

  // ─── POST /tasks — Submit a task ────────────────────────────────────────────

  router.post(
    '/tasks',
    json({ limit: config.maxPayloadBytes }),
    (err: unknown, req: Request, res: Response, next: NextFunction) => {
      // Handle body-parser errors (413 payload too large, 400 malformed JSON)
      if (err && typeof err === 'object' && 'status' in err) {
        const httpErr = err as { status: number; message?: string; type?: string };
        if (httpErr.status === 413) {
          res.status(413).json({ error: 'Payload too large' });
          return;
        }
        res.status(httpErr.status).json({ error: httpErr.message ?? 'Bad request' });
        return;
      }
      next();
    },
    (req: Request, res: Response) => {
      const result = validatePayload(req.body);

      if (!result.valid) {
        res.status(400).json({ error: 'Validation failed', details: result.errors });
        return;
      }

      const submitResult = taskManager.submit(result.payload);

      if ('error' in submitResult) {
        res.status(429).json({ error: 'Service at capacity' });
        return;
      }

      const { taskId } = submitResult;
      res.status(201).json({
        taskId,
        status: 'accepted',
        streamUrl: `/tasks/${taskId}/stream`,
      });
    }
  );

  // ─── GET /tasks/:id/status — Get task status ───────────────────────────────

  router.get('/tasks/:id/status', (req: Request, res: Response) => {
    const id = req.params.id as string;
    const status = taskManager.getStatus(id);

    if (status === undefined) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    res.status(200).json(status);
  });

  // ─── GET /tasks/:id/output — Get buffered output ───────────────────────────

  router.get('/tasks/:id/output', (req: Request, res: Response) => {
    const id = req.params.id as string;
    const output = taskManager.getOutput(id);

    if (output === undefined) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    res.status(200).json(output);
  });

  // ─── GET /tasks/:id/summary — Get AI-optimized task summary ────────────────

  router.get('/tasks/:id/summary', (req: Request, res: Response) => {
    const id = req.params.id as string;
    const record = taskManager.getRecord(id);

    if (!record) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    const status = record.stateMachine.getStatus();

    if (status === 'accepted' || status === 'running') {
      res.status(409).json({ error: 'Task is not yet complete' });
      return;
    }

    const summary = deriveSummary({
      id: record.id,
      status: status as 'completed' | 'failed',
      outputBuffer: record.outputBuffer,
      error: record.error,
      result: record.result,
    });

    res.status(200).json(summary);
  });

  // ─── GET /tasks/:id/stream — SSE stream with reconnection replay ───────────

  router.get('/tasks/:id/stream', (req: Request, res: Response) => {
    const taskId = req.params.id as string;

    // Get stream subscription from task manager
    const subscription = taskManager.getStreamSubscription(taskId);
    if (subscription === undefined) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    // Set SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // Determine replay start point from Last-Event-ID header
    const lastEventId = req.headers['last-event-id'];
    let replayFromSequence = 0;
    if (lastEventId) {
      const parsed = parseInt(lastEventId as string, 10);
      if (!isNaN(parsed)) {
        // Replay events AFTER the last received event
        replayFromSequence = parsed + 1;
      }
    }

    // Replay buffered events
    const output = taskManager.getOutput(taskId);
    if (output) {
      const eventsToReplay = output.events.filter(
        (event) => event.sequence >= replayFromSequence
      );
      for (const event of eventsToReplay) {
        res.write(`id: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`);
      }
    }

    // Subscribe to new live events
    const subscriber: SSESubscriber = (event: ExecutionEvent) => {
      res.write(`id: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`);

      // Close connection after terminal events
      if (event.type === 'result' || event.type === 'error') {
        res.end();
      }
    };

    subscription.subscribe(subscriber);

    // Handle client disconnect
    req.on('close', () => {
      subscription.unsubscribe(subscriber);
    });
  });

  // ─── GET /health — Health check ────────────────────────────────────────────

  router.get('/health', (_req: Request, res: Response) => {
    const result: HealthCheckResult = healthMonitor.check();

    if ('unavailable' in result) {
      res.status(503).json({ error: result.reason });
      return;
    }

    res.status(200).json(result);
  });

  return router;
}
