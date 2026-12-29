#!/bin/sh
# Tests of scripts/install.sh --force with what it keeps from the files it writes again, run by CI and by hand:
# - the previous attachment store (ADR-0072 §4). The API refuses to start when ATTACHMENT_STORE_PREVIOUS describes the
#   current store itself; the installer applies the same rule (attachments.config.ts, sameStore) and refuses before
#   writing anything.
# - the store of the academy's videos (ADR-0170 §1), without which the videos already uploaded would stop playing, and
#   who writes their subtitles (ADR-0179 §7).
# - the address for the customers (ADR-0170 §8), where the links already shared lead; and what Caddy gets of it.
# Same needs as install-smoke.sh: openssl and Docker with the Compose plugin (only `docker compose config`). Nothing is
# started.
#
#   sh deploy/compose/ci/install-kept-stores.test.sh          # KEEP=1 keeps the temporary folder to inspect it
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/tasuke-install-kept.XXXXXX")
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

# The lines of the videos' store and the access keys in api.env become exactly the given ones, as an operator adds them.
set_videos() {
  grep -v '^ATTACHMENT_STORE_PREVIOUS=\|^ATTACHMENT_PREVIOUS_S3_\|^ARTICLE_VIDEO_\|^ARTICLE_CAPTIONS_\|^AWS_' "$dir/api.env" > "$work/api.env.new" || true
  for line in "$@"; do printf '%s\n' "$line" >> "$work/api.env.new"; done
  cat "$work/api.env.new" > "$dir/api.env"
}
has_once() { [ "$(grep -cxF -- "$1" "$dir/api.env")" -eq 1 ] || fail "$1 is not there exactly once"; }
videos="ARTICLE_VIDEO_STORE=s3 ARTICLE_VIDEO_S3_BUCKET=acme-videos ARTICLE_VIDEO_S3_REGION=sa-east-1 ARTICLE_VIDEO_S3_PREFIX=desk/videos
  ARTICLE_VIDEO_S3_KMS_KEY_ID=alias/videos ARTICLE_VIDEO_S3_ENDPOINT=https://files.example.com ARTICLE_CAPTIONS_GENERATOR=transcribe"

begin_case "the store of the videos is kept, with its access keys while the attachments are in MongoDB"
# shellcheck disable=SC2086
set_videos $videos AWS_ACCESS_KEY_ID=AKIAVIDEOS "AWS_SECRET_ACCESS_KEY='wJalr \$K7'"
install_args="$base --attachments gridfs"
run_install
[ "$status" -eq 0 ] || fail "exit status $status, expected 0"
for line in $videos AWS_ACCESS_KEY_ID=AKIAVIDEOS; do has_once "$line"; done
has_once "AWS_SECRET_ACCESS_KEY='wJalr \$K7'"
grep -q 'wJalr' "$work/out.txt" && fail "the secret access key was printed"
end_case

begin_case "with the attachments in S3, the access keys are the ones the installer was given, or none"
install_args=$s3
run_install
[ "$status" -eq 0 ] || fail "exit status $status, expected 0"
for line in $videos; do has_once "$line"; done
grep -q '^AWS_' "$dir/api.env" && fail "the old access keys were kept over the role of the server"
end_case

begin_case "without a store of the videos nothing of them is written"
set_videos AWS_ACCESS_KEY_ID=AKIAOLD AWS_SECRET_ACCESS_KEY=old
install_args="$base --attachments gridfs"
run_install
[ "$status" -eq 0 ] || fail "exit status $status, expected 0"
grep -q '^ARTICLE_VIDEO_\|^ARTICLE_CAPTIONS_\|^AWS_' "$dir/api.env" && fail "a line of the videos or an access key was written"
end_case

# What `docker compose config` gives a service of the kit: its value of a variable, unquoted.
given() {
  (cd "$dir" && docker compose config "$1" 2>/dev/null) | sed -n "s/^ *$2: *//p" | tr -d "\"'"
}
install_args="$base --attachments gridfs"
settings="$dir/.env"

begin_case "without an address for the customers the API gets none, and Caddy a site nobody reaches"
run_install
[ "$status" -eq 0 ] || fail "exit status $status, expected 0"
grep -q '^CUSTOMER_PUBLIC_URL=' "$settings" && fail "CUSTOMER_PUBLIC_URL was written"
[ "$(given api CUSTOMER_PUBLIC_URL)" = '' ] || fail "the API gets $(given api CUSTOMER_PUBLIC_URL)"
[ "$(given caddy CUSTOMER_SITE)" = 'http://unset.invalid:8099' ] || fail "Caddy gets $(given caddy CUSTOMER_SITE)"
end_case

begin_case "the address for the customers is kept, and the API and Caddy get it"
printf 'CUSTOMER_PUBLIC_URL=https://academia.example.com\n' >> "$settings"
run_install
[ "$status" -eq 0 ] || fail "exit status $status, expected 0"
[ "$(grep -cx 'CUSTOMER_PUBLIC_URL=https://academia.example.com' "$settings")" -eq 1 ] || fail "CUSTOMER_PUBLIC_URL is not there exactly once"
for name in 'api CUSTOMER_PUBLIC_URL' 'caddy CUSTOMER_SITE'; do
  # shellcheck disable=SC2086 # two arguments
  [ "$(given $name)" = 'https://academia.example.com' ] || fail "$name is $(given $name)"
done
end_case

# Written as docs/13 says: one line, a space after each comma.
domain_list() { # <variable> <Caddy's name for it> <the port of nobody> <what the domains are for>
  begin_case "without domains for $4 the API gets none, and Caddy another site nobody reaches"
  grep -q "^$1=" "$settings" && fail "$1 was written"
  [ "$(given api "$1")" = '' ] || fail "the API gets $(given api "$1")"
  [ "$(given caddy "$2")" = "http://unset.invalid:$3" ] || fail "Caddy gets $(given caddy "$2")"
  end_case

  domains="https://$3.example.com, https://$3.example.org"
  begin_case "the domains for $4 are kept, and the API and Caddy get them as they are written"
  printf '%s=%s\n' "$1" "$domains" >> "$settings"
  run_install
  [ "$status" -eq 0 ] || fail "exit status $status, expected 0"
  [ "$(grep -cx "$1=$domains" "$settings")" -eq 1 ] || fail "$1 is not there exactly once"
  [ "$(given api "$1")" = "$domains" ] || fail "api $1 is $(given api "$1")"
  [ "$(given caddy "$2")" = "$domains" ] || fail "caddy $2 is $(given caddy "$2")"
  end_case
}
domain_list STATUS_PUBLIC_URLS STATUS_SITES 8098 "the status pages"
domain_list ACADEMY_PUBLIC_URLS ACADEMY_SITES 8097 "the portals of the academy"

if [ "$failures" -gt 0 ]; then
  printf '\n%s check(s) failed. Output of the last run:\n' "$failures"
  cat "$work/out.txt"
  exit 1
fi
printf '\nAll tests of what the installer keeps passed.\n'
