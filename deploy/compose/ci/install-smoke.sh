#!/bin/sh
# Smoke tests of scripts/install.sh (SP-13e), run by CI and by hand: each case runs the installer in a fresh copy of the
# kit under a temporary folder (never in this folder) and checks the files it writes, its refusals and that it never
# prints a secret. Needs openssl and Docker with the Compose plugin (only `docker compose config`: no image, no daemon
# work). Nothing is started.
#
#   sh deploy/compose/ci/install-smoke.sh          # KEEP=1 keeps the temporary folder to inspect it
#
# `check && check || fail` is meant: the case fails when either check does.
# shellcheck disable=SC2015
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/tasuke-install-smoke.XXXXXX")
trap 'rm -rf "$work"' EXIT INT TERM HUP
[ -z "${KEEP:-}" ] || trap - EXIT INT TERM HUP

failures=0
fail() {
  printf 'FAIL  %s: %s\n' "$case_name" "$1"
  failures=$((failures + 1))
}
pass() { printf 'ok    %s\n' "$case_name"; }

# A copy of the kit's tracked shape: examples, compose files, scripts; no configuration of this checkout.
new_kit() {
  dir="$work/$1"
  mkdir -p "$dir"
  (cd "$kit" && tar -cf - --exclude=./.env --exclude=./api.env --exclude=./panel.env --exclude='./*.secrets.env' \
    --exclude=./backups --exclude=./ci .) | (cd "$dir" && tar -xf -)
  echo "$dir"
}

# Runs the installer in $dir with a clean environment (no PUBLIC_URL... of the caller), the arguments given, and
# standard input from $input (a file); records the status and the whole output.
run_install() {
  status=0
  # shellcheck disable=SC2086
  (cd "$dir" && env -i PATH="$PATH" HOME="$HOME" ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} "$@" sh ./scripts/install.sh $install_args \
    < "$input" > "$work/out.txt" 2>&1) || status=$?
  # $install_args is split on purpose: several options in one string.
}

has_line() { grep -Fqx -- "$2" "$1"; }

# None of the generated or given secrets of $dir may appear in the output.
no_secret_printed() {
  for file in "$dir/.env" "$dir/api.env" "$dir/api.secrets.env" "$dir/panel.secrets.env"; do
    [ -f "$file" ] || continue
    grep -E '^(MONGO_ROOT_PASSWORD|MONGO_APP_PASSWORD|MONGO_REPLICA_SET_KEY|MONGODB_URI|GOOGLE_CLIENT_SECRET|GMAIL_OAUTH_CLIENT_SECRET|AWS_SECRET_ACCESS_KEY|AGENT_SESSION_TOKEN_SECRET|SECRET_SEALING_KEYS|NUXT_SESSION_PASSWORD)=' "$file" |
      cut -d= -f2- | tr -d "'" | while IFS= read -r secret; do
        [ -n "$secret" ] || continue
        if grep -qF -- "$secret" "$work/out.txt"; then echo leaked; fi
      done
  done | grep -q leaked && return 1
  return 0
}

compose_services() { (cd "$dir" && docker compose config --services 2>/dev/null | sort | tr '\n' ' '); }

# --- 1. Interactive, answers piped in: bundled MongoDB, Google, Gmail, GridFS. --------------------------------------
case_name="interactive (piped answers)"
dir=$(new_kit interactive)
input="$work/answers-1.txt"
# version, address (first an invalid http one, asked again), email, MongoDB, Google yes + id + secret + domains,
# Gmail yes + id + secret, attachments, confirm, do not start.
cat > "$input" <<'EOF'
1.4.2
http://desk.example.com
https://desk.example.com/
ops@example.com
1
y
123-abc.apps.googleusercontent.com
GOCSPX-google-secret-value
example.com,example.cl
y
456-def.apps.googleusercontent.com
GOCSPX-gmail-secret-value
1
y
n
EOF
install_args=
run_install
[ "$status" -eq 0 ] || fail "exit status $status"
has_line "$dir/.env" 'TASUKE_VERSION=1.4.2' || fail "TASUKE_VERSION"
has_line "$dir/.env" 'PUBLIC_URL=https://desk.example.com' || fail "PUBLIC_URL (trailing slash removed)"
has_line "$dir/.env" 'ACME_EMAIL=ops@example.com' || fail "ACME_EMAIL"
grep -q 'http only for localhost' "$work/out.txt" || fail "the http address was not refused"
grep -Eq '^MONGO_APP_PASSWORD=[0-9a-f]{48}$' "$dir/.env" || fail "MongoDB password not generated"
grep -q '^COMPOSE_FILE=' "$dir/.env" && fail "COMPOSE_FILE set for the bundled MongoDB"
has_line "$dir/api.env" 'AGENT_IDENTITY_PROVIDERS=[{"kind":"GOOGLE_WORKSPACE","name":"google","displayName":"Google Workspace","clientId":"123-abc.apps.googleusercontent.com","clientSecretVariable":"GOOGLE_CLIENT_SECRET","allowedDomains":["example.com","example.cl"]}]' ||
  fail "AGENT_IDENTITY_PROVIDERS"
