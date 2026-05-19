#!/bin/bash
# test-output.sh — Verify GET /tasks/{id}/output returns buffered events
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

# Submit a task
RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d '{"description":"Output test task","context":"Testing output endpoint","toolConstraints":["Bash"],"contextBoundaries":["/workspace"]}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "201" ]; then
  echo "FAIL: Could not submit task, got HTTP $HTTP_CODE"
  echo "$BODY"
  exit 1
fi

TASK_ID=$(echo "$BODY" | jq -r '.taskId')
echo "Submitted task: $TASK_ID"

# Wait briefly for some events to be generated
sleep 2

# Get output
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks/$TASK_ID/output" \
  -H "Authorization: Bearer $FORGE_API_KEY")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "200" ]; then
  echo "FAIL: Expected 200 for output, got $HTTP_CODE"
  echo "$BODY"
  exit 1
fi

# Verify response shape
EVENTS=$(echo "$BODY" | jq -r '.events')
if [ "$EVENTS" = "null" ]; then
  echo "FAIL: Response missing 'events' field"
  echo "$BODY"
  exit 1
fi

TOTAL=$(echo "$BODY" | jq -r '.totalEvents')
if [ "$TOTAL" = "null" ]; then
  echo "FAIL: Response missing 'totalEvents' field"
  echo "$BODY"
  exit 1
fi

echo "PASS: Output endpoint returns events (totalEvents=$TOTAL) for task $TASK_ID"
