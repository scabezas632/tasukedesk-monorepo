#!/bin/sh
# Writes the replica set key file (internal authentication between members) from MONGO_REPLICA_SET_KEY with the
# owner and mode mongod demands, then hands over to the image's entrypoint with the same arguments.
set -eu
if [ -z "${MONGO_REPLICA_SET_KEY:-}" ]; then
  echo "tasuke: MONGO_REPLICA_SET_KEY is not set" >&2
  exit 1
fi
umask 077
printf '%s\n' "$MONGO_REPLICA_SET_KEY" > /etc/mongo-keyfile
chown mongodb:mongodb /etc/mongo-keyfile
chmod 400 /etc/mongo-keyfile
exec docker-entrypoint.sh "$@"
