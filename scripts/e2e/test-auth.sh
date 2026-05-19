#!/bin/bash
# test-auth.sh — Verify 401 without key, 200 with valid key
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

# Test: request without auth header should return 401
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks" \
  -X POST \
  -H "Content-Type: application/json" \
  -d '{"description":"test","context":"test","toolConstraints":["Bash"],"contextBoundaries":[]}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)

if [ "$HTTP_CODE" != "401" ]; then
  echo "FAIL: Expected 401 without auth, got $HTTP_CODE"
  exit 1
fi

echo "PASS: Request without auth returns 401"

# Test: request with invalid key should return 401
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks" \
  -X POST \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer invalid-key-12345" \
  -d '{"description":"test","context":"test","toolConstraints":["Bash"],"contextBoundaries":[]}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)

if [ "$HTTP_CODE" != "401" ]; then
  echo "FAIL: Expected 401 with invalid key, got $HTTP_CODE"
  exit 1
fi

echo "PASS: Request with invalid key returns 401"

# Test: request with valid key should not return 401
RESPONSE=$(curl -s -w "\n%{http_code}" "$FORGE_URL/tasks" \
  -X POST \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d '{"description":"test","context":"test","toolConstraints":["Bash"],"contextBoundaries":[]}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)

if [ "$HTTP_CODE" = "401" ]; then
  echo "FAIL: Valid key still returned 401"
  exit 1
fi

echo "PASS: Request with valid key is authenticated (HTTP $HTTP_CODE)"
