#!/bin/sh
# Backup of both Tasuke Desk databases (docs/14-operacion.md): a folder with one gzip archive per database, the
# organization database (`<database>.archive.gz`) and the directory (`<database>_directory.archive.gz`).
# Run it from deploy/compose: sh scripts/backup.sh [folder]
# The API stops while the dump runs (seconds on a pilot) so both databases are captured at the same point; it
# starts again even when the dump fails. The archives hold personal data: they are readable by their owner only.
set -eu
folder="${1:-backups/tasuke-$(date -u +%Y%m%dT%H%M%SZ)}"
umask 077
mkdir -p "$folder"

docker compose stop api
trap 'docker compose start api' EXIT

database="$(docker compose exec -T mongo sh -c 'printf %s "$TASUKE_DATABASE"')"
for name in "$database" "${database}_directory"; do
  docker compose exec -T -e DUMP_DATABASE="$name" mongo sh -c 'mongodump --quiet \
    --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin \
    --db "$DUMP_DATABASE" --archive --gzip' > "$folder/$name.archive.gz"
done

echo "backup written: $folder"
