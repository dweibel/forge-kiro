#!/bin/bash
# test-not-found.sh — Verify non-existent task ID returns 404
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

FAKE_ID="00000000-0000-0000-0000-000000000000"

# Test: GET /tasks/{id}/status for non-existent task
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks/$FAKE_ID/status" \
  -H "Authorization: Bearer $FORGE_API_KEY")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)

if [ "$HTTP_CODE" != "404" ]; then
  echo "FAIL: Expected 404 for status of non-existent task, got $HTTP_CODE"
  exit 1
fi

echo "PASS: GET /tasks/{id}/status returns 404 for non-existent task"

# Test: GET /tasks/{id}/output for non-existent task
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks/$FAKE_ID/output" \
  -H "Authorization: Bearer $FORGE_API_KEY")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)

if [ "$HTTP_CODE" != "404" ]; then
  echo "FAIL: Expected 404 for output of non-existent task, got $HTTP_CODE"
  exit 1
fi

echo "PASS: GET /tasks/{id}/output returns 404 for non-existent task"

# Test: GET /tasks/{id}/stream for non-existent task
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks/$FAKE_ID/stream" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -H "Accept: text/event-stream")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)

if [ "$HTTP_CODE" != "404" ]; then
  echo "FAIL: Expected 404 for stream of non-existent task, got $HTTP_CODE"
  exit 1
fi

echo "PASS: GET /tasks/{id}/stream returns 404 for non-existent task"
