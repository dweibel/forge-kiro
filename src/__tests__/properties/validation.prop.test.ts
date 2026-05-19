// Feature: forge-execution-bridge, Property 1: Payload validation correctly discriminates valid from invalid inputs

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { validatePayload } from '../../validation.js';

// ─── Generators ──────────────────────────────────────────────────────────────

/** Generate a non-empty string within [minLen, maxLen] */
function boundedString(minLen: number, maxLen: number) {
  return fc.integer({ min: minLen, max: maxLen }).chain((len) =>
    fc.string({ minLength: len, maxLength: len }).filter((s) => s.length === len)
  );
}

/** Generate a valid metadata object (0–20 entries, keys ≤64 chars, values ≤1000 chars) */
const validMetadata = fc
  .integer({ min: 0, max: 20 })
  .chain((count) =>
    fc.tuple(
      fc.array(fc.string({ minLength: 1, maxLength: 64 }), { minLength: count, maxLength: count }),
      fc.array(fc.string({ minLength: 0, maxLength: 1000 }), { minLength: count, maxLength: count })
    )
  )
  .map(([keys, values]) => {
    const meta: Record<string, string> = {};
    for (let i = 0; i < keys.length; i++) {
      meta[keys[i]] = values[i];
    }
    return meta;
  });

/** Generate a fully valid payload */
const validPayloadArb = fc.record({
  description: fc.string({ minLength: 1, maxLength: 200 }), // keep short for perf, still valid
  context: fc.string({ minLength: 1, maxLength: 200 }),
  toolConstraints: fc.array(fc.string({ minLength: 1, maxLength: 50 }), { minLength: 1, maxLength: 50 }),
  contextBoundaries: fc.array(fc.string({ minLength: 1, maxLength: 50 }), { minLength: 0, maxLength: 100 }),
  maxTurns: fc.option(fc.integer({ min: 1, max: 200 }), { nil: undefined }),
  systemPrompt: fc.option(fc.string({ minLength: 0, maxLength: 200 }), { nil: undefined }),
  metadata: fc.option(validMetadata, { nil: undefined }),
});

// ─── Properties ──────────────────────────────────────────────────────────────

describe('validatePayload — property-based tests', () => {
  it('Property 1: any valid payload is accepted', () => {
    fc.assert(
      fc.property(validPayloadArb, (payload) => {
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(true);
        if (result.valid) {
          expect(result.payload).toBeDefined();
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Property 2: empty or oversized description is rejected with field "description"', () => {
    const oversizedDesc = 'x'.repeat(100_001);
    const invalidDescription = fc.oneof(
      fc.constant(''), // empty
      fc.constant(oversizedDesc) // too long
    );

    fc.assert(
      fc.property(validPayloadArb, invalidDescription, (base, badDesc) => {
        const payload = { ...base, description: badDesc };
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const fields = result.errors.map((e) => e.field);
          expect(fields).toContain('description');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Property 3: empty or oversized context is rejected with field "context"', () => {
    const oversizedCtx = 'x'.repeat(500_001);
    const invalidContext = fc.oneof(
      fc.constant(''), // empty
      fc.constant(oversizedCtx) // too long
    );

    fc.assert(
      fc.property(validPayloadArb, invalidContext, (base, badCtx) => {
        const payload = { ...base, context: badCtx };
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const fields = result.errors.map((e) => e.field);
          expect(fields).toContain('context');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Property 4: empty or oversized toolConstraints is rejected', () => {
    const invalidToolConstraints = fc.oneof(
      fc.constant([] as string[]), // empty
      fc.array(fc.string({ minLength: 1, maxLength: 10 }), { minLength: 51, maxLength: 55 }) // >50 items
    );

    fc.assert(
      fc.property(validPayloadArb, invalidToolConstraints, (base, badTools) => {
        const payload = { ...base, toolConstraints: badTools };
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const fields = result.errors.map((e) => e.field);
          expect(fields).toContain('toolConstraints');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Property 5: contextBoundaries with >100 items is rejected', () => {
    const oversizedBoundaries = fc.array(
      fc.string({ minLength: 1, maxLength: 10 }),
      { minLength: 101, maxLength: 105 }
    );

    fc.assert(
      fc.property(validPayloadArb, oversizedBoundaries, (base, badBounds) => {
        const payload = { ...base, contextBoundaries: badBounds };
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const fields = result.errors.map((e) => e.field);
          expect(fields).toContain('contextBoundaries');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Property 6: maxTurns outside 1–200 is rejected', () => {
    const invalidMaxTurns = fc.oneof(
      fc.integer({ min: -1000, max: 0 }), // below range
      fc.integer({ min: 201, max: 10000 }) // above range
    );

    fc.assert(
      fc.property(validPayloadArb, invalidMaxTurns, (base, badTurns) => {
        const payload = { ...base, maxTurns: badTurns };
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const fields = result.errors.map((e) => e.field);
          expect(fields).toContain('maxTurns');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Property 7: systemPrompt >50,000 chars is rejected', () => {
    const oversizedPrompt = fc.constant('x'.repeat(50_001));

    fc.assert(
      fc.property(validPayloadArb, oversizedPrompt, (base, badPrompt) => {
        const payload = { ...base, systemPrompt: badPrompt };
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const fields = result.errors.map((e) => e.field);
          expect(fields).toContain('systemPrompt');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Property 8: metadata with >20 entries is rejected', () => {
    // Generate metadata with 21–25 entries
    const oversizedMetadata = fc
      .integer({ min: 21, max: 25 })
      .chain((count) =>
        fc.tuple(
          fc.array(fc.string({ minLength: 1, maxLength: 20 }), { minLength: count, maxLength: count }),
          fc.array(fc.string({ minLength: 1, maxLength: 50 }), { minLength: count, maxLength: count })
        )
      )
      .map(([keys, values]) => {
        const meta: Record<string, string> = {};
        for (let i = 0; i < keys.length; i++) {
          // Ensure unique keys by appending index
          meta[`${keys[i]}_${i}`] = values[i];
        }
        return meta;
      })
      .filter((meta) => Object.keys(meta).length > 20);

    fc.assert(
      fc.property(validPayloadArb, oversizedMetadata, (base, badMeta) => {
        const payload = { ...base, metadata: badMeta };
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(false);
        if (!result.valid) {
          const fields = result.errors.map((e) => e.field);
          expect(fields).toContain('metadata');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Property 9: valid payloads are returned unchanged in the result', () => {
    fc.assert(
      fc.property(validPayloadArb, (payload) => {
        const cleaned = Object.fromEntries(
          Object.entries(payload).filter(([, v]) => v !== undefined)
        );
        const result = validatePayload(cleaned);
        expect(result.valid).toBe(true);
        if (result.valid) {
          expect(result.payload.description).toBe(payload.description);
          expect(result.payload.context).toBe(payload.context);
          expect(result.payload.toolConstraints).toEqual(payload.toolConstraints);
          expect(result.payload.contextBoundaries).toEqual(payload.contextBoundaries);
          if (payload.maxTurns !== undefined) {
            expect(result.payload.maxTurns).toBe(payload.maxTurns);
          } else {
            expect(result.payload.maxTurns).toBeUndefined();
          }
          if (payload.systemPrompt !== undefined) {
            expect(result.payload.systemPrompt).toBe(payload.systemPrompt);
          } else {
            expect(result.payload.systemPrompt).toBeUndefined();
          }
          if (payload.metadata !== undefined) {
            expect(result.payload.metadata).toEqual(payload.metadata);
          } else {
            expect(result.payload.metadata).toBeUndefined();
          }
        }
      }),
      { numRuns: 100 }
    );
  });
});
