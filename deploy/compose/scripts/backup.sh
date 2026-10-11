#!/bin/sh
# Backup of both Tasuke Desk databases (docs/14-operacion.md): a folder with one gzip archive per database, the
# organization database (`<database>.archive.gz`) and the directory (`<database>_directory.archive.gz`), plus a
# `MANIFEST` written last. Only a folder with a MANIFEST is a complete backup: restore.sh refuses any other.
# Run it from deploy/compose: sh scripts/backup.sh [folder]
# The API stops while the dump runs (seconds on a pilot) so both databases are captured at the same point; it
# starts again when the script ends for any reason (success, failure, Ctrl+C, SIGTERM, SIGHUP). The archives hold
# personal data: they are readable by their owner only.
set -eu
folder="${1:-backups/tasuke-$(date -u +%Y%m%dT%H%M%SZ)}"
umask 077
if [ -e "$folder" ] && [ -n "$(ls -A "$folder" 2>/dev/null)" ]; then
  echo "backup: $folder already exists and is not empty" >&2
  exit 1
fi
mkdir -p "$folder"

finished=0
cleanup() {
  status=$?
  # An unfinished backup leaves nothing that looks like an archive: only the partial files are removed.
  if [ "$finished" -ne 1 ]; then
    rm -f "$folder"/*.partial "$folder"/MANIFEST.partial
    rmdir "$folder" 2>/dev/null || true
    echo "backup: NOT completed; no backup was written" >&2
  fi
  docker compose start api >/dev/null 2>&1 || echo "backup: could not start the api again: run docker compose start api" >&2
  exit "$status"
}
trap cleanup EXIT
# POSIX sh runs the EXIT trap on `exit`, not on a signal: turn each signal into an exit with its usual status.
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

database="$(docker compose exec -T mongo sh -c 'printf %s "$TASUKE_DATABASE"')"
api_image="$(docker compose ps -a --format '{{.Image}}' api 2>/dev/null || true)"
docker compose stop api

for name in "$database" "${database}_directory"; do
  # root-tool.sh hands the root password to mongodump in a file, never on a command line.
  docker compose exec -T mongo sh /etc/tasuke/mongo/root-tool.sh mongodump --quiet --db "$name" --archive --gzip \
    > "$folder/$name.archive.gz.partial"
  # A truncated archive (interrupted dump, full disk) fails the gzip check.
  gzip -t "$folder/$name.archive.gz.partial"
  mv "$folder/$name.archive.gz.partial" "$folder/$name.archive.gz"
done

{
  echo "tasuke-backup 1"
  echo "created $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "database $database"
  echo "api_image ${api_image:-unknown}"
  for name in "$database" "${database}_directory"; do
    file="$name.archive.gz"
    sum="$(sha256sum "$folder/$file" | cut -d ' ' -f 1)"
    size="$(wc -c < "$folder/$file" | tr -d ' ')"
    echo "archive $sum $size $file"
  done
} > "$folder/MANIFEST.partial"
mv "$folder/MANIFEST.partial" "$folder/MANIFEST"
finished=1

echo "backup written: $folder"
