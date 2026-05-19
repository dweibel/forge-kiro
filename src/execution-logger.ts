// Forge — Append-only JSON Lines execution logger
// Records tool call patterns, maintains in-memory stats, rotates at configurable file size

import { appendFileSync, existsSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { ToolCallLogEntry } from './types.js';

/**
 * Cumulative execution statistics maintained in-memory.
 */
export interface ExecutionStats {
  toolCounts: Record<string, { success: number; failure: number }>;
  errorFrequencies: Record<string, number>;
  totalCalls: number;
}

export interface ExecutionLoggerConfig {
  logFilePath: string;
  maxLogFileBytes: number;
}

/**
 * Append-only JSON Lines logger on the container filesystem.
 *
 * - Each line is a serialized ToolCallLogEntry
 * - Maintains cumulative success/failure counts per tool (in-memory)
 * - Maintains error frequency counts per category (in-memory)
 * - Rotates at configured max file size: renames current file with timestamp suffix, starts new empty file
 * - Data persisted across service restarts (append to existing file on startup)
 */
export class ExecutionLogger {
  private readonly logFilePath: string;
  private readonly maxLogFileBytes: number;
  private readonly stats: ExecutionStats;
  private readonly projectStats: Map<string, ExecutionStats> = new Map();

  constructor(config: ExecutionLoggerConfig) {
    this.logFilePath = config.logFilePath;
    this.maxLogFileBytes = config.maxLogFileBytes;
    this.stats = {
      toolCounts: {},
      errorFrequencies: {},
      totalCalls: 0,
    };

    // Ensure the log file exists (append to existing on startup)
    if (!existsSync(this.logFilePath)) {
      writeFileSync(this.logFilePath, '');
    }
  }

  /**
   * Serialize a ToolCallLogEntry as a JSON line, append to file, and update in-memory stats.
   */
  logToolCall(entry: ToolCallLogEntry): void {
    const line = JSON.stringify(entry) + '\n';
    appendFileSync(this.logFilePath, line, 'utf-8');
    this.updateStats(entry);

    // Update per-project stats if projectId is present
    if (entry.projectId) {
      this.updateProjectStats(entry.projectId, entry);
    }
  }

  /**
   * Returns cumulative stats: success/failure per tool, error frequencies per category, total calls.
   */
  getStats(): ExecutionStats {
    // Deep copy toolCounts to prevent external mutation
    const toolCounts: Record<string, { success: number; failure: number }> = {};
    for (const [tool, counts] of Object.entries(this.stats.toolCounts)) {
      toolCounts[tool] = { success: counts.success, failure: counts.failure };
    }

    return {
      toolCounts,
      errorFrequencies: { ...this.stats.errorFrequencies },
      totalCalls: this.stats.totalCalls,
    };
  }

  /**
   * Returns stats filtered to a specific project.
   * Returns undefined if no entries have been logged for the given projectId.
   */
  getStatsByProject(projectId: string): ExecutionStats | undefined {
    const stats = this.projectStats.get(projectId);
    if (!stats) return undefined;
    // Return defensive copy
    const toolCounts: Record<string, { success: number; failure: number }> = {};
    for (const [tool, counts] of Object.entries(stats.toolCounts)) {
      toolCounts[tool] = { success: counts.success, failure: counts.failure };
    }
    return {
      toolCounts,
      errorFrequencies: { ...stats.errorFrequencies },
      totalCalls: stats.totalCalls,
    };
  }

  /**
   * Check file size and rotate if over the configured limit.
   * Renames current file with a timestamp suffix and starts a new empty file.
   */
  async rotate(): Promise<void> {
    if (!existsSync(this.logFilePath)) {
      return;
    }

    const stat = statSync(this.logFilePath);
    if (stat.size >= this.maxLogFileBytes) {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const rotatedPath = `${this.logFilePath}.${timestamp}`;
      renameSync(this.logFilePath, rotatedPath);
      writeFileSync(this.logFilePath, '');
    }
  }

  private updateStats(entry: ToolCallLogEntry): void {
    this.stats.totalCalls++;

    // Update tool counts
    if (!this.stats.toolCounts[entry.toolName]) {
      this.stats.toolCounts[entry.toolName] = { success: 0, failure: 0 };
    }
    if (entry.outcome === 'success') {
      this.stats.toolCounts[entry.toolName].success++;
    } else {
      this.stats.toolCounts[entry.toolName].failure++;
    }

    // Update error frequencies
    if (entry.errorCategory) {
      if (!this.stats.errorFrequencies[entry.errorCategory]) {
        this.stats.errorFrequencies[entry.errorCategory] = 0;
      }
      this.stats.errorFrequencies[entry.errorCategory]++;
    }
  }

  private updateProjectStats(projectId: string, entry: ToolCallLogEntry): void {
    let stats = this.projectStats.get(projectId);
    if (!stats) {
      stats = { toolCounts: {}, errorFrequencies: {}, totalCalls: 0 };
      this.projectStats.set(projectId, stats);
    }

    stats.totalCalls++;

    // Update tool counts
    if (!stats.toolCounts[entry.toolName]) {
      stats.toolCounts[entry.toolName] = { success: 0, failure: 0 };
    }
    if (entry.outcome === 'success') {
      stats.toolCounts[entry.toolName].success++;
    } else {
      stats.toolCounts[entry.toolName].failure++;
    }

    // Update error frequencies
    if (entry.errorCategory) {
      if (!stats.errorFrequencies[entry.errorCategory]) {
        stats.errorFrequencies[entry.errorCategory] = 0;
      }
      stats.errorFrequencies[entry.errorCategory]++;
    }
  }
}
