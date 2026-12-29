#!/bin/sh
# Installer of the production Compose kit (SP-13e, docs/13-instalacion.md): asks for the few values an installation
# needs, writes .env, api.env and panel.env, generates the secrets with scripts/init.sh, validates the result with
# `docker compose config`, optionally starts the stack and prints what is left (scripts/next-steps.sh). Run it next to
# compose.yaml, in the copy of the kit for the version to install:
#
#   ./scripts/install.sh                     # asks (answers may also be piped in, one per line)
#   ./scripts/install.sh --non-interactive --tasuke-version 1.4.2 --public-url https://desk.example.com \
#     --acme-email ops@example.com           # automation: flags and environment variables, never a question
#
# Every flag has an environment variable of the same meaning (--help lists them). Secrets (MONGODB_URI,
# GOOGLE_CLIENT_SECRET, GMAIL_OAUTH_CLIENT_SECRET, TASUKE_S3_SECRET_ACCESS_KEY) are only read from the environment or
# typed at the prompt without echo: a flag would show them in the process list. The installer never prints a secret.
# It never reads the operator's own AWS credentials (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, profiles): static S3 keys
# for a server outside AWS are only written when given explicitly (TASUKE_S3_* or the prompt). No answer may hold a
# line break or another control character.
#
# It refuses to touch an installation that already has .env, api.env or panel.env, unless --force: then those three are
# written again from the answers, keeping from the old .env the database name, users, passwords and replica set key
# (the database already uses them) and, unless the answers change it, the MongoDB topology (external URI and
# COMPOSE_FILE), the registry, the edge subnet, the address for the customers (CUSTOMER_PUBLIC_URL) and the domains for
# the status pages (STATUS_PUBLIC_URLS) and for the portals of the academy (ACADEMY_PUBLIC_URLS), all added by hand:
# links already shared lead there. The secrets files
# (api.secrets.env, panel.secrets.env) are never replaced. The new files are validated with `docker compose config`
# before they replace anything; an interrupted run leaves the old files as they were.
#
# Needs: a POSIX shell, openssl 1.1.1 or newer (scripts/init.sh) and Docker with the Compose plugin. No Node.
#
# Exit status: 0 done, 1 a step failed, 2 refused (existing configuration, invalid or missing answers).
set -eu

cd "$(dirname "$0")/.."
umask 077

usage() {
  cat <<'EOF'
Usage: ./scripts/install.sh [options]

Without --non-interactive it asks for each value (environment variables and flags become the defaults).

  --non-interactive        Never ask; take every value from flags and the environment (TASUKE_INSTALL_NONINTERACTIVE=1)
  --force                  Rewrite an existing .env, api.env and panel.env (keeps the database credentials and the
                           secrets files)
  --start | --no-start     Start the stack with `docker compose up -d --wait` at the end, or not (TASUKE_INSTALL_START=yes|no;
                           default: ask, or no without questions)
  --tasuke-version V       Version to install, without the leading v, e.g. 1.4.2 (TASUKE_VERSION)
  --public-url URL         The installation's address, an origin: https://desk.example.com, or http://localhost:8080 to
                           try it on this machine (PUBLIC_URL)
  --acme-email EMAIL       Contact for the certificate authority, with https (ACME_EMAIL)
  --mongo bundled|external The bundled replica set (default) or an external one such as Atlas (TASUKE_MONGO);
                           external reads MONGODB_URI from the environment
  --google-client-id ID    Google Workspace sign-in OAuth client (GOOGLE_CLIENT_ID); its secret: GOOGLE_CLIENT_SECRET
  --google-domains LIST    Workspace domains allowed to sign in, comma separated (GOOGLE_WORKSPACE_DOMAINS)
  --gmail-client-id ID     Gmail OAuth client for the support mailbox (GMAIL_OAUTH_CLIENT_ID); its secret:
                           GMAIL_OAUTH_CLIENT_SECRET
  --attachments gridfs|s3  Where attachments live (ATTACHMENT_STORE, default gridfs)
  --s3-bucket NAME         With s3 (ATTACHMENT_S3_BUCKET)
  --s3-region REGION       With s3 (ATTACHMENT_S3_REGION)
  --s3-prefix PREFIX       With s3, optional (ATTACHMENT_S3_PREFIX, default attachments)
  --s3-kms-key-id KEY      With s3, optional: SSE-KMS key (ATTACHMENT_S3_KMS_KEY_ID)
  --s3-endpoint URL        With s3, optional: an S3-compatible store (ATTACHMENT_S3_ENDPOINT)
  --s3-access-key-id ID    With s3, only for a server outside AWS: static keys of an IAM user limited to the bucket
                           (TASUKE_S3_ACCESS_KEY_ID); the secret: TASUKE_S3_SECRET_ACCESS_KEY. Written to api.env as
                           AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY. Without them the SDK's default chain (an EC2
                           instance role) is used. Your own AWS_* variables and profiles are never read
  -h, --help               This help
