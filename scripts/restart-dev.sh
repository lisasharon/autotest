#!/bin/bash
set -euo pipefail
cd /Users/new/Desktop/autotest

echo "[restart] stopping listeners on :3000 ..."
for p in $(lsof -nP -iTCP:3000 -sTCP:LISTEN -t 2>/dev/null || true); do
  echo "[restart] kill $p"
  kill -9 "$p" 2>/dev/null || true
done
# Prefer graceful self-exit if still up
curl -s -X POST http://127.0.0.1:3000/api/dev/shutdown >/dev/null 2>&1 || true
sleep 2

rm -f .next/dev/lock
set -a
# shellcheck disable=SC1091
source .env
set +a

echo "[restart] starting next dev on 0.0.0.0:3000 ..."
exec npx next dev -H 0.0.0.0 -p 3000
