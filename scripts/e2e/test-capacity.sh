#!/bin/bash
# test-capacity.sh — Fill concurrency slots, verify 429 on overflow
set -euo pipefail
FORGE_URL="${FORGE_URL:-http://localhost:3100}"
FORGE_API_KEY="${FORGE_API_KEY:?FORGE_API_KEY required}"

# Get current capacity from health endpoint
HEALTH=$(curl -s "$FORGE_URL/health")
AVAILABLE=$(echo "$HEALTH" | jq -r '.availableSlots')

if [ "$AVAILABLE" = "null" ] || [ -z "$AVAILABLE" ]; then
  echo "FAIL: Could not determine available slots from health endpoint"
  echo "$HEALTH"
  exit 1
fi

echo "Available slots: $AVAILABLE"

# Submit tasks to fill all slots
TASK_IDS=()
for i in $(seq 1 "$AVAILABLE"); do
  RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $FORGE_API_KEY" \
    -d "{\"description\":\"Capacity test task $i\",\"context\":\"Testing concurrency limits\",\"toolConstraints\":[\"Bash\"],\"contextBoundaries\":[\"/workspace\"]}")

  HTTP_CODE=$(echo "$RESPONSE" | tail -1)
  BODY=$(echo "$RESPONSE" | sed '$d')

  if [ "$HTTP_CODE" != "201" ]; then
    echo "FAIL: Could not fill slot $i, got HTTP $HTTP_CODE"
    echo "$BODY"
    exit 1
  fi

  TASK_ID=$(echo "$BODY" | jq -r '.taskId')
  TASK_IDS+=("$TASK_ID")
  echo "Filled slot $i (taskId=$TASK_ID)"
done

# Now submit one more — should get 429
RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$FORGE_URL/tasks" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -d '{"description":"Overflow task","context":"Should be rejected","toolConstraints":["Bash"],"contextBoundaries":["/workspace"]}')

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" != "429" ]; then
  echo "FAIL: Expected 429 at capacity, got $HTTP_CODE"
  echo "$BODY"
  exit 1
fi

echo "PASS: Service returns 429 when at capacity"