EOF
}

die() {
  printf 'install.sh: %s\n' "$1" >&2
  exit "${2:-1}"
}

refuse() { die "$1" 2; }

# --- Options -------------------------------------------------------------------------------------------------------

non_interactive=${TASUKE_INSTALL_NONINTERACTIVE:-}
force=
start=${TASUKE_INSTALL_START:-}
mongo=${TASUKE_MONGO:-}
attachments=${ATTACHMENT_STORE:-}
google_client_id=${GOOGLE_CLIENT_ID:-}
google_domains=${GOOGLE_WORKSPACE_DOMAINS:-}
gmail_client_id=${GMAIL_OAUTH_CLIENT_ID:-}
s3_bucket=${ATTACHMENT_S3_BUCKET:-}
s3_region=${ATTACHMENT_S3_REGION:-}
s3_prefix=${ATTACHMENT_S3_PREFIX:-}
s3_kms_key_id=${ATTACHMENT_S3_KMS_KEY_ID:-}
s3_endpoint=${ATTACHMENT_S3_ENDPOINT:-}
# Never AWS_ACCESS_KEY_ID: the operator's own credentials must not end up in api.env by accident.
s3_access_key_id=${TASUKE_S3_ACCESS_KEY_ID:-}
tasuke_version=${TASUKE_VERSION:-}
public_url=${PUBLIC_URL:-}
acme_email=${ACME_EMAIL:-}
# Secrets: environment only.
mongodb_uri=${MONGODB_URI:-}
google_client_secret=${GOOGLE_CLIENT_SECRET:-}
gmail_client_secret=${GMAIL_OAUTH_CLIENT_SECRET:-}
s3_secret_access_key=${TASUKE_S3_SECRET_ACCESS_KEY:-}

need_value() {
  [ "$#" -ge 2 ] || refuse "$1 needs a value (see --help)"
}

while [ "$#" -gt 0 ]; do
  case $1 in
    --non-interactive) non_interactive=1 ;;
    --force) force=1 ;;
    --start) start=yes ;;
    --no-start) start=no ;;
    --tasuke-version) need_value "$@"; tasuke_version=$2; shift ;;
    --public-url) need_value "$@"; public_url=$2; shift ;;
    --acme-email) need_value "$@"; acme_email=$2; shift ;;
    --mongo) need_value "$@"; mongo=$2; shift ;;
    --google-client-id) need_value "$@"; google_client_id=$2; shift ;;
    --google-domains) need_value "$@"; google_domains=$2; shift ;;
    --gmail-client-id) need_value "$@"; gmail_client_id=$2; shift ;;
    --attachments) need_value "$@"; attachments=$2; shift ;;
    --s3-bucket) need_value "$@"; s3_bucket=$2; shift ;;
    --s3-region) need_value "$@"; s3_region=$2; shift ;;
    --s3-prefix) need_value "$@"; s3_prefix=$2; shift ;;
    --s3-kms-key-id) need_value "$@"; s3_kms_key_id=$2; shift ;;
    --s3-endpoint) need_value "$@"; s3_endpoint=$2; shift ;;
    --s3-access-key-id) need_value "$@"; s3_access_key_id=$2; shift ;;
    -h | --help) usage; exit 0 ;;
    *) refuse "unknown option $1 (see --help)" ;;
  esac
  shift
done

case $non_interactive in 1 | true | yes) non_interactive=1 ;; *) non_interactive= ;; esac
case $start in '' | yes | no) ;; *) refuse "TASUKE_INSTALL_START must be yes or no" ;; esac
[ -z "$mongo" ] && [ -n "$mongodb_uri" ] && mongo=external

# --- Preconditions, before any question --------------------------------------------------------------------------------

if [ ! -f compose.yaml ] || [ ! -f scripts/init.sh ]; then
  die "run it from a copy of the Compose kit (compose.yaml and scripts/init.sh next to it)"
fi
command -v openssl >/dev/null 2>&1 || die "openssl is required (scripts/init.sh generates the secrets with it)"
docker compose version >/dev/null 2>&1 || die "Docker with the Compose plugin is required (docker compose version failed)"

# Interrupted by a signal: stop (a trap that does not exit lets the script carry on), cleaning what is being written.
staging=
interrupted() {
  [ -z "$staging" ] || rm -rf "$staging"
  stty echo 2>/dev/null || :
  printf '\ninstall.sh: interrupted; nothing was replaced.\n' >&2
  exit 130
}
trap interrupted INT TERM HUP

