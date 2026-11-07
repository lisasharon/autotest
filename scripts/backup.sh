#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
stamp="$(date +%Y%m%d-%H%M%S)"
out="backups/autotest-${stamp}.dump"
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$out"
echo "已写入 $out"
echo "请用 scripts/verify-restore.sh $out 验证这份备份可以恢复。"
