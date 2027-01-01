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
[ -n "${KEEP:-}" ] || trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM HUP

# Each case starts with begin_case and ends with end_case, which reports it as passed only when none of its own checks
# failed; any failure makes the whole run exit 1.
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
begin_case "interactive (piped answers)"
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
# Docker gives a container 1024 open files, and mongod stops when a restore needs more.
(cd "$dir" && docker compose config mongo 2>/dev/null) | grep -q 'soft: 64000' || fail "mongo does not raise its limit of open files"
no_secret_printed || fail "a secret was printed"
end_case

# --- 2. The same folder again: refused, nothing changed. ---------------------------------------------------------------
begin_case "refuses an existing configuration"
# Its own precondition: the five files exist (an empty folder would "stay unchanged" too).
for file in .env api.env panel.env api.secrets.env panel.secrets.env; do
  [ -s "$dir/$file" ] || fail "$file is missing before the second run"
done
before=$(cd "$dir" && cat .env api.env panel.env api.secrets.env panel.secrets.env 2>/dev/null | cksum)
run_install
[ "$status" -eq 2 ] || fail "exit status $status, expected 2"
grep -q 'already configured' "$work/out.txt" || fail "no refusal message"
[ "$(cd "$dir" && cat .env api.env panel.env api.secrets.env panel.secrets.env 2>/dev/null | cksum)" = "$before" ] || fail "files changed"
end_case

# --- 3. --force without questions: external MongoDB and S3; keeps the database credentials and the secrets files. ----
begin_case "--force --non-interactive (external MongoDB, S3 with explicit keys)"
old_app_password=$(grep '^MONGO_APP_PASSWORD=' "$dir/.env")
old_key=$(grep '^MONGO_REPLICA_SET_KEY=' "$dir/.env")
old_secrets=$(cd "$dir" && cat api.secrets.env panel.secrets.env | cksum)
# A change of store in progress (ADR-0072 §4): the operator added the previous store by hand; the rewrite keeps it.
printf 'ATTACHMENT_STORE_PREVIOUS=gridfs\n' >> "$dir/api.env"
input=/dev/null
install_args="--non-interactive --force --tasuke-version 1.5.0 --public-url http://localhost:8080 --mongo external --attachments s3 --s3-bucket acme-tasuke --s3-region sa-east-1 --s3-access-key-id AKIAEXPLICIT"
# The operator's own AWS_* variables are present and must be ignored; the explicit TASUKE_S3_* ones are written.
# shellcheck disable=SC2016 # a literal $ in the password: it must reach the API unchanged
run_install MONGODB_URI='mongodb+srv://tasuke:pa$$word@cluster0.abcde.mongodb.net/tasuke?retryWrites=true&w=majority' \
  TASUKE_S3_SECRET_ACCESS_KEY='wJalr/K7MDENG+bPxRfiCYEXAMPLEKEY' \
  AWS_ACCESS_KEY_ID=AKIAAMBIENT AWS_SECRET_ACCESS_KEY=ambient-operator-secret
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
has_line "$dir/api.env" 'ATTACHMENT_STORE_PREVIOUS=gridfs' || fail "ATTACHMENT_STORE_PREVIOUS (kept by --force)"
has_line "$dir/api.env" 'AWS_ACCESS_KEY_ID=AKIAEXPLICIT' || fail "AWS_ACCESS_KEY_ID (explicit)"
has_line "$dir/api.env" 'AWS_SECRET_ACCESS_KEY=wJalr/K7MDENG+bPxRfiCYEXAMPLEKEY' || fail "AWS_SECRET_ACCESS_KEY (explicit)"
grep -rqE 'AKIAAMBIENT|ambient-operator-secret' "$dir" && fail "the operator's own AWS credentials were written"
grep -q 'Sign-in is not configured yet' "$work/out.txt" || fail "next steps do not mention the missing sign-in"
[ "$(compose_services)" = "api caddy panel " ] || fail "services: $(compose_services) (the bundled mongo must be left out)"
# shellcheck disable=SC2016 # Compose prints a literal $ as $$
(cd "$dir" && docker compose config 2>/dev/null) | grep -q 'MONGODB_URI: mongodb+srv://tasuke:pa\$\$\$\$word@' ||
  fail "the API does not get the external URI literally"