existing=
for file in .env api.env panel.env; do
  [ -e "$file" ] && existing="$existing $file"
done
if [ -n "$existing" ] && [ -z "$force" ]; then
  refuse "this installation is already configured (exists:$existing). Nothing was changed. Edit the files, or run again with --force to rewrite them from new answers (the database credentials and the secrets files are kept)."
fi

# The raw text after NAME= on the last such line of a file; empty when missing.
raw_value() {
  [ -f "$2" ] || return 0
  grep "^$1=" "$2" | tail -n 1 | cut -d= -f2-
}

# --force: the MongoDB topology of the installation stays unless the operator chooses another (--mongo, TASUKE_MONGO
# or MONGODB_URI, or the answer to the question, whose default it becomes).
old_compose_file=$(raw_value COMPOSE_FILE .env)
case $old_compose_file in
  *compose.external-mongo.yaml*)
    if [ -z "$mongo" ]; then
      mongo=external
      if [ -z "$mongodb_uri" ]; then
        mongodb_uri=$(raw_value MONGODB_URI .env)
        mongodb_uri=${mongodb_uri#\'}
        mongodb_uri=${mongodb_uri%\'}
      fi
    fi
    ;;
esac

# --- Questions ---------------------------------------------------------------------------------------------------------

# Reads one line of standard input into $answer; stops when the input ends (piped answers ran out).
read_line() {
  answer=
  if ! IFS= read -r answer; then
    [ -n "$answer" ] || refuse "no answer for: $1 (standard input ended; use --non-interactive to take every value from flags and the environment)"
  fi
}

# ask "<question>" "<default>": prints the question on standard error, sets $answer (the default when left empty).
ask() {
  if [ -n "$2" ]; then printf '%s [%s]: ' "$1" "$2" >&2; else printf '%s: ' "$1" >&2; fi
  read_line "$1"
  [ -n "$answer" ] || answer=$2
}

# ask_secret "<question>" "<current value>": like ask, without echo on a terminal and never showing the value.
ask_secret() {
  if [ -n "$2" ]; then printf '%s [Enter keeps the current value]: ' "$1" >&2; else printf '%s: ' "$1" >&2; fi
  if [ -t 0 ]; then
    # The INT/TERM/HUP trap (interrupted) restores the echo too.
    stty -echo
    read_line "$1"
    stty echo
    printf '\n' >&2
  else
    read_line "$1"
  fi
  [ -n "$answer" ] || answer=$2
}

# ask_yes_no "<question>" yes|no: sets $answer to yes or no.
ask_yes_no() {
  while :; do
    if [ "$2" = yes ]; then ask "$1 [Y/n]" ""; else ask "$1 [y/N]" ""; fi
    case $answer in
      '') answer=$2; return 0 ;;
      y | Y | yes | YES | Yes | s | S | si | sí) answer=yes; return 0 ;;
      n | N | no | NO | No) answer=no; return 0 ;;
      *) printf '  Answer y or n.\n' >&2 ;;
    esac
  done
}

matches() {
  printf '%s' "$1" | grep -Eq "$2"
}

# Whether a value holds a line break or another control character (CR from a Windows file, tab, escape...): such a
# value could add lines to an env file, so no answer may have one.
has_control() {
  case $1 in *'
'*) return 0 ;; esac
  printf '%s' "$1" | LC_ALL=C grep -q '[[:cntrl:]]'
}

# One value per line, no quote that could end a quoted value, no backslash (the files are read by Compose).
plain() {
  case $1 in *"'"* | *'"'* | *"\\"* | *'
'*) return 1 ;; esac
  return 0
}

valid_version() { matches "$1" '^[0-9A-Za-z][0-9A-Za-z._-]*$'; }

# PUBLIC_URL rule of the API (ADR-0052): an origin, https, or http only on localhost or 127.0.0.1. One trailing slash is
# tolerated and removed.
valid_public_url() {
  set -- "${1%/}"
  matches "$1" '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$' ||
    matches "$1" '^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$'
}

valid_email() { matches "$1" '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'; }

valid_mongodb_uri() {
  plain "$1" && matches "$1" '^mongodb(\+srv)?://[^[:space:]/]+/[A-Za-z0-9_-]+([?][^[:space:]]*)?$'
}

valid_google_client_id() { matches "$1" '^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$'; }

valid_domains() { matches "$1" '^[A-Za-z0-9.-]+(,[A-Za-z0-9.-]+)*$'; }

valid_secret() { [ -n "$1" ] && plain "$1" && ! matches "$1" '[[:space:]]'; }