has_line "$dir/api.env" 'GOOGLE_CLIENT_SECRET=GOCSPX-google-secret-value' || fail "GOOGLE_CLIENT_SECRET"
has_line "$dir/api.env" 'GMAIL_OAUTH_CLIENT_ID=456-def.apps.googleusercontent.com' || fail "GMAIL_OAUTH_CLIENT_ID"
has_line "$dir/api.env" 'GMAIL_OAUTH_CLIENT_SECRET=GOCSPX-gmail-secret-value' || fail "GMAIL_OAUTH_CLIENT_SECRET"
grep -q '^ATTACHMENT_STORE=' "$dir/api.env" && fail "ATTACHMENT_STORE set for GridFS"
grep -v '^[[:space:]]*#' "$dir/.env" "$dir/api.env" | grep -q '<[^>]*>' && fail "a <placeholder> is left"
[ -f "$dir/api.secrets.env" ] && [ -f "$dir/panel.secrets.env" ] || fail "secrets files not written"
[ "$(stat -c %a "$dir/api.env")" = 600 ] || fail "api.env is not 600"
grep -q 'the configuration is valid' "$work/out.txt" || fail "docker compose config did not run"
grep -q 'Next steps' "$work/out.txt" || fail "next steps not printed"
[ "$(compose_services)" = "api caddy mongo panel " ] || fail "services: $(compose_services)"
no_secret_printed || fail "a secret was printed"
[ "$failures" -eq 0 ] && pass

# --- 2. The same folder again: refused, nothing changed. ---------------------------------------------------------------
case_name="refuses an existing configuration"
before=$(cd "$dir" && cat .env api.env panel.env api.secrets.env panel.secrets.env | cksum)
run_install
[ "$status" -eq 2 ] || fail "exit status $status, expected 2"
grep -q 'already configured' "$work/out.txt" || fail "no refusal message"
[ "$(cd "$dir" && cat .env api.env panel.env api.secrets.env panel.secrets.env | cksum)" = "$before" ] || fail "files changed"
[ "$failures" -eq 0 ] && pass

# --- 3. --force without questions: external MongoDB and S3; keeps the database credentials and the secrets files. ----
case_name="--force --non-interactive (external MongoDB, S3)"
failures_before=$failures
old_app_password=$(grep '^MONGO_APP_PASSWORD=' "$dir/.env")
old_key=$(grep '^MONGO_REPLICA_SET_KEY=' "$dir/.env")
old_secrets=$(cd "$dir" && cat api.secrets.env panel.secrets.env | cksum)
input=/dev/null
install_args="--non-interactive --force --tasuke-version 1.5.0 --public-url http://localhost:8080 --mongo external --attachments s3 --s3-bucket acme-tasuke --s3-region sa-east-1 --s3-access-key-id AKIAEXAMPLE"
# shellcheck disable=SC2016 # a literal $ in the password: it must reach the API unchanged
run_install MONGODB_URI='mongodb+srv://tasuke:pa$$word@cluster0.abcde.mongodb.net/tasuke?retryWrites=true&w=majority' \
  AWS_SECRET_ACCESS_KEY='wJalr/K7MDENG+bPxRfiCYEXAMPLEKEY'
