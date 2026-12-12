#!/usr/bin/env sh
# Восстановление: сначала verify-backup, затем pg_restore в текущую базу.
# ВНИМАНИЕ: существующие данные будут перезаписаны (pg_restore --clean).
# Бинарные файлы передаются через docker cp, а не stdin: так надёжнее
# и на Linux, и под Git Bash/MSYS на Windows.
# Целевой стек определяется по docker compose из текущего каталога;
# для отдельного тестового стека задайте COMPOSE_PROJECT_NAME в той же
# оболочке, где запускаете скрипт (или выполните скрипт из bash).
set -eu
DIR=${1:?Укажите каталог резервной копии}
CONFIRM=${2:-}
if [ "$CONFIRM" != "--yes" ]; then
  echo "Использование: scripts/restore.sh <каталог-копии> --yes" >&2
  exit 2
fi
sh scripts/verify-backup.sh "$DIR"

DB_CONTAINER=$(docker compose ps -q db)
BACKEND_CONTAINER=$(docker compose ps -q backend)
FRONTEND_CONTAINER=$(docker compose ps -q frontend)
if [ -z "$DB_CONTAINER" ]; then
  echo "Контейнер базы не найден: стек запущен?" >&2
  exit 1
fi
echo "Целевые контейнеры: db=$DB_CONTAINER backend=${BACKEND_CONTAINER:-нет} frontend=${FRONTEND_CONTAINER:-нет}"

# Останавливаем приложение, чтобы его подключения не мешали DROP TABLE
[ -n "$BACKEND_CONTAINER" ] && docker stop "$BACKEND_CONTAINER" >/dev/null 2>&1 || true
[ -n "$FRONTEND_CONTAINER" ] && docker stop "$FRONTEND_CONTAINER" >/dev/null 2>&1 || true

docker cp "$DIR/db.dump" "$DB_CONTAINER:/tmp/db.dump"
docker exec "$DB_CONTAINER" pg_restore -U "${POSTGRES_USER:-swatch}" -d "${POSTGRES_DB:-swatch}" --clean --if-exists /tmp/db.dump

if [ -n "$BACKEND_CONTAINER" ]; then
  docker start "$BACKEND_CONTAINER" >/dev/null
  # Точку монтирования volume удалить нельзя (Device or resource busy) — чистим содержимое
  docker exec "$BACKEND_CONTAINER" sh -c "find /data/media -mindepth 1 -delete 2>/dev/null; true"
  docker cp "$DIR/media.tar" "$BACKEND_CONTAINER:/tmp/media.tar"
  docker exec "$BACKEND_CONTAINER" sh -c "tar -xf /tmp/media.tar -C /data"
fi

[ -n "$FRONTEND_CONTAINER" ] && docker start "$FRONTEND_CONTAINER" >/dev/null || true
echo "Восстановление завершено из $DIR"