valid_bucket() { matches "$1" '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'; }

valid_region() { matches "$1" '^[a-z]{2}(-[a-z]+)+-[0-9]$'; }

valid_prefix() { matches "$1" '^[A-Za-z0-9!_.*()-]+(/[A-Za-z0-9!_.*()-]+)*$'; }

valid_optional_token() { [ -z "$1" ] || { plain "$1" && ! matches "$1" '[[:space:]]'; }; }

valid_endpoint() { [ -z "$1" ] || matches "$1" '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]]*)?$'; }

# value "<name>" "<question>" "<validator>" "<current>" "<error>" [secret]: interactive, asks until valid; without
# questions, refuses an invalid value. Sets $answer.
value() {
  _name=$1 _question=$2 _validator=$3 _current=$4 _error=$5 _secret=${6:-}
  if [ -n "$non_interactive" ]; then
    ! has_control "$_current" || refuse "$_name: line breaks and other control characters are not allowed"
    "$_validator" "$_current" || refuse "$_name: $_error"
    answer=$_current
    return 0
  fi
  while :; do
    if [ -n "$_secret" ]; then ask_secret "$_question" "$_current"; else ask "$_question" "$_current"; fi
    if has_control "$answer"; then
      printf '  Line breaks and other control characters are not allowed.\n' >&2
    elif "$_validator" "$answer"; then
      return 0
    else
      printf '  %s\n' "$_error" >&2
    fi
  done
}

if [ -z "$non_interactive" ]; then
  printf '\nTasuke Desk: Compose installation (docs/13-instalacion.md). Enter keeps the value in brackets.\n\n' >&2
fi

value TASUKE_VERSION "Version to install (the release, without the v; e.g. 1.4.2)" valid_version "$tasuke_version" \
  "a version such as 1.4.2 (letters, digits, '.', '_' and '-')"
tasuke_version=$answer

public_url=${public_url%/}
value PUBLIC_URL "Public address (https://desk.example.com; http://localhost:8080 for a trial on this machine)" \
  valid_public_url "$public_url" "an origin with https (https://desk.example.com), or http only for localhost or 127.0.0.1"
public_url=${answer%/}

scheme=${public_url%%://*}
host_port=${public_url#*://}
port=
case $host_port in *:*) port=${host_port##*:} ;; esac

if [ "$scheme" = https ]; then
  value ACME_EMAIL "Email for the certificate authority (Let's Encrypt notices)" valid_email "$acme_email" "an email address"
  acme_email=$answer
else
  # Caddy serves plain http on localhost and asks no certificate authority; Compose still requires the variable.
  [ -n "$acme_email" ] || acme_email=unused@localhost.invalid
fi

if [ -z "$non_interactive" ]; then
  while :; do
    ask "MongoDB: 1) bundled replica set on this server  2) external (Atlas or your own replica set)" "${mongo:-bundled}"
    case $answer in
      1 | bundled) mongo=bundled; break ;;
      2 | external) mongo=external; break ;;
      *) printf '  Answer 1 (bundled) or 2 (external).\n' >&2 ;;
    esac
  done
fi
case ${mongo:-bundled} in
  bundled) mongo=bundled ;;
  external)
    value MONGODB_URI "Connection string (mongodb+srv://user:password@cluster/tasuke?...; not shown)" valid_mongodb_uri \
      "$mongodb_uri" "a mongodb:// or mongodb+srv:// URI that names the database (…/tasuke?…), on one line, without quotes" secret
    mongodb_uri=$answer
    ;;
  *) refuse "TASUKE_MONGO / --mongo must be bundled or external" ;;
esac

google=no
if [ -n "$non_interactive" ]; then
  [ -n "$google_client_id" ] && google=yes
else
  printf '\nSign-in of the agents with Google Workspace (docs/13, step 3). It can be added later in api.env.\n' >&2
  ask_yes_no "Configure it now?" yes
  google=$answer
fi
if [ "$google" = yes ]; then
  value GOOGLE_CLIENT_ID "OAuth client ID (….apps.googleusercontent.com)" valid_google_client_id "$google_client_id" \
    "a Google OAuth client ID, ending in .apps.googleusercontent.com"
  google_client_id=$answer
  value GOOGLE_CLIENT_SECRET "OAuth client secret (not shown)" valid_secret "$google_client_secret" \
    "the client secret, on one line, without spaces or quotes" secret
  google_client_secret=$answer
  value GOOGLE_WORKSPACE_DOMAINS "Workspace domains allowed to sign in, comma separated (tuempresa.com)" valid_domains \
    "$google_domains" "one or more domains separated by commas, e.g. tuempresa.com,tuempresa.cl"
  google_domains=$answer
