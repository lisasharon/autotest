#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "用法: scripts/restore.sh backups/autotest-时间.dump" >&2
  exit 1
fi
echo "将用 $file 覆盖当前数据库。建议先再做一份备份。"
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$file"
echo "恢复完成。请登录平台核对项目和最近一次执行记录。"
