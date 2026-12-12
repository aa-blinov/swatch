#!/usr/bin/env sh
# С согласованным снимком: дамп PostgreSQL + медиа volume, контрольные суммы.
set -eu
STAMP=$(date +%Y%m%d-%H%M%S)
OUT="backups/swatch-$STAMP"
mkdir -p "$OUT"
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-swatch}" -d "${POSTGRES_DB:-swatch}" -Fc > "$OUT/db.dump"
docker compose exec -T backend tar -cf - -C /data media > "$OUT/media.tar"
(cd "$OUT" && sha256sum db.dump media.tar > SHA256SUMS)
echo "Резервная копия: $OUT"