fi

gmail=no
if [ -n "$non_interactive" ]; then
  [ -n "$gmail_client_id" ] && gmail=yes
else
  printf '\nGmail client for the support mailbox (docs/13, "Conectar la casilla de soporte"). Optional; it can be added later.\n' >&2
  if [ -n "$gmail_client_id" ]; then ask_yes_no "Configure it now?" yes; else ask_yes_no "Configure it now?" no; fi
  gmail=$answer
fi
if [ "$gmail" = yes ]; then
  value GMAIL_OAUTH_CLIENT_ID "Gmail OAuth client ID (….apps.googleusercontent.com)" valid_google_client_id \
    "$gmail_client_id" "a Google OAuth client ID, ending in .apps.googleusercontent.com"
  gmail_client_id=$answer
  value GMAIL_OAUTH_CLIENT_SECRET "Gmail OAuth client secret (not shown)" valid_secret "$gmail_client_secret" \
    "the client secret, on one line, without spaces or quotes" secret
  gmail_client_secret=$answer
fi

if [ -z "$non_interactive" ]; then
  printf '\n' >&2
  while :; do
    ask "Attachments: 1) in MongoDB (GridFS)  2) an S3 bucket" "${attachments:-gridfs}"
    case $answer in
      1 | gridfs) attachments=gridfs; break ;;
      2 | s3) attachments=s3; break ;;
      *) printf '  Answer 1 (gridfs) or 2 (s3).\n' >&2 ;;
    esac
  done
fi
# Unset or empty means gridfs; from here on $attachments is always gridfs or s3 (anything else is refused).
case ${attachments:-gridfs} in
  gridfs) attachments=gridfs ;;
  s3)
    value ATTACHMENT_S3_BUCKET "S3 bucket" valid_bucket "$s3_bucket" "an S3 bucket name (lowercase letters, digits, '.' and '-')"
    s3_bucket=$answer
    value ATTACHMENT_S3_REGION "S3 region (e.g. sa-east-1)" valid_region "$s3_region" "a region such as us-east-1"
    s3_region=$answer
    value ATTACHMENT_S3_PREFIX "Folder of this installation in the bucket" valid_prefix "${s3_prefix:-attachments}" \
      "a key prefix without leading or trailing slash"
    s3_prefix=$answer
    value ATTACHMENT_S3_KMS_KEY_ID "SSE-KMS key (empty: SSE-S3)" valid_optional_token "$s3_kms_key_id" "a key id, ARN or alias"
    s3_kms_key_id=$answer
    value ATTACHMENT_S3_ENDPOINT "S3-compatible endpoint (empty: AWS itself)" valid_endpoint "$s3_endpoint" \
      "an http(s) URL such as http://minio:9000"
    s3_endpoint=$answer
    # Static keys only when asked for: on EC2 the instance role needs none, and the operator's own credentials are
    # never taken from the environment.
    static_keys=no
    if [ -n "$non_interactive" ]; then
      [ -z "$s3_access_key_id" ] || static_keys=yes
    else
      if [ -n "$s3_access_key_id" ]; then static_default=yes; else static_default=no; fi
      ask_yes_no "Static access keys of an IAM user for this bucket (only for a server outside AWS)?" "$static_default"
      static_keys=$answer
    fi
    if [ "$static_keys" = yes ]; then
      value TASUKE_S3_ACCESS_KEY_ID "Access key ID of that IAM user" valid_secret "$s3_access_key_id" "an access key ID"
      s3_access_key_id=$answer
      value TASUKE_S3_SECRET_ACCESS_KEY "Secret access key (not shown)" valid_secret "$s3_secret_access_key" \
        "the secret access key, on one line" secret
      s3_secret_access_key=$answer
    else
      s3_access_key_id=
      s3_secret_access_key=
    fi
    ;;
  *) refuse "ATTACHMENT_STORE / --attachments must be gridfs or s3" ;;
esac

