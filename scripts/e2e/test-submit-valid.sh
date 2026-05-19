#!/bin/bash
# test-submit-valid.sh — Verify valid task submission returns 201 with taskId
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d '{"description":"Write hello world","context":"Node.js project","toolConstraints":["Bash","Write"],"contextBoundaries":["/workspace"]}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "201" ]; then
  echo "FAIL: Expected 201, got $HTTP_CODE"
  echo "$BODY"
  exit 1
fi

TASK_ID=$(echo "$BODY" | jq -r '.taskId')
if [ -z "$TASK_ID" ] || [ "$TASK_ID" = "null" ]; then
  echo "FAIL: Response missing taskId"
  echo "$BODY"
  exit 1
fi

STATUS=$(echo "$BODY" | jq -r '.status')
if [ "$STATUS" != "accepted" ]; then
  echo "FAIL: Expected status 'accepted', got '$STATUS'"
  echo "$BODY"
  exit 1
fi

STREAM_URL=$(echo "$BODY" | jq -r '.streamUrl')
if [ -z "$STREAM_URL" ] || [ "$STREAM_URL" = "null" ]; then
  echo "FAIL: Response missing streamUrl"
  echo "$BODY"
  exit 1
fi

echo "PASS: Task submitted successfully (taskId=$TASK_ID)"
