# AGENTS.md

Forge is a standalone Node.js/TypeScript service that wraps the Claude Code SDK and exposes an HTTP API for task execution with streaming output. It serves as the shared execution bridge for **The Foundry** — accepting task payloads from multiple orchestrators, instantiating headless Claude Code sessions with per-task tool constraints, and streaming real-time execution events back to callers via Server-Sent Events (SSE).

## The Foundry Ecosystem

| Component | Role | Repository |
|---|---|---|
| **Hermes** | Autonomous orchestrator — routing, strategic memory, lesson derivation | `hermes-infra` |
| **Forge** | Claude Code SDK execution bridge — accepts task payloads, streams results | `forge` |
| **Foundry Core** | Go orchestrator — elicitation engine, task state machine, web UI | `foundry-core` |

## Architecture

```mermaid
graph TD
    Hermes[Hermes Orchestrator] -->|task delegation + streaming| Forge[Forge]
    FoundryCore[Foundry Core] -->|task dispatch + streaming| Forge
    Forge --> ClaudeSDK[Claude Code SDK]
    ClaudeSDK --> Repo[Target Repository]
    Forge -->|result summary| Hermes
    Forge -->|result summary| FoundryCore
```

## API Surface

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/health` | GET | None | Service availability and running task count |
| `/tasks` | POST | API key | Submit a task payload for execution |
| `/tasks/{id}/status` | GET | API key | Query current task lifecycle status |
| `/tasks/{id}/output` | GET | API key | Retrieve buffered execution events |

Task submission returns a `Task_ID` and opens an SSE stream for real-time execution events (tool calls, stdout/stderr, progress, terminal result).

## Key Concepts

- **Claude Worker** — A headless Claude Code SDK session instantiated per task. Each worker is isolated with its own tool permissions and context boundaries.
- **Tool Constraints** — Per-task specification of which SDK tools the worker may invoke.
- **Context Boundaries** — Per-task specification of which files/directories the worker may access.
- **Output Buffer** — Execution events are buffered so callers can reconnect after a dropped connection without losing data.
- **Execution Log** — Local JSON-lines file recording tool call patterns, success/failure rates, and error frequencies.

## Task Lifecycle

`accepted` → `running` → `completed` | `failed`

- Tasks are stateless between executions (no shared history across tasks).
- Completed/failed task output is retained for 60 minutes before eviction.
- Concurrency is capped (default 3, configurable 1–10 via environment variable).

## Deployment

Forge deploys as a container on the OCI ARM64 instance alongside Hermes.

### Required Environment Variables

| Variable | Purpose |
|---|---|
| `FORGE_API_KEY` | Shared secret for caller authentication |
| `ANTHROPIC_API_KEY` | Claude Code SDK authentication |
| `FORGE_PORT` | Listen port (default: 3100) |
| `FORGE_MAX_CONCURRENT` | Max concurrent tasks (default: 3, range 1–10) |

### Container

- Target platform: `linux/arm64`
- Must be ready to accept requests within 30 seconds of start.
- Exits with non-zero code if required env vars are missing.

## Memory Boundaries

Forge owns only execution-level memory (tool patterns, error frequencies). It does **not** access Hermes strategic memory or Foundry Core session state. Callers derive their own lessons from the streamed execution events and result summaries Forge provides.
