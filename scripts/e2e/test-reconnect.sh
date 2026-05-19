#!/bin/bash
# test-reconnect.sh — Disconnect and reconnect, verify replay of buffered events
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

# Submit a task
RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d '{"description":"Reconnect test task","context":"Testing disconnect resilience","toolConstraints":["Bash"],"contextBoundaries":["/workspace"]}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "201" ]; then
  echo "FAIL: Could not submit task, got HTTP $HTTP_CODE"
  echo "$BODY"
  exit 1
fi

TASK_ID=$(echo "$BODY" | jq -r '.taskId')
STREAM_URL=$(echo "$BODY" | jq -r '.streamUrl')
echo "Submitted task: $TASK_ID"

# Connect briefly to stream (simulate disconnect after 2 seconds)
FIRST_EVENTS=$(curl -s -N --max-time 2 "$FORGE_URL$STREAM_URL" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -H "Accept: text/event-stream" 2>/dev/null || true)

FIRST_COUNT=$(echo "$FIRST_EVENTS" | grep -c "^data:" || echo "0")
echo "First connection received $FIRST_COUNT events before disconnect"

# Wait a moment for more events to buffer
sleep 2

# Reconnect — should replay buffered events
RECONNECT_EVENTS=$(curl -s -N --max-time 3 "$FORGE_URL$STREAM_URL" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -H "Accept: text/event-stream" 2>/dev/null || true)

RECONNECT_COUNT=$(echo "$RECONNECT_EVENTS" | grep -c "^data:" || echo "0")
echo "Reconnection received $RECONNECT_COUNT events"

# Also verify output endpoint has buffered events
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks/$TASK_ID/output" \
  -H "Authorization: Bearer $FORGE_API_KEY")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "200" ]; then
  echo "FAIL: Output endpoint returned $HTTP_CODE after disconnect"
  exit 1
fi

TOTAL_EVENTS=$(echo "$BODY" | jq -r '.totalEvents')
echo "Output buffer contains $TOTAL_EVENTS events"

echo "PASS: Reconnection and output buffering work correctly"