no_secret_printed || fail "a secret was printed"
end_case

# --- 4. Without questions, missing or invalid values are refused before writing anything. -----------------------------
begin_case "--non-interactive refuses missing and invalid values"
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
end_case

# --- 5. Interactive input that ends early: refused, nothing written. ------------------------------------------------
begin_case "interactive input that ends early"
dir=$(new_kit early-end)
input="$work/answers-5.txt"
printf '1.4.2\n' > "$input"
install_args=
run_install
[ "$status" -eq 2 ] && grep -q 'standard input ended' "$work/out.txt" || fail "status $status"
[ ! -e "$dir/.env" ] || fail ".env written"
end_case

# --- 6. S3 without explicit keys while the operator's AWS credentials are in the environment: none written. ---------
begin_case "S3 never takes the operator's ambient AWS credentials"
dir=$(new_kit ambient-aws)
input=/dev/null
install_args="--non-interactive --tasuke-version 1.4.2 --public-url http://localhost:8080 --attachments s3 --s3-bucket acme-tasuke --s3-region sa-east-1"
run_install AWS_ACCESS_KEY_ID=AKIAAMBIENT AWS_SECRET_ACCESS_KEY=ambient-operator-secret AWS_PROFILE=operator
[ "$status" -eq 0 ] || fail "non-interactive: exit status $status"
grep -q '^AWS_' "$dir/api.env" && fail "non-interactive: AWS_* written without explicit keys"
grep -rqE 'AKIAAMBIENT|ambient-operator-secret|^AWS_PROFILE=' "$dir" && fail "non-interactive: ambient credentials written"
dir=$(new_kit ambient-aws-interactive)
input="$work/answers-6.txt"
# version, address, MongoDB, no Google, no Gmail, S3 + bucket, region, prefix, KMS, endpoint, no static keys, confirm, no start.
printf '1.4.2\nhttp://localhost:8080\n1\nn\nn\n2\nacme-tasuke\nsa-east-1\n\n\n\n\ny\nn\n' > "$input"
install_args=
run_install AWS_ACCESS_KEY_ID=AKIAAMBIENT AWS_SECRET_ACCESS_KEY=ambient-operator-secret
[ "$status" -eq 0 ] || fail "interactive: exit status $status"
grep -q 'Static access keys' "$work/out.txt" || fail "interactive: static keys were not asked explicitly"
grep -q '^AWS_' "$dir/api.env" && fail "interactive: AWS_* written without explicit keys"
grep -rqE 'AKIAAMBIENT|ambient-operator-secret' "$dir" && fail "interactive: ambient credentials written"
end_case

# --- 7. Line breaks and control characters are refused in every kind of answer; nothing is written. ------------------
begin_case "control characters refused"
dir=$(new_kit control)
input=/dev/null
base="--non-interactive --tasuke-version 1.4.2 --acme-email ops@example.com"
install_args=$base
run_install PUBLIC_URL="$(printf 'https://desk.example.com\nBOOTSTRAP_ADMIN_SUBJECT=1')"
[ "$status" -eq 2 ] && grep -q 'control characters' "$work/out.txt" || fail "line break in PUBLIC_URL: status $status"
install_args="$base --public-url https://desk.example.com --google-client-id 1-a.apps.googleusercontent.com --google-domains example.com"
run_install GOOGLE_CLIENT_SECRET="$(printf 'secret\nBOOTSTRAP_ADMIN_SUBJECT=1')"
[ "$status" -eq 2 ] && grep -q 'control characters' "$work/out.txt" || fail "line break in a secret: status $status"
install_args="$base --public-url https://desk.example.com --mongo external"
run_install MONGODB_URI="$(printf 'mongodb+srv://u:p@c.example.net/tasuke\r')"
[ "$status" -eq 2 ] && grep -q 'control characters' "$work/out.txt" || fail "CR in MONGODB_URI: status $status"
input="$work/answers-7.txt"
printf '1.4.2\r\n' > "$input"
install_args=
run_install
[ "$status" -eq 2 ] && grep -q 'control characters are not allowed' "$work/out.txt" || fail "CR in an interactive answer: status $status"
for file in .env api.env panel.env api.secrets.env panel.secrets.env; do
  [ ! -e "$dir/$file" ] || fail "$file written by a refused run"