# --force keeps ATTACHMENT_STORE_PREVIOUS and ATTACHMENT_PREVIOUS_S3_* from api.env (see below). The API refuses to start
# when they describe the new current store itself, so this refuses first, with the API's rule (attachments.config.ts,
# sameStore): GridFS is one store; two S3 stores are the same when the bucket, the prefix (without leading or trailing
# slashes, default attachments) and the endpoint (lowercase, without trailing slashes) are. The region is left out.
previous_value() { raw_value "$1" api.env | sed "s/^[[:space:]]*//; s/[[:space:]]*\$//; s/^\"\(.*\)\"\$/\1/; s/^'\(.*\)'\$/\1/"; }
trim_slashes() { printf '%s' "$1" | sed 's|^/*||; s|/*$||'; }
endpoint_key() { printf '%s' "$1" | sed 's|/*$||' | tr '[:upper:]' '[:lower:]'; }
previous_store=$(previous_value ATTACHMENT_STORE_PREVIOUS | tr '[:upper:]' '[:lower:]')
same_store=
case $previous_store in
  gridfs) [ "$attachments" = gridfs ] && same_store=yes ;;
  s3)
    if [ "$attachments" = s3 ]; then
      if grep -q '^ATTACHMENT_PREVIOUS_S3_PREFIX=' api.env 2>/dev/null; then
        previous_prefix=$(previous_value ATTACHMENT_PREVIOUS_S3_PREFIX)
      else
        previous_prefix=attachments
      fi
      [ "$(previous_value ATTACHMENT_PREVIOUS_S3_BUCKET)" = "$s3_bucket" ] &&
        [ "$(trim_slashes "$previous_prefix")" = "$(trim_slashes "$s3_prefix")" ] &&
        [ "$(endpoint_key "$(previous_value ATTACHMENT_PREVIOUS_S3_ENDPOINT)")" = "$(endpoint_key "$s3_endpoint")" ] &&
        same_store=yes
    fi
    ;;
esac
if [ -n "$same_store" ]; then
  refuse "the previous attachment store kept from api.env (ATTACHMENT_STORE_PREVIOUS) is the new store itself, and the API would not start. Nothing was changed. If the change of store is finished, remove ATTACHMENT_STORE_PREVIOUS and the ATTACHMENT_PREVIOUS_S3_* lines from api.env (docs/14-operacion/06-cambiar-el-almacen-de-adjuntos.md, step 4); otherwise choose the store the attachments move to."
fi

is_set() { if [ -n "$1" ]; then echo set; else echo 'not set'; fi; }

printf '\nConfiguration (secrets are never shown):\n'
printf '  version            %s\n' "$tasuke_version"
printf '  public address     %s\n' "$public_url"
[ "$scheme" = https ] && printf '  certificate email  %s\n' "$acme_email"
if [ "$mongo" = external ]; then
  printf '  MongoDB            external (connection string %s)\n' "$(is_set "$mongodb_uri")"
else
  printf '  MongoDB            bundled replica set\n'
fi
if [ "$google" = yes ]; then
  printf '  Google sign-in     %s for %s (secret %s)\n' "$google_client_id" "$google_domains" "$(is_set "$google_client_secret")"
else
  printf '  Google sign-in     later (api.env)\n'
fi
if [ "$gmail" = yes ]; then
  printf '  Gmail client       %s (secret %s)\n' "$gmail_client_id" "$(is_set "$gmail_client_secret")"
else
  printf '  Gmail client       later\n'
fi
if [ "$attachments" = s3 ]; then
  printf '  attachments        s3://%s/%s in %s\n' "$s3_bucket" "$s3_prefix" "$s3_region"
else
  printf '  attachments        MongoDB (GridFS)\n'
fi

if [ -z "$non_interactive" ]; then
  ask_yes_no "Write this configuration?" yes
  [ "$answer" = yes ] || die "nothing was written"
fi

# --- Files -------------------------------------------------------------------------------------------------------------

# Written in a staging folder next to the kit and moved into place only when complete.
staging=$(mktemp -d .install.XXXXXX)
trap 'rm -rf "$staging"' EXIT

# set_value <file> <name> <value>: the active NAME= line becomes NAME=value; else the first commented "# NAME=" line of
# the example; else it is appended. The value is passed through the environment, so awk never interprets it. A value
# with a control character never gets here (has_control); refusing it again keeps one env line per variable regardless.
set_value() {
  ! has_control "$3" || die "internal error: a control character in the value of $2"
  if grep -q "^$2=" "$1"; then _mode=active; elif grep -Eq "^#[[:space:]]*$2=" "$1"; then _mode=comment; else _mode=append; fi
  NAME=$2 VALUE=$3 MODE=$_mode awk '
    BEGIN { name = ENVIRON["NAME"]; line = name "=" ENVIRON["VALUE"]; mode = ENVIRON["MODE"]; done = 0 }
    !done && mode == "active" && index($0, name "=") == 1 { print line; done = 1; next }
    !done && mode == "comment" && $0 ~ ("^#[[:space:]]*" name "=") { print line; done = 1; next }
    { print }
    END { if (mode == "append") print line }
  ' "$1" > "$1.tmp"
  mv "$1.tmp" "$1"
}

