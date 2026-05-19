// Forge — Auth middleware
// Validates Authorization: Bearer <FORGE_API_KEY> header on all routes except /health

import type { RequestHandler } from 'express';

/**
 * Creates an Express middleware that validates the Authorization header
 * against the provided API key. Skips authentication for the /health endpoint.
 *
 * @param apiKey - The expected API key value (from FORGE_API_KEY env var)
 * @returns Express RequestHandler middleware
 */
export function createAuthMiddleware(apiKey: string): RequestHandler {
  return (req, res, next) => {
    // Skip auth for health endpoint
    if (req.path === '/health') {
      next();
      return;
    }

    const authHeader = req.headers.authorization;

    if (!authHeader || authHeader !== `Bearer ${apiKey}`) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    next();
  };
}
