#!/bin/bash
# test-health.sh — Verify GET /health returns 200 with correct JSON shape, no auth required
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"

RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/health")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "200" ]; then
  echo "FAIL: Expected 200, got $HTTP_CODE"
  echo "$BODY"
  exit 1
fi

# Verify JSON shape has required fields
for FIELD in status version runningTasks availableSlots uptime; do
  if ! echo "$BODY" | jq -e ".$FIELD" > /dev/null 2>&1; then
    echo "FAIL: Response missing field '$FIELD'"
    echo "$BODY"
    exit 1
  fi
done

echo "PASS: Health endpoint returns 200 with correct shape"
