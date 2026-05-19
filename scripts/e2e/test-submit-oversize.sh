#!/bin/bash
# test-submit-oversize.sh — Verify >1MB payload returns 413
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

# Generate a payload larger than 1MB (1,048,576 bytes)
# Create a description field with ~1.1MB of content
LARGE_STRING=$(python3 -c "print('A' * 1100000)" 2>/dev/null || printf '%0.sA' $(seq 1 1100000))

RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d "{\"description\":\"$LARGE_STRING\",\"context\":\"test\",\"toolConstraints\":[\"Bash\"],\"contextBoundaries\":[]}")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "413" ]; then
  echo "FAIL: Expected 413, got $HTTP_CODE"
  echo "$BODY" | head -5
  exit 1
fi

echo "PASS: Oversized payload returns 413"
