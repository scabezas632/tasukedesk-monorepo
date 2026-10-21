#!/bin/sh
# Tests of scripts/install.sh --force with a previous attachment store kept from api.env (ADR-0072 §4), run by CI and
# by hand. The API refuses to start when ATTACHMENT_STORE_PREVIOUS describes the current store itself; the installer
# applies the same rule (attachments.config.ts, sameStore) and refuses before writing anything. Same needs as
# install-smoke.sh: openssl and Docker with the Compose plugin (only `docker compose config`). Nothing is started.
#
#   sh deploy/compose/ci/install-previous-store.test.sh          # KEEP=1 keeps the temporary folder to inspect it
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/tasuke-install-previous.XXXXXX")
[ -n "${KEEP:-}" ] || trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM HUP

failures=0
fail() {
  printf 'FAIL  %s: %s\n' "$case_name" "$1"
  failures=$((failures + 1))
}
begin_case() {
  case_name=$1
  case_failures=$failures
}
end_case() {
  if [ "$failures" -eq "$case_failures" ]; then printf 'ok    %s\n' "$case_name"; fi
}

dir="$work/kit"
mkdir -p "$dir"
(cd "$kit" && tar -cf - --exclude=./.env --exclude=./api.env --exclude=./panel.env --exclude='./*.secrets.env' \
  --exclude=./backups --exclude=./ci .) | (cd "$dir" && tar -xf -)

# Runs the installer in $dir with a clean environment and the arguments in $install_args (split on purpose).
run_install() {
  status=0
  # shellcheck disable=SC2086
  (cd "$dir" && env -i PATH="$PATH" HOME="$HOME" ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} sh ./scripts/install.sh \
    $install_args < /dev/null > "$work/out.txt" 2>&1) || status=$?
}

# The previous-store lines of api.env become exactly the given ones (one per argument), as an operator adds them.
set_previous() {
  grep -v '^ATTACHMENT_STORE_PREVIOUS=\|^ATTACHMENT_PREVIOUS_S3_' "$dir/api.env" > "$work/api.env.new" || true
  for line in "$@"; do printf '%s\n' "$line" >> "$work/api.env.new"; done
  cat "$work/api.env.new" > "$dir/api.env"
}

snapshot() { (cd "$dir" && cat .env api.env panel.env api.secrets.env panel.secrets.env | cksum); }

# Refused with status 2, a message that points to removing the previous-store lines, and no file changed.
expect_refused() {
  before=$(snapshot)
  run_install
  [ "$status" -eq 2 ] || fail "exit status $status, expected 2"
  grep -q 'remove ATTACHMENT_STORE_PREVIOUS and the ATTACHMENT_PREVIOUS_S3_\* lines' "$work/out.txt" ||
    fail "the message does not point to the previous-store lines"
  [ "$(snapshot)" = "$before" ] || fail "files changed"
  [ -z "$(cd "$dir" && find . -maxdepth 1 -name '.install.*' -print)" ] || fail "the staging folder was left behind"
}

expect_accepted() {
  run_install
  [ "$status" -eq 0 ] || fail "exit status $status, expected 0"
  grep -q "^ATTACHMENT_STORE_PREVIOUS=$1\$" "$dir/api.env" || fail "ATTACHMENT_STORE_PREVIOUS not kept"
}

base="--non-interactive --force --tasuke-version 1.4.2 --public-url http://localhost:8080"
install_args="--non-interactive --tasuke-version 1.4.2 --public-url http://localhost:8080"
run_install
[ "$status" -eq 0 ] || { cat "$work/out.txt"; echo "the first install failed: exit status $status"; exit 1; }
s3="$base --attachments s3 --s3-bucket acme-tasuke --s3-region sa-east-1"

begin_case "GridFS kept as the previous store of the default store (no --attachments) is refused"
set_previous 'ATTACHMENT_STORE_PREVIOUS=gridfs'
install_args=$base
expect_refused
end_case

begin_case "the same S3 store is refused (prefix slashes, endpoint case and trailing slash, region ignored)"
set_previous 'ATTACHMENT_STORE_PREVIOUS=S3' 'ATTACHMENT_PREVIOUS_S3_BUCKET=acme-tasuke' \
  'ATTACHMENT_PREVIOUS_S3_REGION=us-east-1' 'ATTACHMENT_PREVIOUS_S3_PREFIX=/tasuke/files/' \
  'ATTACHMENT_PREVIOUS_S3_ENDPOINT=HTTP://MinIO:9000//'
install_args="$s3 --s3-prefix tasuke/files --s3-endpoint http://minio:9000"
expect_refused
end_case

begin_case "an unset previous prefix is the default one"
set_previous 'ATTACHMENT_STORE_PREVIOUS=s3' 'ATTACHMENT_PREVIOUS_S3_BUCKET=acme-tasuke' \
  'ATTACHMENT_PREVIOUS_S3_REGION=sa-east-1'
install_args=$s3
expect_refused
end_case

begin_case "another prefix of the same bucket is another store"
set_previous 'ATTACHMENT_STORE_PREVIOUS=s3' 'ATTACHMENT_PREVIOUS_S3_BUCKET=acme-tasuke' \
  'ATTACHMENT_PREVIOUS_S3_REGION=sa-east-1' 'ATTACHMENT_PREVIOUS_S3_PREFIX=Attachments'
install_args=$s3
expect_accepted s3
end_case

begin_case "another endpoint of the same bucket is another store"
set_previous 'ATTACHMENT_STORE_PREVIOUS=s3' 'ATTACHMENT_PREVIOUS_S3_BUCKET=acme-tasuke' \
  'ATTACHMENT_PREVIOUS_S3_REGION=sa-east-1' 'ATTACHMENT_PREVIOUS_S3_ENDPOINT=http://minio:9000'
install_args=$s3
expect_accepted s3
end_case

begin_case "S3 kept as the previous store of GridFS is accepted"
set_previous 'ATTACHMENT_STORE_PREVIOUS=s3' 'ATTACHMENT_PREVIOUS_S3_BUCKET=acme-tasuke' \
  'ATTACHMENT_PREVIOUS_S3_REGION=sa-east-1'
install_args="$base --attachments gridfs"
expect_accepted s3
# GridFS is the API's default store: no active ATTACHMENT_STORE or ATTACHMENT_S3_* line is written for it.
grep -q '^ATTACHMENT_STORE=\|^ATTACHMENT_S3_' "$dir/api.env" && fail "the current store is not GridFS"
end_case

if [ "$failures" -gt 0 ]; then
  printf '\n%s check(s) failed. Output of the last run:\n' "$failures"
  cat "$work/out.txt"
  exit 1
fi
printf '\nAll previous-store installer tests passed.\n'
