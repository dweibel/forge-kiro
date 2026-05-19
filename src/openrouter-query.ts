// Forge — OpenRouter LLM query function
// Implements the QueryFunction interface using OpenRouter's OpenAI-compatible API
// with multi-turn tool use (agentic loop).

import type { ForgeConfig } from './types.js';
import type { QueryFunction, SDKQueryOptions, SDKQueryResult, SDKMessage, SDKContentBlock } from './worker.js';

// ─── OpenAI-compatible types for OpenRouter ──────────────────────────────────

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface ChatCompletionResponse {
  id: string;
  choices: Array<{
    index: number;
    message: {
      role: 'assistant';
      content?: string | null;
      tool_calls?: ToolCall[];
    };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

// ─── Tool Definitions for the Coding Agent ───────────────────────────────────

/**
 * Build tool definitions based on allowed tool constraints.
 * These map to the standard coding agent tools (read, write, bash, etc.)
 */
function buildToolDefinitions(allowedTools?: string[]): ToolDefinition[] {
  const allTools: ToolDefinition[] = [
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Read the contents of a file at the given path. Use this to examine existing code, configuration, or documentation.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Absolute or relative file path to read' },
          },
          required: ['path'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'write_file',
        description: 'Write content to a file at the given path. Creates the file if it does not exist, overwrites if it does.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Absolute or relative file path to write' },
            content: { type: 'string', description: 'The full content to write to the file' },
          },
          required: ['path', 'content'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'bash',
        description: 'Execute a bash command and return its stdout and stderr. Use for running tests, builds, git operations, or any shell command.',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'The bash command to execute' },
          },
          required: ['command'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_directory',
        description: 'List the contents of a directory, returning file and subdirectory names.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Directory path to list' },
          },
          required: ['path'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_files',
        description: 'Search for a pattern across files in a directory tree. Returns matching lines with file paths and line numbers.',
        parameters: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Regex pattern to search for' },
            path: { type: 'string', description: 'Directory to search in' },
            include: { type: 'string', description: 'Glob pattern for files to include (e.g., "*.ts")' },
          },
          required: ['pattern', 'path'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'task_complete',
        description: 'Signal that the task is complete. Call this when you have finished all requested work. Include a summary of what was accomplished.',
        parameters: {
          type: 'object',
          properties: {
            summary: { type: 'string', description: 'Summary of what was accomplished' },
          },
          required: ['summary'],
        },
      },
    },
  ];

  if (!allowedTools || allowedTools.length === 0) {
    return allTools;
  }

  // Filter to only allowed tools (case-insensitive match)
  const allowedLower = allowedTools.map(t => t.toLowerCase());
  return allTools.filter(tool =>
    allowedLower.includes(tool.function.name.toLowerCase()) ||
    allowedLower.includes('all')
  );
}

// ─── Tool Executor ───────────────────────────────────────────────────────────

/**
 * Execute a tool call and return the result string.
 * This runs tools within the context boundaries (cwd).
 */
