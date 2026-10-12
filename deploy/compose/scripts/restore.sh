#!/bin/sh
# Restores a backup folder made by scripts/backup.sh, replacing both Tasuke Desk databases (docs/14-operacion.md).
# Run it from deploy/compose: sh scripts/restore.sh <folder>
# The installation must use the same TASUKE_DATABASE and the same secrets (api.env, api.secrets.env) as the one backed up: the
# sealed client secrets only open with the same SECRET_SEALING_KEYS.
#
# It refuses a folder without a complete MANIFEST or whose archives do not match it (an unfinished or damaged
# backup). The two databases are restored one after the other with the API and the panel stopped: that is NOT
# atomic. If the second restore fails, the databases may not match each other; the script then leaves the API and
# the panel stopped and says so. Running it again with the same folder is safe (`--drop` replaces each collection).
set -eu
folder="${1:?usage: sh scripts/restore.sh <backup folder>}"
manifest="$folder/MANIFEST"

if [ ! -f "$manifest" ] || [ "$(head -n 1 "$manifest")" != "tasuke-backup 1" ]; then
  echo "restore: $folder has no complete MANIFEST: it is not a finished backup of scripts/backup.sh" >&2
  exit 1
fi

docker compose up -d --wait mongo
database="$(docker compose exec -T mongo sh -c 'printf %s "$TASUKE_DATABASE"')"
backed_up="$(awk '$1 == "database" { print $2 }' "$manifest")"
if [ "$backed_up" != "$database" ]; then
  echo "restore: the backup is of the database '$backed_up', this installation uses '$database' (TASUKE_DATABASE)" >&2
  exit 1
fi

# Every archive must be the one the MANIFEST describes (size and SHA-256) and a complete gzip stream.
for name in "$database" "${database}_directory"; do
  file="$name.archive.gz"
  expected="$(awk -v file="$file" '$1 == "archive" && $4 == file { print $2 " " $3 }' "$manifest")"
  if [ -z "$expected" ] || [ ! -f "$folder/$file" ]; then
    echo "restore: $folder/$file is missing or not listed in the MANIFEST" >&2
    exit 1
  fi
  actual="$(sha256sum "$folder/$file" | cut -d ' ' -f 1) $(wc -c < "$folder/$file" | tr -d ' ')"
  if [ "$actual" != "$expected" ] || ! gzip -t "$folder/$file"; then
    echo "restore: $folder/$file does not match its MANIFEST entry (damaged or changed)" >&2
    exit 1
  fi
done

# Nothing may write while the databases are replaced.
docker compose stop api panel
restored=""
for name in "$database" "${database}_directory"; do
  # root-tool.sh hands the root password to mongorestore in a file, never on a command line.
  if ! docker compose exec -T mongo sh /etc/tasuke/mongo/root-tool.sh mongorestore --quiet --drop --stopOnError \
    --archive --gzip < "$folder/$name.archive.gz"; then
    echo "restore: FAILED while restoring $name (already restored:${restored:- none})." >&2
    echo "restore: the databases may be inconsistent with each other; the API and the panel stay stopped." >&2
    echo "restore: fix the cause and run again: sh scripts/restore.sh $folder" >&2
    exit 1
  fi
  restored="$restored $name"
done

docker compose up -d --wait
echo "restore finished: $folder"