done
end_case

# --- 8. --force keeps the MongoDB topology (and the rest of COMPOSE_FILE) unless the operator changes it. -------------
begin_case "--force keeps the MongoDB topology"
dir=$(new_kit topology)
input=/dev/null
uri='mongodb+srv://tasuke:secret@cluster0.abcde.mongodb.net/tasuke?retryWrites=true&w=majority'
install_args="--non-interactive --tasuke-version 1.4.2 --public-url http://localhost:8080 --mongo external"
run_install MONGODB_URI="$uri"
[ "$status" -eq 0 ] || fail "first install: exit status $status"
# The operator added the build override by hand.
awk '/^COMPOSE_FILE=/ { print "COMPOSE_FILE=compose.yaml:compose.external-mongo.yaml:compose.build.yaml"; next } { print }' \
  "$dir/.env" > "$dir/.env.new" && mv "$dir/.env.new" "$dir/.env"
install_args="--non-interactive --force --tasuke-version 1.5.0 --public-url http://localhost:8080"
run_install
[ "$status" -eq 0 ] || fail "--force without a MongoDB choice: exit status $status"
has_line "$dir/.env" 'COMPOSE_FILE=compose.yaml:compose.external-mongo.yaml:compose.build.yaml' || fail "COMPOSE_FILE not kept"
has_line "$dir/.env" "MONGODB_URI='$uri'" || fail "MONGODB_URI not kept"
[ "$(compose_services)" = "api caddy panel " ] || fail "services after --force: $(compose_services)"
install_args="--non-interactive --force --tasuke-version 1.5.0 --public-url http://localhost:8080 --mongo bundled"
run_install
[ "$status" -eq 0 ] || fail "--force --mongo bundled: exit status $status"
has_line "$dir/.env" 'COMPOSE_FILE=compose.yaml:compose.build.yaml' || fail "COMPOSE_FILE after switching to the bundled MongoDB"
grep -q '^MONGODB_URI=' "$dir/.env" && fail "MONGODB_URI left after switching to the bundled MongoDB"
[ "$(compose_services)" = "api caddy mongo panel " ] || fail "services after switching: $(compose_services)"
no_secret_printed || fail "a secret was printed"
end_case

# --- 9. A signal while the new files are staged: the installer stops, cleans up and replaces nothing. ----------------
begin_case "interrupted run stops and replaces nothing"
dir=$(new_kit interrupted)
shim="$work/shim"
mkdir -p "$shim"
# `docker compose config` takes 3 seconds: the window in which the files are staged and not yet in place.
cat > "$shim/docker" <<'EOF'
#!/bin/sh
if [ "${1:-} ${2:-}" = "compose config" ]; then sleep 3; exit 0; fi
exec "$REAL_DOCKER" "$@"
EOF
chmod +x "$shim/docker"
(cd "$dir" && exec env -i PATH="$shim:$PATH" HOME="$HOME" REAL_DOCKER="$(command -v docker)" \
  sh ./scripts/install.sh --non-interactive --tasuke-version 1.4.2 --public-url http://localhost:8080 \
  < /dev/null > "$work/out.txt" 2>&1) &
pid=$!
waited=0
until [ -n "$(cd "$dir" && find . -maxdepth 1 -name '.install.*' -print)" ] || [ "$waited" -ge 20 ]; do
  sleep 1
  waited=$((waited + 1))
done
kill -TERM "$pid" 2>/dev/null || fail "the installer ended before the signal"
status=0
wait "$pid" || status=$?
[ "$status" -eq 130 ] || fail "exit status $status, expected 130"
grep -q 'interrupted; nothing was replaced' "$work/out.txt" || fail "no interruption message"
[ -z "$(cd "$dir" && find . -maxdepth 1 -name '.install.*' -print)" ] || fail "the staging folder was left behind"
for file in .env api.env panel.env api.secrets.env panel.secrets.env; do
  [ ! -e "$dir/$file" ] || fail "$file written by an interrupted run"
done
end_case

if [ "$failures" -gt 0 ]; then
  printf '\n%s check(s) failed. Output of the last run:\n' "$failures"
  cat "$work/out.txt"
  exit 1
fi
printf '\nAll installer smoke tests passed.\n'
