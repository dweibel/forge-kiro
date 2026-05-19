// Feature: forge-execution-bridge — Unit tests for ExecutionLogger
// Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, readFileSync, unlinkSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExecutionLogger } from '../../execution-logger.js';
import type { ToolCallLogEntry } from '../../types.js';

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'forge-logger-test-'));
}

function makeEntry(overrides: Partial<ToolCallLogEntry> = {}): ToolCallLogEntry {
  return {
    taskId: 'task-001',
    timestamp: '2025-01-15T10:30:00.000Z',
    toolName: 'Bash',
    durationMs: 150,
    outcome: 'success',
    ...overrides,
  };
}

describe('ExecutionLogger', () => {
  let tempDir: string;
  let logFilePath: string;

  beforeEach(() => {
    tempDir = makeTempDir();
    logFilePath = join(tempDir, 'execution.log');
  });

  afterEach(() => {
    // Clean up temp files
    try {
      const files = readdirSync(tempDir);
      for (const file of files) {
        unlinkSync(join(tempDir, file));
      }
    } catch {
      // ignore cleanup errors
    }
  });

  describe('constructor', () => {
    it('creates the log file if it does not exist', () => {
      new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      expect(existsSync(logFilePath)).toBe(true);
    });

    it('does not overwrite existing log file', () => {
      writeFileSync(logFilePath, '{"existing":"data"}\n');
      new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      const content = readFileSync(logFilePath, 'utf-8');
      expect(content).toBe('{"existing":"data"}\n');
    });
  });

  describe('logToolCall', () => {
    it('appends a JSON line to the log file', () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      const entry = makeEntry();
      logger.logToolCall(entry);

      const content = readFileSync(logFilePath, 'utf-8');
      const lines = content.trim().split('\n');
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0])).toEqual(entry);
    });

    it('appends multiple entries as separate lines', () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      const entry1 = makeEntry({ toolName: 'Bash' });
      const entry2 = makeEntry({ toolName: 'Write' });
      const entry3 = makeEntry({ toolName: 'Read' });

      logger.logToolCall(entry1);
      logger.logToolCall(entry2);
      logger.logToolCall(entry3);

      const content = readFileSync(logFilePath, 'utf-8');
      const lines = content.trim().split('\n');
      expect(lines).toHaveLength(3);
      expect(JSON.parse(lines[0])).toEqual(entry1);
      expect(JSON.parse(lines[1])).toEqual(entry2);
      expect(JSON.parse(lines[2])).toEqual(entry3);
    });

    it('serializes entries with all fields including errorCategory', () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      const entry = makeEntry({
        outcome: 'failure',
        errorCategory: 'timeout',
      });
      logger.logToolCall(entry);

      const content = readFileSync(logFilePath, 'utf-8');
      const parsed = JSON.parse(content.trim());
      expect(parsed.taskId).toBe('task-001');
      expect(parsed.timestamp).toBe('2025-01-15T10:30:00.000Z');
      expect(parsed.toolName).toBe('Bash');
      expect(parsed.durationMs).toBe(150);
      expect(parsed.outcome).toBe('failure');
      expect(parsed.errorCategory).toBe('timeout');
    });
  });

  describe('getStats', () => {
    it('returns empty stats initially', () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      const stats = logger.getStats();
      expect(stats.toolCounts).toEqual({});
      expect(stats.errorFrequencies).toEqual({});
      expect(stats.totalCalls).toBe(0);
    });

    it('tracks success counts per tool', () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      logger.logToolCall(makeEntry({ toolName: 'Bash', outcome: 'success' }));
      logger.logToolCall(makeEntry({ toolName: 'Bash', outcome: 'success' }));
      logger.logToolCall(makeEntry({ toolName: 'Write', outcome: 'success' }));

      const stats = logger.getStats();
      expect(stats.toolCounts['Bash']).toEqual({ success: 2, failure: 0 });
      expect(stats.toolCounts['Write']).toEqual({ success: 1, failure: 0 });
      expect(stats.totalCalls).toBe(3);
    });

    it('tracks failure counts per tool', () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      logger.logToolCall(makeEntry({ toolName: 'Bash', outcome: 'failure', errorCategory: 'timeout' }));
      logger.logToolCall(makeEntry({ toolName: 'Bash', outcome: 'failure', errorCategory: 'api_error' }));

      const stats = logger.getStats();
      expect(stats.toolCounts['Bash']).toEqual({ success: 0, failure: 2 });
      expect(stats.totalCalls).toBe(2);
    });

    it('tracks error frequencies per category', () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      logger.logToolCall(makeEntry({ outcome: 'failure', errorCategory: 'timeout' }));
      logger.logToolCall(makeEntry({ outcome: 'failure', errorCategory: 'timeout' }));
      logger.logToolCall(makeEntry({ outcome: 'failure', errorCategory: 'api_error' }));
      logger.logToolCall(makeEntry({ outcome: 'success' }));

      const stats = logger.getStats();
      expect(stats.errorFrequencies['timeout']).toBe(2);
      expect(stats.errorFrequencies['api_error']).toBe(1);
      expect(stats.errorFrequencies['permission_denied']).toBeUndefined();
    });

    it('returns a defensive copy (mutations do not affect internal state)', () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      logger.logToolCall(makeEntry({ toolName: 'Bash', outcome: 'success' }));

      const stats = logger.getStats();
      stats.toolCounts['Bash'].success = 999;
      stats.errorFrequencies['fake'] = 100;
      stats.totalCalls = 999;

      const freshStats = logger.getStats();
      expect(freshStats.toolCounts['Bash'].success).toBe(1);
      expect(freshStats.errorFrequencies['fake']).toBeUndefined();
      expect(freshStats.totalCalls).toBe(1);
    });
  });

  describe('rotate', () => {
    it('does nothing when file is under the size limit', async () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      logger.logToolCall(makeEntry());

      await logger.rotate();

      // Original file should still exist with content
      expect(existsSync(logFilePath)).toBe(true);
      const content = readFileSync(logFilePath, 'utf-8');
      expect(content.trim().length).toBeGreaterThan(0);
    });

    it('rotates when file exceeds the size limit', async () => {
      // Use a very small limit for testing
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 50 });
      // Write enough data to exceed 50 bytes
      logger.logToolCall(makeEntry());
      logger.logToolCall(makeEntry());

      await logger.rotate();

      // Original file should be empty (new file)
      expect(existsSync(logFilePath)).toBe(true);
      const content = readFileSync(logFilePath, 'utf-8');
      expect(content).toBe('');

      // Rotated file should exist with timestamp suffix
      const files = readdirSync(tempDir);
      const rotatedFiles = files.filter((f) => f !== 'execution.log');
      expect(rotatedFiles).toHaveLength(1);
      expect(rotatedFiles[0]).toMatch(/^execution\.log\.\d{4}-\d{2}-\d{2}T/);
    });

    it('does nothing when file does not exist', async () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 100 * 1024 * 1024 });
      // Remove the file that was created by constructor
      unlinkSync(logFilePath);

      // Should not throw
      await logger.rotate();
    });

    it('preserves in-memory stats after rotation', async () => {
      const logger = new ExecutionLogger({ logFilePath, maxLogFileBytes: 50 });
      logger.logToolCall(makeEntry({ toolName: 'Bash', outcome: 'success' }));
      logger.logToolCall(makeEntry({ toolName: 'Write', outcome: 'failure', errorCategory: 'timeout' }));

      await logger.rotate();

      // Stats should still be intact
      const stats = logger.getStats();
      expect(stats.totalCalls).toBe(2);
      expect(stats.toolCounts['Bash']).toEqual({ success: 1, failure: 0 });
      expect(stats.toolCounts['Write']).toEqual({ success: 0, failure: 1 });
      expect(stats.errorFrequencies['timeout']).toBe(1);
    });
  });
});
