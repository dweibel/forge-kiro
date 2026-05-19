// Unit tests for OpenRouter query function
// Tests the query function factory, tool definition building, and error handling
// without making real HTTP calls (mocks fetch)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createOpenRouterQuery } from '../../openrouter-query.js';
import type { ForgeConfig } from '../../types.js';
import type { SDKQueryOptions } from '../../worker.js';

// ─── Test Config ─────────────────────────────────────────────────────────────

const TEST_CONFIG: ForgeConfig = {
  port: 3100,
  apiKey: 'test-forge-key',
  openrouterApiKey: 'sk-or-test-key',
  openrouterModel: 'anthropic/claude-sonnet-4',
  openrouterBaseUrl: 'https://openrouter.ai/api/v1',
  openrouterMaxTokens: 16384,
  maxConcurrent: 3,
  outputRetentionMs: 3_600_000,
  maxEventsPerTask: 10_000,
  maxPayloadBytes: 1_048_576,
  logFilePath: '/tmp/test-execution.log',
  maxLogFileBytes: 104_857_600,
  sessionTimeoutMs: 30_000,
};

// ─── Mock Fetch ──────────────────────────────────────────────────────────────

const mockFetch = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ─── Helper: Create a mock OpenRouter response ───────────────────────────────

function mockChatResponse(content: string | null, toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>) {
  const message: Record<string, unknown> = {
    role: 'assistant',
    content,
  };

  if (toolCalls) {
    message.tool_calls = toolCalls.map(tc => ({
      id: tc.id,
      type: 'function',
      function: {
        name: tc.name,
        arguments: JSON.stringify(tc.args),
      },
    }));
  }

  return {
    ok: true,
    json: async () => ({
      id: 'chatcmpl-test',
      choices: [{
        index: 0,
        message,
        finish_reason: toolCalls ? 'tool_calls' : 'stop',
      }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    }),
  };
}

function mockErrorResponse(status: number, body: string) {
  return {
    ok: false,
    status,
    text: async () => body,
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('createOpenRouterQuery', () => {
  it('returns a function', () => {
    const queryFn = createOpenRouterQuery(TEST_CONFIG);
    expect(typeof queryFn).toBe('function');
  });

  describe('simple completion (no tool calls)', () => {
    it('sends correct request to OpenRouter and returns result', async () => {
      mockFetch.mockResolvedValueOnce(mockChatResponse('The task is done.'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      const result = await queryFn({
        prompt: 'Say hello',
        cwd: '/tmp',
      });

      // Verify fetch was called with correct URL and headers
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect(options.method).toBe('POST');

      const headers = options.headers;
      expect(headers['Authorization']).toBe('Bearer sk-or-test-key');
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers['X-Title']).toBe('Forge');

      // Verify request body
      const body = JSON.parse(options.body);
      expect(body.model).toBe('anthropic/claude-sonnet-4');
      expect(body.max_tokens).toBe(16384);
      expect(body.messages).toHaveLength(2); // system + user
      expect(body.messages[0].role).toBe('system');
      expect(body.messages[1].role).toBe('user');
      expect(body.messages[1].content).toBe('Say hello');

      // Verify result
      expect(result.resultText).toBe('The task is done.');
      expect(result.isError).toBeFalsy();
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].role).toBe('assistant');
    });

    it('includes system prompt when provided', async () => {
      mockFetch.mockResolvedValueOnce(mockChatResponse('Done.'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await queryFn({
        prompt: 'Do the thing',
        systemPrompt: 'You are a helpful assistant.',
        cwd: '/workspace',
      });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.messages[0].content).toContain('You are a helpful assistant.');
      expect(body.messages[0].content).toContain('/workspace');
    });
  });

  describe('tool use loop', () => {
    it('executes task_complete tool and terminates', async () => {
      // First call: LLM wants to call task_complete
      mockFetch.mockResolvedValueOnce(mockChatResponse(null, [{
        id: 'call_1',
        name: 'task_complete',
        args: { summary: 'All done!' },
      }]));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      const result = await queryFn({
        prompt: 'Complete the task',
        cwd: '/tmp',
      });

      expect(result.resultText).toBe('All done!');
      expect(result.isError).toBeFalsy();
      // Only one API call since task_complete terminates the loop
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('loops through tool calls until completion', async () => {
      // First call: LLM calls list_directory
      mockFetch.mockResolvedValueOnce(mockChatResponse(null, [{
        id: 'call_1',
        name: 'list_directory',
        args: { path: '.' },
      }]));

      // Second call: LLM calls task_complete
      mockFetch.mockResolvedValueOnce(mockChatResponse(null, [{
        id: 'call_2',
        name: 'task_complete',
        args: { summary: 'Listed directory contents' },
      }]));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      const result = await queryFn({
        prompt: 'List files',
        cwd: '/tmp',
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.resultText).toBe('Listed directory contents');
      expect(result.isError).toBeFalsy();

      // Verify second request includes tool result
      const secondBody = JSON.parse(mockFetch.mock.calls[1][1].body);
      const toolResultMsg = secondBody.messages.find((m: { role: string }) => m.role === 'tool');
      expect(toolResultMsg).toBeDefined();
      expect(toolResultMsg.tool_call_id).toBe('call_1');
    });

    it('respects maxTurns limit', async () => {
      // Always return a tool call (never completes)
      mockFetch.mockResolvedValue(mockChatResponse(null, [{
        id: 'call_loop',
        name: 'list_directory',
        args: { path: '.' },
      }]));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      const result = await queryFn({
        prompt: 'Loop forever',
        cwd: '/tmp',
        maxTurns: 3,
      });

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(result.isError).toBe(true);
      expect(result.resultText).toContain('Maximum execution turns reached');
    });

    it('generates SDK messages with tool_use blocks', async () => {
      mockFetch.mockResolvedValueOnce(mockChatResponse('Let me check', [{
        id: 'call_1',
        name: 'list_directory',
        args: { path: '/tmp' },
      }]));

      mockFetch.mockResolvedValueOnce(mockChatResponse('All done, no more tools needed.'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      const result = await queryFn({
        prompt: 'Check files',
        cwd: '/tmp',
      });

      // First SDK message should have text + tool_use blocks
      expect(result.messages[0].content).toContainEqual(
        expect.objectContaining({ type: 'text', text: 'Let me check' })
      );
      expect(result.messages[0].content).toContainEqual(
        expect.objectContaining({ type: 'tool_use', name: 'list_directory' })
      );
    });
  });

  describe('tool filtering', () => {
    it('sends all tools when no constraints specified', async () => {
      mockFetch.mockResolvedValueOnce(mockChatResponse('Done.'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await queryFn({ prompt: 'test', cwd: '/tmp' });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.tools.length).toBe(6); // all tools
    });

    it('filters tools based on allowedTools', async () => {
      mockFetch.mockResolvedValueOnce(mockChatResponse('Done.'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await queryFn({
        prompt: 'test',
        cwd: '/tmp',
        allowedTools: ['read_file', 'task_complete'],
      });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      const toolNames = body.tools.map((t: { function: { name: string } }) => t.function.name);
      expect(toolNames).toContain('read_file');
      expect(toolNames).toContain('task_complete');
      expect(toolNames).not.toContain('bash');
      expect(toolNames).not.toContain('write_file');
    });

    it('allows "all" to include everything', async () => {
      mockFetch.mockResolvedValueOnce(mockChatResponse('Done.'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await queryFn({
        prompt: 'test',
        cwd: '/tmp',
        allowedTools: ['all'],
      });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.tools.length).toBe(6);
    });
  });

  describe('error handling', () => {
    it('maps 401 to authentication_failed error', async () => {
      mockFetch.mockResolvedValueOnce(mockErrorResponse(401, 'Invalid API key'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await expect(queryFn({ prompt: 'test', cwd: '/tmp' }))
        .rejects.toMatchObject({ type: 'authentication_failed' });
    });

    it('maps 429 to rate_limit error', async () => {
      mockFetch.mockResolvedValueOnce(mockErrorResponse(429, 'Too many requests'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await expect(queryFn({ prompt: 'test', cwd: '/tmp' }))
        .rejects.toMatchObject({ type: 'rate_limit' });
    });

    it('maps 500 to server_error', async () => {
      mockFetch.mockResolvedValueOnce(mockErrorResponse(500, 'Internal error'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await expect(queryFn({ prompt: 'test', cwd: '/tmp' }))
        .rejects.toMatchObject({ type: 'server_error' });
    });

    it('handles empty choices array', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'test', choices: [] }),
      });

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      const result = await queryFn({ prompt: 'test', cwd: '/tmp' });

      expect(result.isError).toBe(true);
      expect(result.resultText).toBe('No response from LLM');
    });

    it('respects abort signal', async () => {
      const abortController = new AbortController();
      abortController.abort(); // Pre-abort

      mockFetch.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      const result = await queryFn({
        prompt: 'test',
        cwd: '/tmp',
        abortController,
      });

      expect(result.isError).toBe(true);
      expect(result.resultText).toBe('Task execution was aborted');
    });
  });

  describe('request format', () => {
    it('uses correct model from config', async () => {
      const customConfig = { ...TEST_CONFIG, openrouterModel: 'qwen/qwen3-coder-next' };
      mockFetch.mockResolvedValueOnce(mockChatResponse('Done.'));

      const queryFn = createOpenRouterQuery(customConfig);
      await queryFn({ prompt: 'test', cwd: '/tmp' });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.model).toBe('qwen/qwen3-coder-next');
    });

    it('uses correct base URL from config', async () => {
      const customConfig = { ...TEST_CONFIG, openrouterBaseUrl: 'https://custom.api/v1' };
      mockFetch.mockResolvedValueOnce(mockChatResponse('Done.'));

      const queryFn = createOpenRouterQuery(customConfig);
      await queryFn({ prompt: 'test', cwd: '/tmp' });

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe('https://custom.api/v1/chat/completions');
    });

    it('sets tool_choice to auto when tools are present', async () => {
      mockFetch.mockResolvedValueOnce(mockChatResponse('Done.'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await queryFn({ prompt: 'test', cwd: '/tmp' });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.tool_choice).toBe('auto');
    });

    it('includes cwd in system prompt', async () => {
      mockFetch.mockResolvedValueOnce(mockChatResponse('Done.'));

      const queryFn = createOpenRouterQuery(TEST_CONFIG);
      await queryFn({ prompt: 'test', cwd: '/workspace/myproject' });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.messages[0].content).toContain('/workspace/myproject');
    });
  });
});
