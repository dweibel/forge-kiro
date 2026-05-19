// Forge — Error mapping from SDK errors to TaskError categories
// Requirements: 9.1, 9.2

import type { TaskError } from './types.js';

/**
 * Maps an unknown SDK error to a deterministic TaskError category.
 *
 * Error mapping table:
 * | SDK Error / Condition              | Forge Error Category |
 * |------------------------------------|----------------------|
 * | SDK `authentication_failed` error  | sdk_error            |
 * | SDK `rate_limit` error             | sdk_error            |
 * | SDK `server_error`                 | sdk_error            |
 * | Session instantiation timeout (30s)| timeout              |
 * | SDK `error_max_turns` result       | tool_failure         |
 * | SDK `max_output_tokens` error      | context_limit        |
 * | Tool execution failure             | tool_failure         |
 * | Unclassified error                 | unknown              |
 */
export function mapSdkError(error: unknown): TaskError {
  // Extract error properties safely from the unknown value
  const type = getStringProp(error, 'type');
  const code = getStringProp(error, 'code');
  const message = getStringProp(error, 'message');

  // SDK authentication errors → sdk_error
  if (
    type === 'authentication_failed' ||
    code === 'authentication_failed' ||
    matchesPattern(message, 'authentication')
  ) {
    return {
      category: 'sdk_error',
      message: formatMessage('Authentication failed', message),
    };
  }

  // SDK rate limit errors → sdk_error
  if (
    type === 'rate_limit' ||
    code === 'rate_limit' ||
    matchesPattern(message, 'rate limit')
  ) {
    return {
      category: 'sdk_error',
      message: formatMessage('Rate limit exceeded', message),
    };
  }

  // SDK server errors → sdk_error
  if (
    type === 'server_error' ||
    code === 'server_error' ||
    matchesPattern(message, 'server error')
  ) {
    return {
      category: 'sdk_error',
      message: formatMessage('SDK server error', message),
    };
  }

  // Session instantiation timeout → timeout
  if (
    type === 'timeout' ||
    code === 'timeout' ||
    matchesPattern(message, 'timeout') ||
    matchesPattern(message, 'timed out')
  ) {
    return {
      category: 'timeout',
      message: formatMessage('Session instantiation timeout', message),
    };
  }

  // SDK max_output_tokens → context_limit (check before tool_failure since it's more specific)
  if (
    type === 'max_output_tokens' ||
    code === 'max_output_tokens' ||
    matchesPattern(message, 'max_output_tokens') ||
    matchesPattern(message, 'output token')
  ) {
    return {
      category: 'context_limit',
      message: formatMessage('Output token limit exceeded', message),
    };
  }

  // SDK error_max_turns → tool_failure
  if (
    type === 'error_max_turns' ||
    code === 'error_max_turns' ||
    matchesPattern(message, 'max_turns') ||
    matchesPattern(message, 'maximum turns')
  ) {
    return {
      category: 'tool_failure',
      message: formatMessage('Maximum execution turns reached', message),
    };
  }

  // Tool execution failure → tool_failure
  if (
    type === 'tool_failure' ||
    type === 'tool_error' ||
    code === 'tool_failure' ||
    code === 'tool_error' ||
    matchesPattern(message, 'tool execution') ||
    matchesPattern(message, 'tool failed') ||
    matchesPattern(message, 'tool_use_error')
  ) {
    return {
      category: 'tool_failure',
      message: formatMessage('Tool execution failure', message),
    };
  }

  // Unclassified error → unknown
  return {
    category: 'unknown',
    message: formatMessage('Unclassified error', message || stringifyError(error)),
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Safely extract a string property from an unknown value */
function getStringProp(obj: unknown, key: string): string | undefined {
  if (obj !== null && typeof obj === 'object' && key in obj) {
    const value = (obj as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

/** Case-insensitive substring match */
function matchesPattern(value: string | undefined, pattern: string): boolean {
  if (!value) return false;
  return value.toLowerCase().includes(pattern.toLowerCase());
}

/** Format a human-readable error message */
function formatMessage(prefix: string, detail: string | undefined): string {
  if (detail) {
    return `${prefix}: ${detail}`;
  }
  return prefix;
}

/** Best-effort stringification of an unknown error value */
function stringifyError(error: unknown): string {
  if (error === null || error === undefined) {
    return 'Unknown error (no details available)';
  }
  if (typeof error === 'string') {
    return error;
  }
  if (error instanceof Error) {
    return error.message;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
