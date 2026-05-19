// Feature: forge-execution-bridge — Unit tests for message-transformer
// Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6

import { describe, it, expect, beforeEach } from 'vitest';
import {
  transformToolUse,
  transformTextContent,
  transformResult,
  transformProgress,
  transformAssistantMessage,
  createResultEvent,
  createErrorEvent,
  createProgressEvent,
} from '../../message-transformer.js';
import { EventSequencer } from '../../event-sequencer.js';
import type { SdkToolUseBlock, SdkResultMessage, SdkAssistantMessage } from '../../message-transformer.js';

describe('message-transformer', () => {
  // ─── transformToolUse ───────────────────────────────────────────────────

  describe('transformToolUse', () => {
    it('preserves tool name from the block', () => {
      const block: SdkToolUseBlock = {
        type: 'tool_use',
        id: 'tool_1',
        name: 'read_file',
        input: { path: '/src/index.ts' },
      };
      const result = transformToolUse(block, 'file contents', 150);
      expect(result.toolName).toBe('read_file');
    });

    it('preserves input from the block', () => {
      const block: SdkToolUseBlock = {
        type: 'tool_use',
        id: 'tool_2',
        name: 'write_file',
        input: { path: '/out.ts', content: 'hello' },
      };
      const result = transformToolUse(block, undefined, 200);
      expect(result.input).toEqual({ path: '/out.ts', content: 'hello' });
    });

    it('preserves result string when provided', () => {
      const block: SdkToolUseBlock = {
        type: 'tool_use',
        id: 'tool_3',
        name: 'bash',
        input: { command: 'ls' },
      };
      const result = transformToolUse(block, 'file1\nfile2', 50);
      expect(result.result).toBe('file1\nfile2');
    });

    it('preserves undefined result when not provided', () => {
      const block: SdkToolUseBlock = {
        type: 'tool_use',
        id: 'tool_4',
        name: 'bash',
        input: { command: 'echo hi' },
      };
      const result = transformToolUse(block, undefined, 10);
      expect(result.result).toBeUndefined();
    });

    it('preserves durationMs', () => {
      const block: SdkToolUseBlock = {
        type: 'tool_use',
        id: 'tool_5',
        name: 'search',
        input: { query: 'foo' },
      };
      const result = transformToolUse(block, 'found', 3200);
      expect(result.durationMs).toBe(3200);
    });
  });

  // ─── transformTextContent ───────────────────────────────────────────────

  describe('transformTextContent', () => {
    it('preserves content string', () => {
      const result = transformTextContent('Hello, world!');
      expect(result.content).toBe('Hello, world!');
    });

    it('preserves empty string content', () => {
      const result = transformTextContent('');
      expect(result.content).toBe('');
    });

    it('preserves multiline content', () => {
      const text = 'line1\nline2\nline3';
      const result = transformTextContent(text);
      expect(result.content).toBe(text);
    });

    it('returns OutputEvent regardless of isStderr flag', () => {
      const result = transformTextContent('error output', true);
      expect(result.content).toBe('error output');
    });
  });

  // ─── transformResult (success) ──────────────────────────────────────────

  describe('transformResult with is_error=false', () => {
    const successMsg: SdkResultMessage = {
      type: 'result',
      subtype: 'success',
      cost_usd: 0.05,
      duration_ms: 5000,
      duration_api_ms: 4500,
      is_error: false,
      num_turns: 3,
      result: 'Task completed: created 2 files',
      total_cost_usd: 0.10,
    };

    it('returns a ResultEvent with status "completed"', () => {
      const result = transformResult(successMsg, 7);
      expect(result).toHaveProperty('status', 'completed');
    });

    it('uses msg.result as summary', () => {
      const result = transformResult(successMsg, 7);
      expect(result).toHaveProperty('summary', 'Task completed: created 2 files');
    });

    it('includes totalToolCalls from parameter', () => {
      const result = transformResult(successMsg, 12);
      expect(result).toHaveProperty('totalToolCalls', 12);
    });

    it('uses default summary when msg.result is undefined', () => {
      const msg: SdkResultMessage = { ...successMsg, result: undefined };
      const result = transformResult(msg, 5);
      expect(result).toHaveProperty('summary', 'Task completed successfully');
    });
  });

  // ─── transformResult (error) ────────────────────────────────────────────

  describe('transformResult with is_error=true', () => {
    it('returns an ErrorEvent with correct category', () => {
      const msg: SdkResultMessage = {
        type: 'result',
        subtype: 'error_timeout',
        cost_usd: 0.02,
        duration_ms: 30000,
        duration_api_ms: 29000,
        is_error: true,
        num_turns: 1,
        result: 'Execution timed out',
        total_cost_usd: 0.02,
      };
      const result = transformResult(msg, 3);
      expect(result).toHaveProperty('category', 'timeout');
      expect(result).toHaveProperty('message', 'Execution timed out');
    });

    it('uses default message when msg.result is undefined', () => {
      const msg: SdkResultMessage = {
        type: 'result',
        subtype: 'error_sdk',
        cost_usd: 0,
        duration_ms: 100,
        duration_api_ms: 50,
        is_error: true,
        num_turns: 0,
        result: undefined,
        total_cost_usd: 0,
      };
      const result = transformResult(msg, 0);
      expect(result).toHaveProperty('message', 'Task failed: error_sdk');
    });
  });

  // ─── transformResult subtype mapping ────────────────────────────────────

  describe('transformResult subtype mapping', () => {
    const makeErrorMsg = (subtype: string): SdkResultMessage => ({
      type: 'result',
      subtype,
      cost_usd: 0,
      duration_ms: 0,
      duration_api_ms: 0,
      is_error: true,
      num_turns: 0,
      result: 'error',
      total_cost_usd: 0,
    });

    it('maps error_max_turns → tool_failure', () => {
      const result = transformResult(makeErrorMsg('error_max_turns'), 0);
      expect(result).toHaveProperty('category', 'tool_failure');
    });

    it('maps error_timeout → timeout', () => {
      const result = transformResult(makeErrorMsg('error_timeout'), 0);
      expect(result).toHaveProperty('category', 'timeout');
    });

    it('maps error_context_limit → context_limit', () => {
      const result = transformResult(makeErrorMsg('error_context_limit'), 0);
      expect(result).toHaveProperty('category', 'context_limit');
    });

    it('maps error_sdk → sdk_error', () => {
      const result = transformResult(makeErrorMsg('error_sdk'), 0);
      expect(result).toHaveProperty('category', 'sdk_error');
    });

    it('maps unknown subtype → unknown', () => {
      const result = transformResult(makeErrorMsg('something_unexpected'), 0);
      expect(result).toHaveProperty('category', 'unknown');
    });
  });

  // ─── transformProgress ──────────────────────────────────────────────────

  describe('transformProgress', () => {
    it('returns correct phase for "initializing"', () => {
      const result = transformProgress('initializing');
      expect(result.phase).toBe('initializing');
    });

    it('returns correct phase for "executing"', () => {
      const result = transformProgress('executing');
      expect(result.phase).toBe('executing');
    });

    it('returns correct phase for "finalizing"', () => {
      const result = transformProgress('finalizing');
      expect(result.phase).toBe('finalizing');
    });
  });

  // ─── transformAssistantMessage ──────────────────────────────────────────

  describe('transformAssistantMessage', () => {
    let sequencer: EventSequencer;

    beforeEach(() => {
      sequencer = new EventSequencer();
    });

    it('converts tool_use blocks to tool_call events', () => {
      const message: SdkAssistantMessage = {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 't1', name: 'read_file', input: { path: '/a.ts' } },
        ],
      };
      const events = transformAssistantMessage(message, sequencer);
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('tool_call');
      expect(events[0].data).toHaveProperty('toolName', 'read_file');
    });

    it('converts text blocks to stdout events', () => {
      const message: SdkAssistantMessage = {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Analyzing the code...' },
        ],
      };
      const events = transformAssistantMessage(message, sequencer);
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('stdout');
      expect(events[0].data).toHaveProperty('content', 'Analyzing the code...');
    });

    it('handles mixed content blocks in order', () => {
      const message: SdkAssistantMessage = {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Starting...' },
          { type: 'tool_use', id: 't1', name: 'bash', input: { command: 'ls' } },
          { type: 'text', text: 'Done.' },
        ],
      };
      const events = transformAssistantMessage(message, sequencer);
      expect(events).toHaveLength(3);
      expect(events[0].type).toBe('stdout');
      expect(events[1].type).toBe('tool_call');
      expect(events[2].type).toBe('stdout');
    });

    it('assigns monotonically increasing sequence numbers', () => {
      const message: SdkAssistantMessage = {
        role: 'assistant',
        content: [
          { type: 'text', text: 'a' },
          { type: 'tool_use', id: 't1', name: 'x', input: {} },
          { type: 'text', text: 'b' },
          { type: 'tool_use', id: 't2', name: 'y', input: {} },
        ],
      };
      const events = transformAssistantMessage(message, sequencer);
      expect(events).toHaveLength(4);
      for (let i = 1; i < events.length; i++) {
        expect(events[i].sequence).toBeGreaterThan(events[i - 1].sequence);
      }
    });

    it('returns empty array for empty content', () => {
      const message: SdkAssistantMessage = {
        role: 'assistant',
        content: [],
      };
      const events = transformAssistantMessage(message, sequencer);
      expect(events).toHaveLength(0);
    });

    it('skips unrecognized block types', () => {
      const message: SdkAssistantMessage = {
        role: 'assistant',
        content: [
          { type: 'tool_result', tool_use_id: 'x', content: 'result' },
          { type: 'text', text: 'hello' },
        ],
      };
      const events = transformAssistantMessage(message, sequencer);
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('stdout');
    });
  });

  // ─── createResultEvent / createErrorEvent / createProgressEvent ─────────

  describe('createResultEvent', () => {
    let sequencer: EventSequencer;

    beforeEach(() => {
      sequencer = new EventSequencer();
    });

    it('produces a result event with correct type', () => {
      const event = createResultEvent('completed', 'All done', 5, sequencer);
      expect(event.type).toBe('result');
    });

    it('includes status, summary, and totalToolCalls in data', () => {
      const event = createResultEvent('completed', 'Finished', 8, sequencer);
      expect(event.data).toEqual({
        status: 'completed',
        summary: 'Finished',
        totalToolCalls: 8,
      });
    });

    it('assigns a sequence number', () => {
      const event = createResultEvent('failed', 'Oops', 0, sequencer);
      expect(event.sequence).toBe(1);
    });

    it('includes an ISO timestamp', () => {
      const event = createResultEvent('completed', 'Done', 1, sequencer);
      expect(event.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  describe('createErrorEvent', () => {
    let sequencer: EventSequencer;

    beforeEach(() => {
      sequencer = new EventSequencer();
    });

    it('produces an error event with correct type', () => {
      const event = createErrorEvent('timeout', 'Timed out', sequencer);
      expect(event.type).toBe('error');
    });

    it('includes category and message in data', () => {
      const event = createErrorEvent('sdk_error', 'Auth failed', sequencer);
      expect(event.data).toEqual({
        category: 'sdk_error',
        message: 'Auth failed',
      });
    });

    it('assigns a sequence number', () => {
      const event = createErrorEvent('unknown', 'Something broke', sequencer);
      expect(event.sequence).toBe(1);
    });
  });

  describe('createProgressEvent', () => {
    let sequencer: EventSequencer;

    beforeEach(() => {
      sequencer = new EventSequencer();
    });

    it('produces a progress event with correct type', () => {
      const event = createProgressEvent('initializing', sequencer);
      expect(event.type).toBe('progress');
    });

    it('includes phase in data', () => {
      const event = createProgressEvent('executing', sequencer);
      expect(event.data).toEqual({ phase: 'executing' });
    });

    it('assigns a sequence number', () => {
      const event = createProgressEvent('finalizing', sequencer);
      expect(event.sequence).toBe(1);
    });

    it('sequence numbers increment across different event creators', () => {
      const e1 = createProgressEvent('initializing', sequencer);
      const e2 = createErrorEvent('timeout', 'err', sequencer);
      const e3 = createResultEvent('completed', 'done', 2, sequencer);
      expect(e1.sequence).toBe(1);
      expect(e2.sequence).toBe(2);
      expect(e3.sequence).toBe(3);
    });
  });
});
