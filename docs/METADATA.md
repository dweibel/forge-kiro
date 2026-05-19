# Task Metadata Convention

Forge accepts an optional `metadata` field on task payloads (`POST /tasks`). This document defines the standardized keys that callers (Foundry Core, Hermes) should include for log organization and traceability.

## Standardized Keys

| Key | Type | Required | Source | Purpose |
|-----|------|----------|--------|---------|
| `projectId` | string | Recommended | Foundry Core Project.ID | Groups tasks by software project |
| `sessionId` | string | Optional | Foundry Core elicitation session ID | Links tasks to the elicitation session that produced them |
| `caller` | string | Recommended | `"foundry-core"` or `"hermes"` | Identifies which orchestrator dispatched the task |
| `taskRef` | string | Recommended | Foundry Core Task.ID | Maps back to the Kanban task record |
| `storyTitle` | string | Optional | Task.Title from Foundry Core | Human-readable label for log browsing |

## Key Descriptions

### `projectId`

The Foundry organizes work around Projects. Every task belongs to a project. This is the primary grouping dimension — use it to query "show me all execution logs for project X."

### `sessionId`

Elicitation sessions in Foundry Core produce tasks. Linking execution logs back to the originating session enables end-to-end tracing from requirements through to execution.

### `caller`

Both Hermes and Foundry Core can dispatch tasks to Forge. This field identifies the orchestrator that submitted the task, enabling per-caller analytics and debugging.

### `taskRef`

Foundry Core's Task.ID is the canonical identifier in the Kanban state machine (`TODO` → `AGENT_RUNNING` → `PR_READY`). Use this to correlate Forge execution logs with Kanban board state.

### `storyTitle`

A short human-readable label (e.g., "Add pagination to /users endpoint") for scanning logs without looking up IDs.

## Example Payload

```json
{
  "description": "Implement user authentication with JWT tokens",
  "context": "Node.js Express app, PostgreSQL database...",
  "toolConstraints": ["Read", "Write", "Bash"],
  "contextBoundaries": ["/workspace/myapp"],
  "metadata": {
    "projectId": "proj-abc-123",
    "sessionId": "sess-456",
    "caller": "foundry-core",
    "taskRef": "task-789",
    "storyTitle": "Add JWT authentication"
  }
}
```

## Log Entry Format

When metadata includes `projectId`, `caller`, or `sessionId`, these fields are included in the execution log entries alongside the standard fields (`taskId`, `timestamp`, `toolName`, `durationMs`, `outcome`). This enables filtering logs by project or caller:

```bash
# Find all log entries for a specific project
grep '"projectId":"proj-abc-123"' /data/forge/execution.log

# Find all entries from Hermes
grep '"caller":"hermes"' /data/forge/execution.log

# Find entries for a specific Kanban task
grep '"taskRef":"task-789"' /data/forge/execution.log
```

## Constraints

Per the TaskPayload schema:
- Maximum 20 metadata entries
- Keys: maximum 64 characters
- Values: maximum 1,000 characters
- All values must be strings
