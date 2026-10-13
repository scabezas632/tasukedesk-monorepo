#!/bin/sh
# What is left after `./scripts/init.sh` (SP-13b, docs/13-instalacion.md), for the production Compose kit. Read-only: it
# prints the steps with this installation's own values and changes nothing. init.sh runs it last; run it again any time:
#
#   ./scripts/next-steps.sh
#
# It reads PUBLIC_URL from .env and never prints a secret.
set -eu

cd "$(dirname "$0")/.."

# The last NAME=value line of a file, without surrounding quotes; empty when the file or the line is missing.
value_of() {
  [ -f "$2" ] || return 0
  grep "^$1=" "$2" | tail -n 1 | cut -d= -f2- | tr -d "\"'"
}

# Whether a file still holds a <placeholder> of its example on a line that is not a comment.
has_placeholder() {
  [ -f "$1" ] && grep -v '^[[:space:]]*#' "$1" | grep -q '<[^>]*>'
}

public_url=$(value_of PUBLIC_URL .env)
case $public_url in
  '' | *'<'*) public_url='<PUBLIC_URL>' ;;
esac

step=0
say() {
  step=$((step + 1))
  printf '%2d. %s\n' "$step" "$1"
  shift
  for line in "$@"; do printf '      %s\n' "$line"; done
}

echo
echo "Next steps (docs/13-instalacion.md):"
if has_placeholder .env || has_placeholder api.env; then
  say "Replace every <placeholder> left in .env (PUBLIC_URL, ACME_EMAIL, TASUKE_VERSION) and api.env (the Google client)."
fi
if [ -z "$(value_of AGENT_IDENTITY_PROVIDERS api.env)" ]; then
  say "Sign-in is not configured yet, and the first administrator claims the installation by signing in: create the" \
    "Google OAuth client (docs/13, step 3), set AGENT_IDENTITY_PROVIDERS and GOOGLE_CLIENT_SECRET in api.env (the" \
    "commented lines show the shape), then docker compose up -d. Its authorized redirect URI:" "$public_url/auth/oidc/callback"
else
  say "In Google Cloud, give the OAuth client this authorized redirect URI:" "$public_url/auth/oidc/callback"
fi
say "Start the stack:" "docker compose up -d --wait"
say "Diagnose the installation (exit 0 all good, 1 a failure, 2 warnings only; docs/14-operacion.md):" "docker compose run --rm api doctor"
say "Claim the installation as its first administrator with the setup code of the API log (valid 24 hours):" \
  "docker compose logs api | grep installation_setup_code" "then open $public_url/setup, enter the code and sign in with Google."
if [ -n "$(value_of GMAIL_OAUTH_CLIENT_ID api.env)" ]; then
  say "In Google Cloud, give the Gmail OAuth client (GMAIL_OAUTH_CLIENT_ID) this authorized redirect URI:" "$public_url/mailboxes/callback"
else
  say "Email channel (optional): set GMAIL_OAUTH_CLIENT_ID and GMAIL_OAUTH_CLIENT_SECRET in api.env; that OAuth client's redirect URI is:" \
    "$public_url/mailboxes/callback"
fi
say "In the panel: create the first product (Organización › Productos), then connect the support mailbox in" \
  "Organización › Casillas de correo, signing in with the mailbox's own Google account."
say "Back up api.secrets.env and panel.secrets.env apart from the database backups (docs/14-operacion.md)."
