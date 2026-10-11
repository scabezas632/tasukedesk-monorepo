#!/bin/sh
# Runs a MongoDB database tool (mongodump, mongorestore) inside the mongo container as the root user, with the
# password in a temporary file only that tool reads (`--config`), never on a command line, where the process list
# of the host would show it. Used by scripts/backup.sh and scripts/restore.sh:
#   sh /etc/tasuke/mongo/root-tool.sh mongodump --db tasuke --archive --gzip
set -eu
tool="${1:?usage: root-tool.sh <mongodump|mongorestore> [arguments]}"
shift
umask 077
config="$(mktemp)"
trap 'rm -f "$config"' EXIT
# printf is a shell builtin: the password reaches the file without becoming an argument of any process. YAML
# single quotes take any character but the quote itself, which is doubled.
escaped="$(printf %s "$MONGO_INITDB_ROOT_PASSWORD" | sed "s/'/''/g")"
printf "password: '%s'\n" "$escaped" > "$config"
"$tool" --config "$config" --username "$MONGO_INITDB_ROOT_USERNAME" --authenticationDatabase admin "$@"
