// Forge — Health Monitor
// Requirements: 6.1, 6.2, 6.3, 6.4, 6.5

import type { HealthResponse } from './types.js';
import type { TaskManager } from './task-manager.js';

/**
 * Result of a health check.
 * Either a successful HealthResponse or an unavailable indicator with reason.
 */
export type HealthCheckResult =
  | HealthResponse
  | { unavailable: true; reason: string };

/**
 * Monitors service health and reports status for the GET /health endpoint.
 *
 * Returns 200 with HealthResponse when the service is operational.
 * Returns 503 (via `unavailable: true`) when:
 * - The service is shutting down
 * - Required environment variables are missing
 */
export class HealthMonitor {
  private readonly taskManager: TaskManager;
  private readonly version: string;
  private readonly startTime: number;

  constructor(taskManager: TaskManager, version: string) {
    this.taskManager = taskManager;
    this.version = version;
    this.startTime = Date.now();
  }

  /**
   * Perform a health check.
   *
   * Returns a HealthResponse when the service is healthy,
   * or { unavailable: true, reason } when the service cannot accept tasks.
   */
  check(): HealthCheckResult {
    // 503 if shutting down
    if (this.taskManager.isShuttingDown()) {
      return { unavailable: true, reason: 'Service is shutting down' };
    }

    // 503 if required env vars are missing
    if (!process.env.FORGE_API_KEY || !process.env.OPENROUTER_API_KEY) {
      return { unavailable: true, reason: 'Required environment variables missing' };
    }

    const uptimeSeconds = Math.floor((Date.now() - this.startTime) / 1000);

    return {
      status: 'healthy',
      version: this.version,
      runningTasks: this.taskManager.getRunningCount(),
      availableSlots: this.taskManager.getAvailableSlots(),
      uptime: uptimeSeconds,
    };
  }
}
