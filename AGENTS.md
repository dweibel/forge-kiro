# AGENTS.md

Forge is a standalone Node.js/TypeScript service that exposes an HTTP API for agentic task execution with streaming output. It uses OpenRouter's OpenAI-compatible API for LLM inference and implements a multi-turn tool-use loop (read files, write files, run bash commands) to complete coding tasks autonomously. It serves as the shared execution bridge for **The Foundry** — accepting task payloads from multiple orchestrators and streaming real-time execution events back to callers via Server-Sent Events (SSE).

## The Foundry Ecosystem

| Component | Role | Repository |
|---|---|---|
| **Hermes** | Autonomous orchestrator — routing, strategic memory, lesson derivation | `hermes-infra` |
| **Forge** | OpenRouter-powered coding agent execution bridge — accepts task payloads, streams results | `forge` |
| **Foundry Core** | Go orchestrator — elicitation engine, task state machine, web UI | `foundry-core` |

## Architecture

```mermaid
graph TD
    Hermes[Hermes Orchestrator] -->|task delegation + streaming| Forge[Forge]
    FoundryCore[Foundry Core] -->|task dispatch + streaming| Forge
    Forge --> OpenRouter[OpenRouter API]
    OpenRouter --> LLM[LLM - configurable model]
    Forge -->|tool execution| Repo[Target Repository]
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

- **Claude Worker** — An agentic execution loop instantiated per task. Each worker calls OpenRouter with tool definitions, executes tool calls locally, and loops until the task is complete or max turns are reached.
- **Tool Constraints** — Per-task specification of which tools the worker may invoke (read_file, write_file, bash, list_directory, search_files, task_complete).
- **Context Boundaries** — Per-task specification of which files/directories the worker may access (first boundary becomes the working directory).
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
| `OPENROUTER_API_KEY` | OpenRouter API key for LLM inference |
| `OPENROUTER_MODEL` | Model identifier (default: `anthropic/claude-sonnet-4`) |
| `OPENROUTER_BASE_URL` | OpenRouter base URL (default: `https://openrouter.ai/api/v1`) |
| `OPENROUTER_MAX_TOKENS` | Max tokens per LLM response (default: 16384) |
| `FORGE_PORT` | Listen port (default: 3100) |
| `FORGE_MAX_CONCURRENT` | Max concurrent tasks (default: 3, range 1–10) |
| `FORGE_LOG_PATH` | Execution log file path (default: `/data/forge/execution.log`) |

### Container

- Target platform: `linux/arm64`
- Must be ready to accept requests within 30 seconds of start.
- Exits with non-zero code if required env vars are missing.
- Loads `.env` file via dotenv if present (for local dev); in production, inject env vars directly.

## Memory Boundaries

Forge owns only execution-level memory (tool patterns, error frequencies). It does **not** access Hermes strategic memory or Foundry Core session state. Callers derive their own lessons from the streamed execution events and result summaries Forge provides.
