#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "用法: scripts/verify-restore.sh backups/autotest-时间.dump" >&2
  exit 1
fi

count_table() {
  database="$1"
  table="$2"
  docker compose exec -T postgres sh -c "psql -U \"\$POSTGRES_USER\" -d \"$database\" -tAc 'SELECT count(*) FROM \"$table\"'"
}

docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS autotest_restore;" -c "CREATE DATABASE autotest_restore;"'
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d autotest_restore --no-owner' < "$file"

failed=0
for table in User Project TestCase TestRequest TestRun; do
  source_count="$(count_table "${POSTGRES_DB:-autotest}" "$table" | tr -d '[:space:]')"
  restore_count="$(count_table "autotest_restore" "$table" | tr -d '[:space:]')"
  echo "$table 当前=$source_count 恢复库=$restore_count"
  if [ "$source_count" != "$restore_count" ]; then
    failed=1
  fi
done

docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS autotest_restore;"'

if [ "$failed" -ne 0 ]; then
  echo "恢复验证失败：行数不一致" >&2
  exit 1
fi
echo "恢复验证通过。建议再人工确认一条你认识的项目记录已经出现在恢复结果中。"