# comment_out <file> <name>: the active NAME= line becomes a comment (the example's text stays as a hint).
comment_out() {
  NAME=$2 awk 'BEGIN { name = ENVIRON["NAME"] } index($0, name "=") == 1 { print "# " $0; next } { print }' "$1" > "$1.tmp"
  mv "$1.tmp" "$1"
}

# A value for an env file: as is when it is plain, in single quotes otherwise (Compose then reads it literally).
quoted() {
  if matches "$1" '^[A-Za-z0-9._@:/+=,~-]*$'; then printf '%s' "$1"; else printf "'%s'" "$1"; fi
}

cp .env.example "$staging/.env"
cp api.env.example "$staging/api.env"
cp panel.env.example "$staging/panel.env"

# --force: the database already exists with these; scripts/init.sh generates only what is still a placeholder.
for name in TASUKE_DATABASE MONGO_ROOT_USERNAME MONGO_ROOT_PASSWORD MONGO_APP_USERNAME MONGO_APP_PASSWORD MONGO_REPLICA_SET_KEY \
  TASUKE_REGISTRY TASUKE_EDGE_SUBNET CUSTOMER_PUBLIC_URL STATUS_PUBLIC_URLS ACADEMY_PUBLIC_URLS; do
  kept=$(raw_value "$name" .env)
  case $kept in '' | '<'*) ;; *) set_value "$staging/.env" "$name" "$kept" ;; esac
done

set_value "$staging/.env" TASUKE_VERSION "$tasuke_version"
set_value "$staging/.env" PUBLIC_URL "$public_url"
set_value "$staging/.env" ACME_EMAIL "$acme_email"
if [ "$scheme" = http ]; then
  # Caddy listens on the published port, which must be the one of the address (docs/13, "Prueba sin dominio").
  [ "${port:-80}" = 80 ] || set_value "$staging/.env" HTTP_PORT "$port"
elif [ -n "$port" ] && [ "$port" != 443 ]; then
  set_value "$staging/.env" HTTPS_PORT "$port"
fi
# COMPOSE_FILE: the old list (e.g. with compose.build.yaml) with the external MongoDB file added or removed.
compose_file=$old_compose_file
if [ "$mongo" = external ]; then
  case $compose_file in
    *compose.external-mongo.yaml*) ;;
    '') compose_file=compose.yaml:compose.external-mongo.yaml ;;
    *) compose_file=$compose_file:compose.external-mongo.yaml ;;
  esac
  set_value "$staging/.env" MONGODB_URI "'$mongodb_uri'"
else
  compose_file=$(printf '%s' "$compose_file" | awk -F: '{ out = ""; for (i = 1; i <= NF; i++) if ($i != "compose.external-mongo.yaml") out = out (out == "" ? "" : ":") $i; print out }')
  [ "$compose_file" != compose.yaml ] || compose_file=
fi
[ -z "$compose_file" ] || set_value "$staging/.env" COMPOSE_FILE "$compose_file"


if [ "$google" = yes ]; then
  domains_json=$(printf '%s' "$google_domains" | awk -F, '{ for (i = 1; i <= NF; i++) printf "%s\"%s\"", (i > 1 ? "," : ""), $i }')
  set_value "$staging/api.env" AGENT_IDENTITY_PROVIDERS \
    "[{\"kind\":\"GOOGLE_WORKSPACE\",\"name\":\"google\",\"displayName\":\"Google Workspace\",\"clientId\":\"$google_client_id\",\"clientSecretVariable\":\"GOOGLE_CLIENT_SECRET\",\"allowedDomains\":[$domains_json]}]"
  set_value "$staging/api.env" GOOGLE_CLIENT_SECRET "$(quoted "$google_client_secret")"
else
  comment_out "$staging/api.env" AGENT_IDENTITY_PROVIDERS
  comment_out "$staging/api.env" GOOGLE_CLIENT_SECRET
fi

if [ "$gmail" = yes ]; then
  set_value "$staging/api.env" GMAIL_OAUTH_CLIENT_ID "$gmail_client_id"
  set_value "$staging/api.env" GMAIL_OAUTH_CLIENT_SECRET "$(quoted "$gmail_client_secret")"
fi

