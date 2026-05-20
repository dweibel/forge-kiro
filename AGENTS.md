# Forge

Node.js/TypeScript service that exposes an HTTP API for agentic task execution with streaming output. Implements a multi-turn tool-use loop (read/write files, bash) to complete coding tasks autonomously via OpenRouter.

## Ecosystem Context

See `foundry-core/docs/ECOSYSTEM.md` for the full system architecture and component relationships.

## Key Facts

- **Language:** TypeScript (Node.js)
- **Port:** 3100
- **API:** REST + SSE streaming (`/tasks`, `/tasks/{id}/status`, `/tasks/{id}/output`, `/health`)
- **Auth:** API key (`FORGE_API_KEY`)
- **Deploy target:** OCI ARM64 container
- **Build:** `npm run build`
- **Test:** `npx vitest --run`

## Task Lifecycle

`accepted` → `running` → `completed` | `failed`

- Concurrency capped at 1–10 (default 3, via `FORGE_MAX_CONCURRENT`)
- Output retained 60 minutes after completion

## Memory Boundaries

Forge owns only execution-level memory (tool patterns, error frequencies). It does **not** access Hermes strategic memory or Foundry Core session state.

## Documentation

- [docs/](docs/) — internal documentation
