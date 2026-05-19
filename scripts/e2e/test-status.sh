#!/bin/bash
# test-status.sh — Verify GET /tasks/{id}/status returns lifecycle transitions
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

# Submit a task
RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d '{"description":"Status test task","context":"Testing status endpoint","toolConstraints":["Bash"],"contextBoundaries":["/workspace"]}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "201" ]; then
  echo "FAIL: Could not submit task, got HTTP $HTTP_CODE"
  echo "$BODY"
  exit 1
fi

TASK_ID=$(echo "$BODY" | jq -r '.taskId')
echo "Submitted task: $TASK_ID"

# Check status immediately — should be accepted or running
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks/$TASK_ID/status" \
  -H "Authorization: Bearer $FORGE_API_KEY")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "200" ]; then
  echo "FAIL: Expected 200 for status, got $HTTP_CODE"
  echo "$BODY"
  exit 1
fi

STATUS=$(echo "$BODY" | jq -r '.status')
if [ "$STATUS" != "accepted" ] && [ "$STATUS" != "running" ] && [ "$STATUS" != "completed" ] && [ "$STATUS" != "failed" ]; then
  echo "FAIL: Unexpected status '$STATUS'"
  echo "$BODY"
  exit 1
fi

RETURNED_ID=$(echo "$BODY" | jq -r '.taskId')
if [ "$RETURNED_ID" != "$TASK_ID" ]; then
  echo "FAIL: Status response taskId mismatch (expected $TASK_ID, got $RETURNED_ID)"
  exit 1
fi

echo "PASS: Status endpoint returns valid status '$STATUS' for task $TASK_ID"
