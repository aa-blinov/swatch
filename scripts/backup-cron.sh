#!/usr/bin/env sh
# Автоматические резервные копии PostgreSQL + /data/media внутри Docker Compose.
# Использование: backup-cron.sh [--once]
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_KEEP="${BACKUP_KEEP:-14}"
BACKUP_INTERVAL_SECONDS="${BACKUP_INTERVAL_SECONDS:-86400}"

run_backup() {
  STAMP=$(date -u +%Y%m%d-%H%M%S)
  CREATED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  OUT="$BACKUP_DIR/swatch-$STAMP"
  TMP_OUT="$BACKUP_DIR/.tmp-swatch-$STAMP"
  mkdir -p "$TMP_OUT"

  pg_dump -h "${PGHOST:-db}" -U "${PGUSER:-swatch}" -d "${PGDATABASE:-swatch}" -Fc > "$TMP_OUT/db.dump"
  if [ -d /data/media ]; then
    tar -cf "$TMP_OUT/media.tar" -C /data media
  else
    mkdir -p /tmp/empty-media/media
    tar -cf "$TMP_OUT/media.tar" -C /tmp/empty-media media
  fi
  (cd "$TMP_OUT" && sha256sum db.dump media.tar > SHA256SUMS)
  mv "$TMP_OUT" "$OUT"
  chmod -R a+rX "$OUT"

  printf '{"name":"swatch-%s","created_at":"%s"}\n' "$STAMP" "$CREATED_AT" > "$BACKUP_DIR/latest.json.tmp"
  chmod 644 "$BACKUP_DIR/latest.json.tmp"
  mv "$BACKUP_DIR/latest.json.tmp" "$BACKUP_DIR/latest.json"

  if [ "$BACKUP_KEEP" -gt 0 ] 2>/dev/null; then
    ls -1d "$BACKUP_DIR"/swatch-* 2>/dev/null | sort -r | awk -v keep="$BACKUP_KEEP" 'NR>keep' | while IFS= read -r old; do
      [ -n "$old" ] && rm -rf "$old"
    done
  fi
  echo "[backup] created $OUT at $CREATED_AT"
}

if [ "${1:-}" = "--once" ]; then
  run_backup
  exit 0
fi

# Первый снимок сразу после старта, затем по интервалу
run_backup || echo "[backup] initial run failed" >&2
while true; do
  sleep "$BACKUP_INTERVAL_SECONDS"
  run_backup || echo "[backup] scheduled run failed" >&2
done
