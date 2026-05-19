#!/bin/bash
# test-local-setup.sh — Validate the local Forge setup end-to-end
#
# This script:
# 1. Verifies .env exists and has required keys
# 2. Starts Forge in the background
# 3. Waits for health endpoint
# 4. Runs smoke tests (health, auth, submit)
# 5. Submits a real task to validate OpenRouter integration
# 6. Polls for task completion
# 7. Cleans up
#
# Usage:
#   bash scripts/e2e/test-local-setup.sh
#
# Prerequisites:
#   - .env file with FORGE_API_KEY and OPENROUTER_API_KEY
#   - npm install completed
#   - jq installed

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
FORGE_PORT="${FORGE_PORT:-3100}"
FORGE_URL="http://localhost:$FORGE_PORT"
FORGE_PID=""
PASS_COUNT=0
FAIL_COUNT=0

# ─── Helpers ──────────────────────────────────────────────────────────────────

pass() {
  PASS_COUNT=$((PASS_COUNT + 1))
  echo "  ✓ $1"
}

fail() {
  FAIL_COUNT=$((FAIL_COUNT + 1))
  echo "  ✗ $1"
  if [ -n "${2:-}" ]; then
    echo "    $2"
  fi
}

cleanup() {
  if [ -n "$FORGE_PID" ] && kill -0 "$FORGE_PID" 2>/dev/null; then
    echo ""
    echo "Stopping Forge (PID $FORGE_PID)..."
    kill "$FORGE_PID" 2>/dev/null
    wait "$FORGE_PID" 2>/dev/null || true
  fi
  # Clean up temp execution log
  rm -f "$PROJECT_DIR/execution.log" 2>/dev/null
}

trap cleanup EXIT

# ─── Pre-flight: Check .env ───────────────────────────────────────────────────

echo "=== Pre-flight Checks ==="

if [ ! -f "$PROJECT_DIR/.env" ]; then
  echo "ERROR: .env file not found at $PROJECT_DIR/.env"
  echo "Run: cp .env.example .env  and fill in the values"
  exit 1
fi

# Source .env to get the API key for test requests (strip Windows \r)
set -a
eval "$(sed 's/\r$//' "$PROJECT_DIR/.env")"
set +a

if [ -z "${FORGE_API_KEY:-}" ]; then
  fail "FORGE_API_KEY not set in .env"
  exit 1
fi
pass "FORGE_API_KEY present"

if [ -z "${OPENROUTER_API_KEY:-}" ]; then
  fail "OPENROUTER_API_KEY not set in .env"
  exit 1
fi
pass "OPENROUTER_API_KEY present"

if [ -z "${OPENROUTER_MODEL:-}" ]; then
  fail "OPENROUTER_MODEL not set in .env"
  exit 1
fi
pass "OPENROUTER_MODEL set to: $OPENROUTER_MODEL"

if ! command -v jq &>/dev/null; then
  echo "ERROR: jq is required but not installed"
  exit 1
fi
pass "jq available"

echo ""

# ─── Start Forge ─────────────────────────────────────────────────────────────

echo "=== Starting Forge ==="
echo "Port: $FORGE_PORT"

npx tsx "$PROJECT_DIR/src/index.ts" &
FORGE_PID=$!

# Wait for health endpoint (max 15 seconds)
echo "Waiting for Forge to be ready..."
READY=false
for i in $(seq 1 30); do
  if curl -sf "$FORGE_URL/health" >/dev/null 2>&1; then
    READY=true
    break
  fi
  sleep 0.5
done

if [ "$READY" != "true" ]; then
  echo "ERROR: Forge did not start within 15 seconds"
  exit 1
fi
pass "Forge started and healthy"
echo ""

# ─── Test 1: Health Endpoint ──────────────────────────────────────────────────

echo "=== Test: Health Endpoint ==="

HEALTH=$(curl -sf "$FORGE_URL/health")
HEALTH_STATUS=$(echo "$HEALTH" | jq -r '.status')
HEALTH_VERSION=$(echo "$HEALTH" | jq -r '.version')
HEALTH_SLOTS=$(echo "$HEALTH" | jq -r '.availableSlots')

if [ "$HEALTH_STATUS" = "healthy" ]; then
  pass "Status: healthy"
else
  fail "Expected status 'healthy', got '$HEALTH_STATUS'"
fi

if [ "$HEALTH_VERSION" = "0.1.0" ]; then
  pass "Version: 0.1.0"
else
  fail "Expected version '0.1.0', got '$HEALTH_VERSION'"
fi

if [ "$HEALTH_SLOTS" -gt 0 ]; then
  pass "Available slots: $HEALTH_SLOTS"
else
  fail "Expected available slots > 0, got '$HEALTH_SLOTS'"
fi
echo ""

# ─── Test 2: Auth Rejection ───────────────────────────────────────────────────

echo "=== Test: Auth Rejection ==="

HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -d '{"description":"test","context":"test","toolConstraints":["bash"],"contextBoundaries":["/tmp"]}')

if [ "$HTTP_CODE" = "401" ]; then
  pass "No auth → 401"
else
  fail "Expected 401 without auth, got $HTTP_CODE"
fi

HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer wrong-key" \
  -d '{"description":"test","context":"test","toolConstraints":["bash"],"contextBoundaries":["/tmp"]}')

if [ "$HTTP_CODE" = "401" ]; then
  pass "Wrong key → 401"
else
  fail "Expected 401 with wrong key, got $HTTP_CODE"
fi
echo ""

