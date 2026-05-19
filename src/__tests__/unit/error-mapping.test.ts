// Feature: forge-execution-bridge — Unit tests for mapSdkError
// Validates: Requirements 9.1, 9.2

import { describe, it, expect } from 'vitest';
import { mapSdkError } from '../../error-mapping.js';
import type { TaskError } from '../../types.js';

describe('mapSdkError', () => {
  // ─── Authentication errors → sdk_error ───────────────────────────────────

  describe('authentication errors → sdk_error', () => {
    it('maps type "authentication_failed" to sdk_error', () => {
      const result = mapSdkError({ type: 'authentication_failed' });
      expect(result.category).toBe('sdk_error');
    });

    it('maps code "authentication_failed" to sdk_error', () => {
      const result = mapSdkError({ code: 'authentication_failed' });
      expect(result.category).toBe('sdk_error');
    });

    it('maps message containing "authentication" to sdk_error', () => {
      const result = mapSdkError({ message: 'The authentication token is invalid' });
      expect(result.category).toBe('sdk_error');
    });

    it('matches "authentication" case-insensitively', () => {
      const result = mapSdkError({ message: 'AUTHENTICATION failure occurred' });
      expect(result.category).toBe('sdk_error');
    });
  });

  // ─── Rate limit errors → sdk_error ──────────────────────────────────────

  describe('rate limit errors → sdk_error', () => {
    it('maps type "rate_limit" to sdk_error', () => {
      const result = mapSdkError({ type: 'rate_limit' });
      expect(result.category).toBe('sdk_error');
    });

    it('maps code "rate_limit" to sdk_error', () => {
      const result = mapSdkError({ code: 'rate_limit' });
      expect(result.category).toBe('sdk_error');
    });

    it('maps message containing "rate limit" to sdk_error', () => {
      const result = mapSdkError({ message: 'You have exceeded the rate limit' });
      expect(result.category).toBe('sdk_error');
    });
  });

  // ─── Server errors → sdk_error ──────────────────────────────────────────

  describe('server errors → sdk_error', () => {
    it('maps type "server_error" to sdk_error', () => {
      const result = mapSdkError({ type: 'server_error' });
      expect(result.category).toBe('sdk_error');
    });

    it('maps code "server_error" to sdk_error', () => {
      const result = mapSdkError({ code: 'server_error' });
      expect(result.category).toBe('sdk_error');
    });

    it('maps message containing "server error" to sdk_error', () => {
      const result = mapSdkError({ message: 'An internal server error occurred' });
      expect(result.category).toBe('sdk_error');
    });
  });

  // ─── Timeout errors → timeout ───────────────────────────────────────────

  describe('timeout errors → timeout', () => {
    it('maps type "timeout" to timeout', () => {
      const result = mapSdkError({ type: 'timeout' });
      expect(result.category).toBe('timeout');
    });

    it('maps code "timeout" to timeout', () => {
      const result = mapSdkError({ code: 'timeout' });
      expect(result.category).toBe('timeout');
    });

    it('maps message containing "timeout" to timeout', () => {
      const result = mapSdkError({ message: 'Connection timeout after 30s' });
      expect(result.category).toBe('timeout');
    });

    it('maps message containing "timed out" to timeout', () => {
      const result = mapSdkError({ message: 'The session timed out waiting for response' });
      expect(result.category).toBe('timeout');
    });
  });

  // ─── Max output tokens → context_limit ──────────────────────────────────

  describe('max output tokens → context_limit', () => {
    it('maps type "max_output_tokens" to context_limit', () => {
      const result = mapSdkError({ type: 'max_output_tokens' });
      expect(result.category).toBe('context_limit');
    });

    it('maps code "max_output_tokens" to context_limit', () => {
      const result = mapSdkError({ code: 'max_output_tokens' });
      expect(result.category).toBe('context_limit');
    });

    it('maps message containing "max_output_tokens" to context_limit', () => {
      const result = mapSdkError({ message: 'Reached max_output_tokens limit' });
      expect(result.category).toBe('context_limit');
    });

    it('maps message containing "output token" to context_limit', () => {
      const result = mapSdkError({ message: 'The output token limit was exceeded' });
      expect(result.category).toBe('context_limit');
    });
  });

  // ─── Max turns → tool_failure ───────────────────────────────────────────

  describe('max turns → tool_failure', () => {
    it('maps type "error_max_turns" to tool_failure', () => {
      const result = mapSdkError({ type: 'error_max_turns' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps code "error_max_turns" to tool_failure', () => {
      const result = mapSdkError({ code: 'error_max_turns' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps message containing "max_turns" to tool_failure', () => {
      const result = mapSdkError({ message: 'Exceeded max_turns for this session' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps message containing "maximum turns" to tool_failure', () => {
      const result = mapSdkError({ message: 'Reached maximum turns allowed' });
      expect(result.category).toBe('tool_failure');
    });
  });

  // ─── Tool execution failure → tool_failure ──────────────────────────────

  describe('tool execution failure → tool_failure', () => {
    it('maps type "tool_failure" to tool_failure', () => {
      const result = mapSdkError({ type: 'tool_failure' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps type "tool_error" to tool_failure', () => {
      const result = mapSdkError({ type: 'tool_error' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps code "tool_failure" to tool_failure', () => {
      const result = mapSdkError({ code: 'tool_failure' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps code "tool_error" to tool_failure', () => {
      const result = mapSdkError({ code: 'tool_error' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps message containing "tool execution" to tool_failure', () => {
      const result = mapSdkError({ message: 'A tool execution error occurred' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps message containing "tool failed" to tool_failure', () => {
      const result = mapSdkError({ message: 'The tool failed to complete' });
      expect(result.category).toBe('tool_failure');
    });

    it('maps message containing "tool_use_error" to tool_failure', () => {
      const result = mapSdkError({ message: 'Received tool_use_error from SDK' });
      expect(result.category).toBe('tool_failure');
    });
  });

  // ─── Unknown / unclassified errors ──────────────────────────────────────

  describe('unknown / unclassified errors → unknown', () => {
    it('maps an unrecognized type to unknown', () => {
      const result = mapSdkError({ type: 'something_else', message: 'weird error' });
      expect(result.category).toBe('unknown');
    });

    it('maps an empty object to unknown', () => {
      const result = mapSdkError({});
      expect(result.category).toBe('unknown');
    });

    it('maps an object with unrelated properties to unknown', () => {
      const result = mapSdkError({ foo: 'bar', status: 500 });
      expect(result.category).toBe('unknown');
    });
  });

  // ─── Edge cases: null, undefined, string, Error ─────────────────────────

  describe('edge cases: non-object inputs', () => {
    it('handles null input and returns a valid TaskError', () => {
      const result = mapSdkError(null);
      expect(result.category).toBe('unknown');
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
    });

    it('handles undefined input and returns a valid TaskError', () => {
      const result = mapSdkError(undefined);
      expect(result.category).toBe('unknown');
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
    });

    it('handles a plain string input and returns a valid TaskError', () => {
      const result = mapSdkError('something went wrong');
      expect(result.category).toBe('unknown');
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
    });

    it('handles an Error object and returns a valid TaskError', () => {
      const result = mapSdkError(new Error('generic failure'));
      expect(result.category).toBe('unknown');
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
    });

    it('handles an Error with a matching message pattern', () => {
      const result = mapSdkError(new Error('authentication denied'));
      expect(result.category).toBe('sdk_error');
    });

    it('handles a number input and returns a valid TaskError', () => {
      const result = mapSdkError(42);
      expect(result.category).toBe('unknown');
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
    });
  });

  // ─── Determinism ────────────────────────────────────────────────────────

  describe('determinism', () => {
    it('returns the same category for the same input across multiple calls', () => {
      const input = { type: 'rate_limit', message: 'too many requests' };
      const results = Array.from({ length: 10 }, () => mapSdkError(input));
      const categories = results.map((r) => r.category);
      expect(new Set(categories).size).toBe(1);
      expect(categories[0]).toBe('sdk_error');
    });

    it('returns the same message for the same input across multiple calls', () => {
      const input = { code: 'timeout', message: 'request timed out' };
      const results = Array.from({ length: 10 }, () => mapSdkError(input));
      const messages = results.map((r) => r.message);
      expect(new Set(messages).size).toBe(1);
    });

    it('returns identical results for structurally equal inputs', () => {
      const a = mapSdkError({ type: 'server_error', message: 'oops' });
      const b = mapSdkError({ type: 'server_error', message: 'oops' });
      expect(a).toEqual(b);
    });
  });

  // ─── Message field validation ───────────────────────────────────────────

  describe('message field is always a non-empty string', () => {
    const inputs: Array<{ label: string; value: unknown }> = [
      { label: 'type-based match', value: { type: 'authentication_failed' } },
      { label: 'code-based match', value: { code: 'rate_limit' } },
      { label: 'message-based match', value: { message: 'timeout occurred' } },
      { label: 'unknown object', value: { foo: 'bar' } },
      { label: 'null', value: null },
      { label: 'undefined', value: undefined },
      { label: 'plain string', value: 'error text' },
      { label: 'Error instance', value: new Error('fail') },
      { label: 'empty object', value: {} },
    ];

    for (const { label, value } of inputs) {
      it(`produces a non-empty message for ${label}`, () => {
        const result = mapSdkError(value);
        expect(typeof result.message).toBe('string');
        expect(result.message.length).toBeGreaterThan(0);
      });
    }
  });

  // ─── Return type structure ──────────────────────────────────────────────

  describe('return type structure', () => {
    it('always returns an object with category and message fields', () => {
      const inputs = [
        { type: 'authentication_failed' },
        { code: 'timeout' },
        { message: 'tool failed' },
        null,
        undefined,
        'string error',
        new Error('err'),
        {},
      ];

      for (const input of inputs) {
        const result = mapSdkError(input);
        expect(result).toHaveProperty('category');
        expect(result).toHaveProperty('message');
        expect(['sdk_error', 'timeout', 'tool_failure', 'context_limit', 'unknown']).toContain(
          result.category
        );
      }
    });
  });
});
