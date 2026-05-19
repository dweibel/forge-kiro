// Forge — Configuration loader
// Reads and validates environment variables at startup

import { config as dotenvConfig } from 'dotenv';
import type { ForgeConfig } from './types.js';

// Load .env file (no-op if not present, e.g., in container with env vars injected)
dotenvConfig();

/**
 * Read an environment variable and strip any trailing \r or whitespace.
 * Dotenv on Windows can leave \r when .env files have CRLF line endings.
 */
function env(key: string): string | undefined {
  const value = process.env[key];
  return value !== undefined ? value.replace(/\r+$/, '').trim() : undefined;
}

/**
 * Loads and validates Forge configuration from environment variables.
 * Exits with non-zero code and descriptive error if required vars are missing
 * or FORGE_MAX_CONCURRENT is outside the valid range (1–10).
 */
export function loadConfig(): ForgeConfig {
  const errors: string[] = [];

  // Required: FORGE_API_KEY
  const apiKey = env('FORGE_API_KEY');
  if (!apiKey) {
    errors.push('Missing required environment variable: FORGE_API_KEY');
  }

  // Required: OPENROUTER_API_KEY
  const openrouterApiKey = env('OPENROUTER_API_KEY');
  if (!openrouterApiKey) {
    errors.push('Missing required environment variable: OPENROUTER_API_KEY');
  }

  // Optional: OPENROUTER_MODEL (default: anthropic/claude-sonnet-4)
  const openrouterModel = env('OPENROUTER_MODEL') || 'anthropic/claude-sonnet-4';

  // Optional: OPENROUTER_BASE_URL (default: https://openrouter.ai/api/v1)
  const openrouterBaseUrl = env('OPENROUTER_BASE_URL') || 'https://openrouter.ai/api/v1';

  // Optional: OPENROUTER_MAX_TOKENS (default: 16384)
  const maxTokensRaw = env('OPENROUTER_MAX_TOKENS');
  let openrouterMaxTokens = 16384;
  if (maxTokensRaw !== undefined) {
    const parsed = parseInt(maxTokensRaw, 10);
    if (isNaN(parsed) || parsed < 1) {
      errors.push(`Invalid OPENROUTER_MAX_TOKENS value: "${maxTokensRaw}". Must be a positive integer.`);
    } else {
      openrouterMaxTokens = parsed;
    }
  }

  // Optional: FORGE_PORT (default 3100)
  const portRaw = env('FORGE_PORT');
  const port = portRaw ? parseInt(portRaw, 10) : 3100;

  // Optional: FORGE_MAX_CONCURRENT (default 3, must be integer 1–10)
  const maxConcurrentRaw = env('FORGE_MAX_CONCURRENT');
  let maxConcurrent = 3;
  if (maxConcurrentRaw !== undefined) {
    const parsed = parseInt(maxConcurrentRaw, 10);
    if (
      isNaN(parsed) ||
      !Number.isInteger(parsed) ||
      parsed < 1 ||
      parsed > 10 ||
      String(parsed) !== maxConcurrentRaw
    ) {
      errors.push(
        `Invalid FORGE_MAX_CONCURRENT value: "${maxConcurrentRaw}". Must be an integer between 1 and 10 inclusive.`
      );
    } else {
      maxConcurrent = parsed;
    }
  }

  // Optional: FORGE_LOG_PATH
  const logFilePath = env('FORGE_LOG_PATH') || '/data/forge/execution.log';

  // Exit with descriptive error if any validation failed
  if (errors.length > 0) {
    console.error('Forge configuration error:');
    for (const error of errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  return {
    port,
    apiKey: apiKey!,
    openrouterApiKey: openrouterApiKey!,
    openrouterModel,
    openrouterBaseUrl,
    openrouterMaxTokens,
    maxConcurrent,
    outputRetentionMs: 3_600_000,       // 60 minutes
    maxEventsPerTask: 10_000,
    maxPayloadBytes: 1_048_576,         // 1 MB
    logFilePath,
    maxLogFileBytes: 104_857_600,       // 100 MB
    sessionTimeoutMs: 30_000,           // 30 seconds
  };
}
