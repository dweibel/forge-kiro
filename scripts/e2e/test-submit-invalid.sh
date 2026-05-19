#!/bin/bash
# test-submit-invalid.sh — Verify invalid payloads return 400 with field errors
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

PASS_COUNT=0
FAIL_COUNT=0

run_test() {
  local TEST_NAME="$1"
  local PAYLOAD="$2"
  local EXPECTED_FIELD="$3"

  RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $FORGE_API_KEY" \
    -d "$PAYLOAD")

  HTTP_CODE=$(echo "$RESPONSE" | tail -1)
  BODY=$(echo "$RESPONSE" | sed '$d')

  if [ "$HTTP_CODE" != "400" ]; then
    echo "FAIL [$TEST_NAME]: Expected 400, got $HTTP_CODE"
    echo "$BODY"
    FAIL_COUNT=$((FAIL_COUNT + 1))
    return
  fi

  if [ -n "$EXPECTED_FIELD" ]; then
    if ! echo "$BODY" | grep -qi "$EXPECTED_FIELD"; then
      echo "FAIL [$TEST_NAME]: Response does not mention field '$EXPECTED_FIELD'"
      echo "$BODY"
      FAIL_COUNT=$((FAIL_COUNT + 1))
      return
    fi
  fi

  echo "PASS [$TEST_NAME]: Returns 400 with field error"
  PASS_COUNT=$((PASS_COUNT + 1))
}

# Test: missing description
run_test "missing description" \
  '{"context":"test","toolConstraints":["Bash"],"contextBoundaries":[]}' \
  "description"

# Test: empty description
run_test "empty description" \
  '{"description":"","context":"test","toolConstraints":["Bash"],"contextBoundaries":[]}' \
  "description"

# Test: missing context
run_test "missing context" \
  '{"description":"test","toolConstraints":["Bash"],"contextBoundaries":[]}' \
  "context"

# Test: empty toolConstraints
run_test "empty toolConstraints" \
  '{"description":"test","context":"test","toolConstraints":[],"contextBoundaries":[]}' \
  "toolConstraints"

# Test: missing toolConstraints
run_test "missing toolConstraints" \
  '{"description":"test","context":"test","contextBoundaries":[]}' \
  "toolConstraints"

# Test: invalid maxTurns (0)
run_test "maxTurns too low" \
  '{"description":"test","context":"test","toolConstraints":["Bash"],"contextBoundaries":[],"maxTurns":0}' \
  "maxTurns"

# Test: invalid maxTurns (201)
run_test "maxTurns too high" \
  '{"description":"test","context":"test","toolConstraints":["Bash"],"contextBoundaries":[],"maxTurns":201}' \
  "maxTurns"

echo ""
echo "Results: $PASS_COUNT passed, $FAIL_COUNT failed"

if [ "$FAIL_COUNT" -gt 0 ]; then
  exit 1
fi