async function executeTool(
  name: string,
  args: Record<string, unknown>,
  cwd: string,
): Promise<string> {
  const { execSync } = await import('node:child_process');
  const { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } = await import('node:fs');
  const { resolve, dirname } = await import('node:path');

  try {
    switch (name) {
      case 'read_file': {
        const filePath = resolve(cwd, args.path as string);
        return readFileSync(filePath, 'utf-8');
      }

      case 'write_file': {
        const filePath = resolve(cwd, args.path as string);
        mkdirSync(dirname(filePath), { recursive: true });
        writeFileSync(filePath, args.content as string, 'utf-8');
        return `File written: ${filePath}`;
      }

      case 'bash': {
        const result = execSync(args.command as string, {
          cwd,
          encoding: 'utf-8',
          timeout: 120_000, // 2 minute timeout per command
          maxBuffer: 10 * 1024 * 1024, // 10 MB
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        return result || '(no output)';
      }

      case 'list_directory': {
        const dirPath = resolve(cwd, args.path as string);
        const entries = readdirSync(dirPath, { withFileTypes: true });
        return entries
          .map(e => `${e.isDirectory() ? 'd' : '-'} ${e.name}`)
          .join('\n');
      }

      case 'search_files': {
        const searchPath = resolve(cwd, args.path as string);
        const pattern = args.pattern as string;
        const include = args.include as string | undefined;
        let cmd = `grep -rn "${pattern.replace(/"/g, '\\"')}" "${searchPath}"`;
        if (include) {
          cmd += ` --include="${include}"`;
        }
        try {
          const result = execSync(cmd, { cwd, encoding: 'utf-8', timeout: 30_000, maxBuffer: 5 * 1024 * 1024 });
          return result || '(no matches)';
        } catch {
          return '(no matches)';
        }
      }

      case 'task_complete': {
        return args.summary as string || 'Task completed.';
      }

      default:
        return `Unknown tool: ${name}`;
    }
  } catch (err: unknown) {
    if (err instanceof Error) {
      // For execSync errors, include stderr
      const execErr = err as Error & { stderr?: string; stdout?: string };
      const output = [execErr.stdout, execErr.stderr, execErr.message]
        .filter(Boolean)
        .join('\n');
      return `Error: ${output}`;
    }
    return `Error: ${String(err)}`;
  }
}

// ─── OpenRouter Query Function Factory ───────────────────────────────────────

/**
 * Creates a QueryFunction that calls OpenRouter's chat completions API
 * in an agentic loop (multi-turn with tool use).
 *
 * The loop:
 * 1. Send messages to OpenRouter with tool definitions
 * 2. If the response includes tool_calls, execute them and append results
 * 3. Repeat until the model responds without tool_calls, hits max turns, or is aborted
 */
export function createOpenRouterQuery(config: ForgeConfig): QueryFunction {
  return async (options: SDKQueryOptions): Promise<SDKQueryResult> => {
    const messages: ChatMessage[] = [];
    const sdkMessages: SDKMessage[] = [];

    // Build system prompt
    const systemPrompt = options.systemPrompt
      ? `${options.systemPrompt}\n\nWorking directory: ${options.cwd || process.cwd()}`
      : `You are a coding agent. Execute the requested task by using the available tools. Work within the directory: ${options.cwd || process.cwd()}. When you have completed all work, call the task_complete tool with a summary.`;

    messages.push({ role: 'system', content: systemPrompt });

    // User prompt
    messages.push({ role: 'user', content: options.prompt });

    // Build tool definitions
    const tools = buildToolDefinitions(options.allowedTools);
    const cwd = options.cwd || process.cwd();
    const maxTurns = options.maxTurns || 50;
    let turn = 0;
    let taskCompleted = false;
    let resultText: string | undefined;
    let isError = false;

    while (turn < maxTurns && !taskCompleted) {
      // Check abort
      if (options.abortController?.signal.aborted) {
        isError = true;
        resultText = 'Task execution was aborted';
        break;
      }

      turn++;

      // Call OpenRouter
      const response = await callOpenRouter(config, messages, tools, options.abortController);

      if (!response.choices || response.choices.length === 0) {
        isError = true;
        resultText = 'No response from LLM';
        break;
      }

      const choice = response.choices[0];
      const assistantMessage = choice.message;

      // Convert to SDK message format for event streaming
      const sdkContentBlocks: SDKContentBlock[] = [];

      if (assistantMessage.content) {
        sdkContentBlocks.push({ type: 'text', text: assistantMessage.content });
      }

      // Append assistant message to conversation
      const chatMsg: ChatMessage = {
        role: 'assistant',
        content: assistantMessage.content || null,
        tool_calls: assistantMessage.tool_calls,
      };
      messages.push(chatMsg);

      // If no tool calls, the model is done
      if (!assistantMessage.tool_calls || assistantMessage.tool_calls.length === 0) {
        resultText = assistantMessage.content || 'Task completed';
        sdkMessages.push({ role: 'assistant', content: sdkContentBlocks });
        break;
      }

      // Execute tool calls
      for (const toolCall of assistantMessage.tool_calls) {
        const toolName = toolCall.function.name;
        let toolArgs: Record<string, unknown> = {};
        try {
          toolArgs = JSON.parse(toolCall.function.arguments);
        } catch {
          toolArgs = {};
        }

        // Add tool_use block to SDK message
        sdkContentBlocks.push({
          type: 'tool_use',
          id: toolCall.id,
          name: toolName,
          input: toolArgs,
        });

        // Check for task_complete tool
        if (toolName === 'task_complete') {
          taskCompleted = true;
          resultText = (toolArgs.summary as string) || 'Task completed';

          // Still append the tool result to messages for completeness
          messages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: resultText,
          });
          continue;
        }

        // Execute the tool
        const toolResult = await executeTool(toolName, toolArgs, cwd);

        // Append tool result to conversation
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: toolResult,
        });
      }

      sdkMessages.push({ role: 'assistant', content: sdkContentBlocks });
    }

    // If we hit max turns without completing
    if (turn >= maxTurns && !taskCompleted) {
      isError = true;
      resultText = `Maximum execution turns reached (${maxTurns})`;
    }

    return {
      messages: sdkMessages,
      resultText,
      isError,
    };
  };
}

// ─── HTTP Call to OpenRouter ─────────────────────────────────────────────────

async function callOpenRouter(
  config: ForgeConfig,
  messages: ChatMessage[],
  tools: ToolDefinition[],
  abortController?: AbortController,
): Promise<ChatCompletionResponse> {
  const url = `${config.openrouterBaseUrl}/chat/completions`;

  const body: Record<string, unknown> = {
    model: config.openrouterModel,
    messages,
    max_tokens: config.openrouterMaxTokens,
  };

  // Only include tools if we have definitions
  if (tools.length > 0) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.openrouterApiKey}`,
      'HTTP-Referer': 'https://foundry.dirkweibel.dev',
      'X-Title': 'Forge',
    },
    body: JSON.stringify(body),
    signal: abortController?.signal,
  });

  if (!response.ok) {
    const errorText = await response.text();
    const statusCode = response.status;

    if (statusCode === 401 || statusCode === 403) {
      throw { type: 'authentication_failed', message: `OpenRouter auth failed (${statusCode}): ${errorText}` };
    }
    if (statusCode === 429) {
      throw { type: 'rate_limit', message: `OpenRouter rate limit: ${errorText}` };
    }
    if (statusCode >= 500) {
      throw { type: 'server_error', message: `OpenRouter server error (${statusCode}): ${errorText}` };
    }
    throw { type: 'unknown', message: `OpenRouter request failed (${statusCode}): ${errorText}` };
  }

  return await response.json() as ChatCompletionResponse;
}
