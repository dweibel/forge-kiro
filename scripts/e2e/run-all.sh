#!/bin/bash
# run-all.sh — Run all E2E tests in sequence, reporting pass/fail
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

export FORGE_URL
export FORGE_API_KEY

PASS_COUNT=0
FAIL_COUNT=0
TESTS=(
  "test-health.sh"
  "test-auth.sh"
  "test-submit-valid.sh"
  "test-submit-invalid.sh"
  "test-submit-oversize.sh"
  "test-not-found.sh"
  "test-status.sh"
  "test-output.sh"
  "test-stream.sh"
  "test-reconnect.sh"
  "test-capacity.sh"
)

echo "=== Forge E2E Test Suite ==="
echo "URL: $FORGE_URL"
echo ""

for TEST in "${TESTS[@]}"; do
  echo "--- Running: $TEST ---"
  if bash "$SCRIPT_DIR/$TEST"; then
    PASS_COUNT=$((PASS_COUNT + 1))
  else
    FAIL_COUNT=$((FAIL_COUNT + 1))
    echo "^^^ FAILED: $TEST ^^^"
  fi
  echo ""
done

echo "=== Results ==="
echo "Passed: $PASS_COUNT"
echo "Failed: $FAIL_COUNT"
echo "Total:  $((PASS_COUNT + FAIL_COUNT))"

if [ "$FAIL_COUNT" -gt 0 ]; then
  echo ""
  echo "SOME TESTS FAILED"
  exit 1
fi

echo ""
echo "ALL TESTS PASSED"
