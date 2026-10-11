#!/bin/sh
# Restores a backup folder made by scripts/backup.sh, replacing both Tasuke Desk databases (docs/14-operacion.md).
# Run it from deploy/compose: sh scripts/restore.sh <folder>
# The installation must use the same TASUKE_DATABASE and the same secrets (api.env) as the one backed up: the
# sealed client secrets only open with the same SECRET_SEALING_KEYS.
set -eu
folder="${1:?usage: sh scripts/restore.sh <backup folder>}"

docker compose up -d --wait mongo
database="$(docker compose exec -T mongo sh -c 'printf %s "$TASUKE_DATABASE"')"
for name in "$database" "${database}_directory"; do
  if [ ! -s "$folder/$name.archive.gz" ]; then
    echo "restore: $folder/$name.archive.gz does not exist or is empty" >&2
    exit 1
  fi
done

# Nothing may write while the databases are replaced.
docker compose stop api panel
for name in "$database" "${database}_directory"; do
  docker compose exec -T mongo sh -c 'mongorestore --quiet \
    --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin \
    --drop --archive --gzip' < "$folder/$name.archive.gz"
done

docker compose up -d --wait
echo "restore finished: $folder"