if [ "$attachments" = s3 ]; then
  printf '\n# Attachments in S3 (docs/13, "Adjuntos"), written by scripts/install.sh.\n' >> "$staging/api.env"
  set_value "$staging/api.env" ATTACHMENT_STORE s3
  set_value "$staging/api.env" ATTACHMENT_S3_BUCKET "$s3_bucket"
  set_value "$staging/api.env" ATTACHMENT_S3_REGION "$s3_region"
  set_value "$staging/api.env" ATTACHMENT_S3_PREFIX "$s3_prefix"
  [ -z "$s3_kms_key_id" ] || set_value "$staging/api.env" ATTACHMENT_S3_KMS_KEY_ID "$s3_kms_key_id"
  [ -z "$s3_endpoint" ] || set_value "$staging/api.env" ATTACHMENT_S3_ENDPOINT "$s3_endpoint"
  if [ -n "$s3_access_key_id" ]; then
    # Static credentials of an IAM user limited to <bucket>/<prefix>/* (docs/13); an instance role needs none.
    set_value "$staging/api.env" AWS_ACCESS_KEY_ID "$s3_access_key_id"
    set_value "$staging/api.env" AWS_SECRET_ACCESS_KEY "$(quoted "$s3_secret_access_key")"
  fi
fi

# --force: ATTACHMENT_STORE_PREVIOUS and ATTACHMENT_PREVIOUS_S3_* are added to api.env by hand while the attachments move to
# another store (ADR-0072 §4, docs/14-operacion); they stay, since dropping them mid-change would hide what is not copied yet.
kept_previous=
for name in ATTACHMENT_STORE_PREVIOUS ATTACHMENT_PREVIOUS_S3_BUCKET ATTACHMENT_PREVIOUS_S3_REGION ATTACHMENT_PREVIOUS_S3_PREFIX \
  ATTACHMENT_PREVIOUS_S3_KMS_KEY_ID ATTACHMENT_PREVIOUS_S3_ENDPOINT; do
  if grep -q "^$name=" api.env 2>/dev/null; then
    [ -n "$kept_previous" ] || printf '\n# The previous attachment store during a change of store (ADR-0072), kept by scripts/install.sh --force.\n' >> "$staging/api.env"
    kept_previous=yes
    set_value "$staging/api.env" "$name" "$(raw_value "$name" api.env)"
  fi
done

# --force: the store of the academy's videos (ARTICLE_VIDEO_*, ADR-0170 §1, docs/13) is written by hand too, and stays:
# without it the videos already uploaded stop playing. So does who writes their subtitles (ADR-0179 §7). Its access keys (a server outside AWS) stay only while the
# attachments are in MongoDB; with S3, the answers above say which ones there are.
kept_names="ARTICLE_VIDEO_STORE ARTICLE_VIDEO_S3_BUCKET ARTICLE_VIDEO_S3_REGION ARTICLE_VIDEO_S3_PREFIX
  ARTICLE_VIDEO_S3_KMS_KEY_ID ARTICLE_VIDEO_S3_ENDPOINT ARTICLE_CAPTIONS_GENERATOR"
if [ "$attachments" = gridfs ] && grep -q '^ARTICLE_VIDEO_STORE=' api.env 2>/dev/null; then
  kept_names="$kept_names AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY"
fi
for name in $kept_names; do
  if grep -q "^$name=" api.env 2>/dev/null; then set_value "$staging/api.env" "$name" "$(raw_value "$name" api.env)"; fi
done

# Validated before anything is replaced: the staged files next to links to the kit's Compose files (only a check; the
# paths it resolves are not used).
for compose in compose*.yaml; do
  ln -s "../$compose" "$staging/$compose"
done
if ! (cd "$staging" && docker compose config --quiet); then
  die "docker compose config rejected the new configuration (see above); nothing was replaced."
fi

for file in .env api.env panel.env; do
  mv "$staging/$file" "$file"
done
rm -rf "$staging"
staging=
trap - EXIT
printf '\nWrote .env, api.env and panel.env (readable by this user only).\n'

# The MongoDB passwords and the installation's keys: generated once, never replaced (scripts/init.sh).
TASUKE_INIT_SKIP_NEXT_STEPS=1 sh ./scripts/init.sh

# --- Validate, maybe start, and what is left ---------------------------------------------------------------------------

if ! docker compose config --quiet; then
  die "docker compose config rejected the configuration (see above). Fix .env or api.env, or run ./scripts/install.sh --force."
fi
printf 'docker compose config: the configuration is valid.\n'

if [ -z "$start" ]; then
  if [ -n "$non_interactive" ]; then
    start=no
  else
    printf '\nThe images come from %s (docker login ghcr.io first while the packages are private, docs/13 step 1).\n' \
      "$(raw_value TASUKE_REGISTRY .env | grep . || echo ghcr.io/scabezas632)" >&2
    ask_yes_no "Start the stack now (docker compose up -d --wait)?" no
    start=$answer
  fi
fi
if [ "$start" = yes ]; then
  docker compose up -d --wait || die "the stack did not become healthy: docker compose ps, docker compose logs api, and docker compose run --rm api doctor"
fi

sh ./scripts/next-steps.sh