[ "$status" -eq 0 ] || fail "exit status $status"
has_line "$dir/.env" "$old_app_password" || fail "MONGO_APP_PASSWORD changed"
has_line "$dir/.env" "$old_key" || fail "MONGO_REPLICA_SET_KEY changed"
[ "$(cd "$dir" && cat api.secrets.env panel.secrets.env | cksum)" = "$old_secrets" ] || fail "secrets files changed"
has_line "$dir/.env" 'PUBLIC_URL=http://localhost:8080' || fail "PUBLIC_URL"
has_line "$dir/.env" 'HTTP_PORT=8080' || fail "HTTP_PORT follows the address"
has_line "$dir/.env" 'COMPOSE_FILE=compose.yaml:compose.external-mongo.yaml' || fail "COMPOSE_FILE"
has_line "$dir/.env" "MONGODB_URI='mongodb+srv://tasuke:pa\$\$word@cluster0.abcde.mongodb.net/tasuke?retryWrites=true&w=majority'" || fail "MONGODB_URI"
grep -q '^#[[:space:]]*AGENT_IDENTITY_PROVIDERS=' "$dir/api.env" && ! grep -q '^AGENT_IDENTITY_PROVIDERS=' "$dir/api.env" ||
  fail "Google sign-in left active without a client"
has_line "$dir/api.env" 'ATTACHMENT_STORE=s3' || fail "ATTACHMENT_STORE"
has_line "$dir/api.env" 'ATTACHMENT_S3_BUCKET=acme-tasuke' || fail "ATTACHMENT_S3_BUCKET"
has_line "$dir/api.env" 'ATTACHMENT_S3_PREFIX=attachments' || fail "ATTACHMENT_S3_PREFIX default"
has_line "$dir/api.env" 'AWS_SECRET_ACCESS_KEY=wJalr/K7MDENG+bPxRfiCYEXAMPLEKEY' || fail "AWS_SECRET_ACCESS_KEY"
grep -q 'Sign-in is not configured yet' "$work/out.txt" || fail "next steps do not mention the missing sign-in"
[ "$(compose_services)" = "api caddy panel " ] || fail "services: $(compose_services) (the bundled mongo must be left out)"
# shellcheck disable=SC2016 # Compose prints a literal $ as $$
(cd "$dir" && docker compose config 2>/dev/null) | grep -q 'MONGODB_URI: mongodb+srv://tasuke:pa\$\$\$\$word@' ||
  fail "the API does not get the external URI literally"
no_secret_printed || fail "a secret was printed"
[ "$failures" -eq "$failures_before" ] && pass

# --- 4. Without questions, missing or invalid values are refused before writing anything. -----------------------------
case_name="--non-interactive refuses missing and invalid values"
failures_before=$failures
dir=$(new_kit refusals)
input=/dev/null
install_args="--non-interactive --tasuke-version 1.4.2"
run_install
[ "$status" -eq 2 ] && grep -q 'PUBLIC_URL' "$work/out.txt" || fail "missing PUBLIC_URL: status $status"
install_args="--non-interactive --tasuke-version 1.4.2 --public-url http://desk.example.com"
run_install
[ "$status" -eq 2 ] && grep -q 'http only for localhost' "$work/out.txt" || fail "http on a public name: status $status"
install_args="--non-interactive --tasuke-version 1.4.2 --public-url https://desk.example.com --acme-email ops@example.com --mongo external"
run_install
[ "$status" -eq 2 ] && grep -q 'MONGODB_URI' "$work/out.txt" || fail "external MongoDB without MONGODB_URI: status $status"
run_install MONGODB_URI="mongodb+srv://u:it's@cluster0.example.net/tasuke"
[ "$status" -eq 2 ] || fail "a quote in MONGODB_URI: status $status"
install_args="--non-interactive --tasuke-version 1.4.2 --public-url https://desk.example.com --acme-email ops@example.com --google-client-id 1-a.apps.googleusercontent.com"
run_install
[ "$status" -eq 2 ] && grep -q 'GOOGLE_CLIENT_SECRET' "$work/out.txt" || fail "Google client without its secret: status $status"
for file in .env api.env panel.env api.secrets.env panel.secrets.env; do
  [ ! -e "$dir/$file" ] || fail "$file written by a refused run"
done
[ "$failures" -eq "$failures_before" ] && pass

# --- 5. Interactive input that ends early: refused, nothing written. ------------------------------------------------
case_name="interactive input that ends early"
failures_before=$failures
dir=$(new_kit early-end)
input="$work/answers-5.txt"
printf '1.4.2\n' > "$input"
install_args=
run_install
[ "$status" -eq 2 ] && grep -q 'standard input ended' "$work/out.txt" || fail "status $status"
[ ! -e "$dir/.env" ] || fail ".env written"
[ "$failures" -eq "$failures_before" ] && pass

if [ "$failures" -gt 0 ]; then
  printf '\n%s check(s) failed. Output of the last run:\n' "$failures"
  cat "$work/out.txt"
  exit 1
fi
printf '\nAll installer smoke tests passed.\n'
