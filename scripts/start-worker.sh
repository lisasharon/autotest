#!/bin/sh
set -eu

if [ -z "${DATABASE_URL:-}" ] || [ -z "${REDIS_URL:-}" ]; then
  echo "缺少 DATABASE_URL 或 REDIS_URL" >&2
  exit 1
fi

if [ -z "${WORKER_DATABASE_URL:-}" ]; then
  echo "警告: 未配置 WORKER_DATABASE_URL，Worker 将使用主数据库账号" >&2
fi

export PROCESS_ROLE=worker
exec npx tsx src/worker/boot.ts
