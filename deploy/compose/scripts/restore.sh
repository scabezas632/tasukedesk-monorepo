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
#
# Whoever was erased after the backup comes back with it (ADR-0191 §8). The register of those erasures is kept aside
# before the database is replaced, because with the attachments in MongoDB it lives in it, and they are erased again
# before the service is opened. If somebody cannot be, the API and the panel stay stopped too.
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

# One file per try, kept until everybody is erased again: after a try that failed, the database no longer has them.
registers="backups/erasure-register"
register="$registers/$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
(umask 077 && mkdir -p "$registers")
if ! (umask 077 && docker compose exec -T mongo sh /etc/tasuke/mongo/root-tool.sh mongodump --quiet --db "$database" \
  --collection erasure_register --archive --gzip > "$register.partial") ||
  { [ -s "$register.partial" ] && ! gzip -t "$register.partial"; }; then
  rm -f "$register.partial"
  echo "restore: could not keep the register of the erased people; nothing was replaced." >&2
  echo "restore: the API and the panel are stopped; to start them as they were: docker compose up -d --wait" >&2
  exit 1
fi
# Without that collection (nobody was ever erased) mongodump writes nothing.
if [ -s "$register.partial" ]; then mv "$register.partial" "$register"; else rm -f "$register.partial"; fi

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

stopped() {
  echo "restore: $1; the API and the panel stay stopped." >&2
  shift
  for line in "$@"; do echo "restore: $line" >&2; done
  exit 1
}

# Back into the register, next to what the backup says. A row that is already there stays as it is.
for file in "$registers"/*.archive.gz; do
  [ -f "$file" ] || continue
  docker compose exec -T mongo sh /etc/tasuke/mongo/root-tool.sh mongorestore --quiet \
    --nsInclude "$database.erasure_register" --archive --gzip < "$file" ||
    stopped "could not put back the register of the erased people ($file)" \
      "fix the cause and run again: sh scripts/restore.sh $folder"
done

# The backup may come from an earlier version: what erases expects the data of this one.
docker compose run --rm -T api migrate < /dev/null ||
  stopped "the data migrations failed" "fix the cause and run again: sh scripts/restore.sh $folder"

reapplied=0
docker compose run --rm -T api privacy reapply < /dev/null || reapplied=$?
if [ "$reapplied" -eq 127 ]; then
  stopped "this version of the API (TASUKE_VERSION) has no \`privacy\` role, so it cannot erase again whoever was erased" \
    "if nobody ever was, open the service: docker compose up -d --wait"
elif [ "$reapplied" -ne 0 ]; then
  stopped "the backup brought back people who had been erased, and somebody is not erased yet (see the lines above)" \
    "fix the cause and try again: docker compose run --rm api privacy reapply" \
    "when it ends without errors, open the service: docker compose up -d --wait" \
    "then delete the copies that were kept of the register of erased people: rm -rf $registers"
fi
rm -rf "$registers"

docker compose up -d --wait
echo "restore finished: $folder"
