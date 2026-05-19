import type { TaskPayload, ValidationError } from './types.js';

type ValidationResult =
  | { valid: true; payload: TaskPayload }
  | { valid: false; errors: ValidationError[] };

export function validatePayload(body: unknown): ValidationResult {
  const errors: ValidationError[] = [];

  if (body === null || body === undefined || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, errors: [{ field: 'body', reason: 'Request body must be a JSON object' }] };
  }

  const obj = body as Record<string, unknown>;

  // ─── Required: description ───────────────────────────────────────────────────
  if (typeof obj.description !== 'string') {
    errors.push({ field: 'description', reason: 'description is required and must be a string' });
  } else if (obj.description.length < 1 || obj.description.length > 100_000) {
    errors.push({ field: 'description', reason: 'description must be between 1 and 100,000 characters' });
  }

  // ─── Required: context ─────────────────────────────────────────────────────────
  if (typeof obj.context !== 'string') {
    errors.push({ field: 'context', reason: 'context is required and must be a string' });
  } else if (obj.context.length < 1 || obj.context.length > 500_000) {
    errors.push({ field: 'context', reason: 'context must be between 1 and 500,000 characters' });
  }

  // ─── Required: toolConstraints ─────────────────────────────────────────────────
  if (!Array.isArray(obj.toolConstraints)) {
    errors.push({ field: 'toolConstraints', reason: 'toolConstraints is required and must be an array' });
  } else if (obj.toolConstraints.length < 1 || obj.toolConstraints.length > 50) {
    errors.push({ field: 'toolConstraints', reason: 'toolConstraints must contain between 1 and 50 items' });
  } else if (!obj.toolConstraints.every((item: unknown) => typeof item === 'string')) {
    errors.push({ field: 'toolConstraints', reason: 'toolConstraints must be an array of strings' });
  }

  // ─── Required: contextBoundaries ───────────────────────────────────────────────
  if (!Array.isArray(obj.contextBoundaries)) {
    errors.push({ field: 'contextBoundaries', reason: 'contextBoundaries is required and must be an array' });
  } else if (obj.contextBoundaries.length > 100) {
    errors.push({ field: 'contextBoundaries', reason: 'contextBoundaries must contain at most 100 items' });
  } else if (!obj.contextBoundaries.every((item: unknown) => typeof item === 'string')) {
    errors.push({ field: 'contextBoundaries', reason: 'contextBoundaries must be an array of strings' });
  }

  // ─── Optional: maxTurns ────────────────────────────────────────────────────────
  if (obj.maxTurns !== undefined) {
    if (typeof obj.maxTurns !== 'number' || !Number.isInteger(obj.maxTurns)) {
      errors.push({ field: 'maxTurns', reason: 'maxTurns must be an integer' });
    } else if (obj.maxTurns < 1 || obj.maxTurns > 200) {
      errors.push({ field: 'maxTurns', reason: 'maxTurns must be between 1 and 200' });
    }
  }

  // ─── Optional: systemPrompt ────────────────────────────────────────────────────
  if (obj.systemPrompt !== undefined) {
    if (typeof obj.systemPrompt !== 'string') {
      errors.push({ field: 'systemPrompt', reason: 'systemPrompt must be a string' });
    } else if (obj.systemPrompt.length > 50_000) {
      errors.push({ field: 'systemPrompt', reason: 'systemPrompt must be at most 50,000 characters' });
    }
  }

  // ─── Optional: metadata ────────────────────────────────────────────────────────
  if (obj.metadata !== undefined) {
    if (obj.metadata === null || typeof obj.metadata !== 'object' || Array.isArray(obj.metadata)) {
      errors.push({ field: 'metadata', reason: 'metadata must be an object of key-value string pairs' });
    } else {
      const meta = obj.metadata as Record<string, unknown>;
      const entries = Object.entries(meta);

      if (entries.length > 20) {
        errors.push({ field: 'metadata', reason: 'metadata must contain at most 20 entries' });
      } else {
        for (const [key, value] of entries) {
          if (key.length > 64) {
            errors.push({ field: `metadata.${key}`, reason: 'metadata keys must be at most 64 characters' });
          }
          if (typeof value !== 'string') {
            errors.push({ field: `metadata.${key}`, reason: 'metadata values must be strings' });
          } else if (value.length > 1_000) {
            errors.push({ field: `metadata.${key}`, reason: 'metadata values must be at most 1,000 characters' });
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    payload: {
      description: obj.description as string,
      context: obj.context as string,
      toolConstraints: obj.toolConstraints as string[],
      contextBoundaries: obj.contextBoundaries as string[],
      ...(obj.maxTurns !== undefined && { maxTurns: obj.maxTurns as number }),
      ...(obj.systemPrompt !== undefined && { systemPrompt: obj.systemPrompt as string }),
      ...(obj.metadata !== undefined && { metadata: obj.metadata as Record<string, string> }),
    },
  };
}
