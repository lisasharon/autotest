#!/bin/sh
set -eu

if [ -z "${DATABASE_URL:-}" ] || [ -z "${REDIS_URL:-}" ] || [ -z "${AUTH_SECRET:-}" ]; then
  echo "缺少 DATABASE_URL、REDIS_URL 或 AUTH_SECRET" >&2
  exit 1
fi

case "$AUTH_SECRET" in
  *change-me*|*change_me*|*placeholder*)
    echo "请更换 AUTH_SECRET，不能使用示例占位值" >&2
    exit 1
    ;;
esac

if [ "${#AUTH_SECRET}" -lt 32 ]; then
  echo "AUTH_SECRET 至少需要 32 个字符" >&2
  exit 1
fi

npx prisma migrate deploy
npx tsx scripts/ensure-worker-role.ts
exec npx next start -H 0.0.0.0 -p 3000
