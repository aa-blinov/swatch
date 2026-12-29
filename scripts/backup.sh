#!/usr/bin/env sh
# С согласованным снимком: дамп PostgreSQL + медиа volume, контрольные суммы, latest.json и ротация.
set -eu
BACKUP_ROOT="${BACKUP_ROOT:-backups}"
BACKUP_KEEP="${BACKUP_KEEP:-14}"

# Если запущен сервис backup, выполняем снимок через него (единый формат и без конфликтов прав).
BACKUP_CONTAINER=$(docker compose ps -q backup 2>/dev/null || true)
if [ -n "$BACKUP_CONTAINER" ] && [ "$BACKUP_ROOT" = "backups" ]; then
  docker compose exec -T -e BACKUP_KEEP="$BACKUP_KEEP" backup sh /usr/local/bin/backup-cron.sh --once
  LATEST_NAME=$(sed -n 's/.*"name":"\([^"]*\)".*/\1/p' "$BACKUP_ROOT/latest.json" 2>/dev/null || true)
  echo "Резервная копия: $BACKUP_ROOT/${LATEST_NAME:-latest}"
  exit 0
fi

STAMP=$(date -u +%Y%m%d-%H%M%S)
CREATED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
OUT="$BACKUP_ROOT/swatch-$STAMP"
mkdir -p "$OUT"
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-swatch}" -d "${POSTGRES_DB:-swatch}" -Fc > "$OUT/db.dump"
docker compose exec -T backend tar -cf - -C /data media > "$OUT/media.tar"
(cd "$OUT" && sha256sum db.dump media.tar > SHA256SUMS)
printf '{"name":"swatch-%s","created_at":"%s","path":"%s"}\n' "$STAMP" "$CREATED_AT" "$OUT" > "$BACKUP_ROOT/latest.json.tmp"
mv "$BACKUP_ROOT/latest.json.tmp" "$BACKUP_ROOT/latest.json"

# Ротация старых копий (оставляем последние BACKUP_KEEP)
if [ "$BACKUP_KEEP" -gt 0 ] 2>/dev/null; then
  ls -1d "$BACKUP_ROOT"/swatch-* 2>/dev/null | sort -r | awk -v keep="$BACKUP_KEEP" 'NR>keep' | while IFS= read -r old; do
    [ -n "$old" ] && rm -rf "$old"
  done
fi

echo "Резервная копия: $OUT"