# ─── Test 3: Validation Rejection ─────────────────────────────────────────────

echo "=== Test: Payload Validation ==="

RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d '{"context":"missing description"}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
if [ "$HTTP_CODE" = "400" ]; then
  pass "Missing required fields → 400"
else
  fail "Expected 400 for invalid payload, got $HTTP_CODE"
fi
echo ""

# ─── Test 4: Task Submission (Dry Run — No Real LLM) ─────────────────────────

echo "=== Test: Task Submission ==="

RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d '{
    "description": "List the files in the current directory",
    "context": "This is a test task. Use list_directory on the current directory and then call task_complete.",
    "toolConstraints": ["list_directory", "task_complete"],
    "contextBoundaries": ["/tmp"]
  }')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" = "201" ]; then
  pass "Task submitted → 201"
else
  fail "Expected 201, got $HTTP_CODE" "$BODY"
  echo ""
  echo "=== Results ==="
  echo "Passed: $PASS_COUNT"
  echo "Failed: $FAIL_COUNT"
  exit 1
fi

TASK_ID=$(echo "$BODY" | jq -r '.taskId')
if [ -n "$TASK_ID" ] && [ "$TASK_ID" != "null" ]; then
  pass "Got taskId: $TASK_ID"
else
  fail "No taskId in response"
fi
echo ""

# ─── Test 5: Poll for Task Completion (OpenRouter Integration) ────────────────

echo "=== Test: OpenRouter Integration (polling for completion) ==="
echo "  Model: $OPENROUTER_MODEL"
echo "  This calls the real OpenRouter API..."

MAX_POLL=60  # 60 seconds max
POLL_INTERVAL=2
ELAPSED=0
FINAL_STATUS=""

while [ $ELAPSED -lt $MAX_POLL ]; do
  STATUS_RESPONSE=$(curl -sf "$FORGE_URL/tasks/$TASK_ID/status" \
    -H "Authorization: Bearer $FORGE_API_KEY" 2>/dev/null || echo '{}')

  CURRENT_STATUS=$(echo "$STATUS_RESPONSE" | jq -r '.status // "unknown"')

  if [ "$CURRENT_STATUS" = "completed" ] || [ "$CURRENT_STATUS" = "failed" ]; then
    FINAL_STATUS="$CURRENT_STATUS"
    break
  fi

  sleep $POLL_INTERVAL
  ELAPSED=$((ELAPSED + POLL_INTERVAL))
  echo "  ... status: $CURRENT_STATUS (${ELAPSED}s)"
done

if [ "$FINAL_STATUS" = "completed" ]; then
  pass "Task completed successfully"

  # Check the result summary
  RESULT_SUMMARY=$(echo "$STATUS_RESPONSE" | jq -r '.result.summary // "none"')
  TOOL_CALLS=$(echo "$STATUS_RESPONSE" | jq -r '.result.totalToolCalls // 0')
  DURATION=$(echo "$STATUS_RESPONSE" | jq -r '.result.durationMs // 0')

  echo "    Summary: $RESULT_SUMMARY"
  echo "    Tool calls: $TOOL_CALLS"
  echo "    Duration: ${DURATION}ms"

elif [ "$FINAL_STATUS" = "failed" ]; then
  ERROR_CAT=$(echo "$STATUS_RESPONSE" | jq -r '.error.category // "unknown"')
  ERROR_MSG=$(echo "$STATUS_RESPONSE" | jq -r '.error.message // "no message"')
  fail "Task failed: [$ERROR_CAT] $ERROR_MSG"
else
  fail "Task did not complete within ${MAX_POLL}s (last status: $CURRENT_STATUS)"
fi
echo ""

# ─── Test 6: Output Buffer ───────────────────────────────────────────────────

echo "=== Test: Output Buffer ==="

OUTPUT_RESPONSE=$(curl -sf "$FORGE_URL/tasks/$TASK_ID/output" \
  -H "Authorization: Bearer $FORGE_API_KEY" 2>/dev/null || echo '{}')

TOTAL_EVENTS=$(echo "$OUTPUT_RESPONSE" | jq -r '.totalEvents // 0')

if [ "$TOTAL_EVENTS" -gt 0 ]; then
  pass "Output buffer has $TOTAL_EVENTS events"

  # Check for expected event types
  HAS_PROGRESS=$(echo "$OUTPUT_RESPONSE" | jq '[.events[] | select(.type == "progress")] | length')
  HAS_TOOL_CALL=$(echo "$OUTPUT_RESPONSE" | jq '[.events[] | select(.type == "tool_call")] | length')

  if [ "$HAS_PROGRESS" -gt 0 ]; then
    pass "Contains progress events ($HAS_PROGRESS)"
  else
    fail "No progress events in output"
  fi

  if [ "$HAS_TOOL_CALL" -gt 0 ]; then
    pass "Contains tool_call events ($HAS_TOOL_CALL)"
  else
    fail "No tool_call events in output (LLM may not have used tools)"
  fi
else
  fail "Output buffer is empty"
fi
echo ""

# ─── Summary ──────────────────────────────────────────────────────────────────

echo "=== Results ==="
echo "Passed: $PASS_COUNT"
echo "Failed: $FAIL_COUNT"
echo "Total:  $((PASS_COUNT + FAIL_COUNT))"
echo ""

if [ "$FAIL_COUNT" -gt 0 ]; then
  echo "SOME TESTS FAILED"
  exit 1
fi

echo "ALL TESTS PASSED ✓"
echo "Local Forge setup is working correctly with OpenRouter."
