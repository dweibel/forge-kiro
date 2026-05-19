// Forge — Configuration loader
// Reads and validates environment variables at startup

import type { ForgeConfig } from './types.js';

/**
 * Loads and validates Forge configuration from environment variables.
 * Exits with non-zero code and descriptive error if required vars are missing
 * or FORGE_MAX_CONCURRENT is outside the valid range (1–10).
 */
export function loadConfig(): ForgeConfig {
  const errors: string[] = [];

  // Required variables
  const apiKey = process.env.FORGE_API_KEY;
  if (!apiKey) {
    errors.push('Missing required environment variable: FORGE_API_KEY');
  }

  const anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  if (!anthropicApiKey) {
    errors.push('Missing required environment variable: ANTHROPIC_API_KEY');
  }

  // Optional: FORGE_PORT (default 3100)
  const portRaw = process.env.FORGE_PORT;
  const port = portRaw ? parseInt(portRaw, 10) : 3100;

  // Optional: FORGE_MAX_CONCURRENT (default 3, must be integer 1–10)
  const maxConcurrentRaw = process.env.FORGE_MAX_CONCURRENT;
  let maxConcurrent = 3;
  if (maxConcurrentRaw !== undefined) {
    const parsed = parseInt(maxConcurrentRaw, 10);
    if (
      isNaN(parsed) ||
      !Number.isInteger(parsed) ||
      parsed < 1 ||
      parsed > 10 ||
      String(parsed) !== maxConcurrentRaw.trim()
    ) {
      errors.push(
        `Invalid FORGE_MAX_CONCURRENT value: "${maxConcurrentRaw}". Must be an integer between 1 and 10 inclusive.`
      );
    } else {
      maxConcurrent = parsed;
    }
  }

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
    anthropicApiKey: anthropicApiKey!,
    maxConcurrent,
    outputRetentionMs: 3_600_000,       // 60 minutes
    maxEventsPerTask: 10_000,
    maxPayloadBytes: 1_048_576,         // 1 MB
    logFilePath: '/data/forge/execution.log',
    maxLogFileBytes: 104_857_600,       // 100 MB
    sessionTimeoutMs: 30_000,           // 30 seconds
  };
}
