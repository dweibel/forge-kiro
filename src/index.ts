// Forge — Application entry point
// Requirements: 8.2, 8.6

import express from 'express';
import { loadConfig } from './config.js';
import { TaskManager } from './task-manager.js';
import { HealthMonitor } from './health.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createRouter } from './router.js';
import type { QueryFunction } from './worker.js';

// ─── Placeholder query function (replaced when Claude Agent SDK is integrated) ─

const placeholderQuery: QueryFunction = () => {
  throw new Error('SDK not configured');
};

// ─── Bootstrap ───────────────────────────────────────────────────────────────

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error('Failed to load configuration:', err);
  process.exit(1);
}

const taskManager = new TaskManager(config, placeholderQuery);
const healthMonitor = new HealthMonitor(taskManager, '0.1.0');

const app = express();
app.use(createAuthMiddleware(config.apiKey));
app.use(createRouter(taskManager, healthMonitor, config));

const server = app.listen(config.port, () => {
  console.log(`Forge listening on port ${config.port}`);
});

// ─── Graceful Shutdown ───────────────────────────────────────────────────────

async function shutdown(): Promise<void> {
  console.log('Shutting down...');

  // Signal health monitor that we're shutting down (taskManager.isShuttingDown() → 503)
  await taskManager.shutdown();

  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
