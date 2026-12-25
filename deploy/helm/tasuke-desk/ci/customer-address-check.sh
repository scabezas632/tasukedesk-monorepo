#!/bin/sh
# What the chart renders for customerPublicUrl (ADR-0170 §8), the optional address for the customers: the API gets
# CUSTOMER_PUBLIC_URL, and the Ingress gives that host to the API alone, in both address modes, with its certificate and
# its DNS record. Unset, nothing of it; and the chart refuses the host of the installation, as the API does at startup.
# Run from the repository root: sh deploy/helm/tasuke-desk/ci/customer-address-check.sh
set -eu

CHART=${CHART:-deploy/helm/tasuke-desk}
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT
failures=0

fail() {
  echo "FAIL  $1"
  failures=$((failures + 1))
}

render() {
  values=$1
  shift
  helm template tasuke-desk "$CHART" -n tasuke -f "$CHART/ci/$values.yaml" --show-only templates/api-deployment.yaml \
    --show-only templates/ingress.yaml --set ingress.externalDns.enabled=true "$@"
}

# The variable of the API, the names of the certificate and of the DNS records, and `<host> <path> <service>` per rule.
address() {
  awk '
    /^ *- name: CUSTOMER_PUBLIC_URL$/ { getline; print "env " $2 }
    /external-dns.alpha.kubernetes.io\/hostname:/ { print "dns " $2 }
    /^ *- hosts:$/ { in_tls = 1; next }
    in_tls && /^ *- "/ { print "tls " $2; next }
    { in_tls = 0 }
    /^ *- host: / { host = $3 }
    /^ *- path: / { path = $3 }
    /^ *name: tasuke-desk-(api|panel)$/ && path != "" { print host " " path " " $2; path = "" }
  ' "$OUT" | tr -d '"'
}

# expect <name> <expected lines> <values file> [helm args...]
expect() {
  name=$1 expected=$2
  shift 2
  if ! render "$@" > "$OUT" 2>&1; then
    fail "$name (does not render)"
    grep -E 'Error' "$OUT" | head -3 | sed 's/^/      /'
    return
  fi
  actual=$(address)
  if [ "$actual" = "$expected" ]; then
    echo "ok    $name"
  else
    fail "$name"
    printf 'expected:\n%s\nrendered:\n%s\n' "$expected" "$actual" | sed 's/^/      /'
  fi
}

# refused <name> <expected error> <values file> [helm args...]
refused() {
  name=$1 expected=$2
  shift 2
  if render "$@" > "$OUT" 2>&1; then
    fail "$name (rendered)"
  elif grep -qF -- "$expected" "$OUT"; then
    echo "ok    $name"
  else
    fail "$name"
    grep -E 'Error' "$OUT" | head -3 | sed 's/^/      /'
  fi
}

expect "unset: only the address of the installation" "dns desk.example.com
tls desk.example.com
desk.example.com /v1 tasuke-desk-api
desk.example.com / tasuke-desk-panel" single-address-values

expect "beside one public address: its whole host goes to the API" "env https://academia.example.com
dns desk.example.com,academia.example.com
tls desk.example.com
tls academia.example.com
desk.example.com /v1 tasuke-desk-api
desk.example.com / tasuke-desk-panel
academia.example.com / tasuke-desk-api" single-address-values --set customerPublicUrl=https://academia.example.com/

expect "beside the two names of the panel and the API" "env https://academia.example.com
dns desk.example.com,api.desk.example.com,academia.example.com
tls desk.example.com
tls api.desk.example.com
tls academia.example.com
desk.example.com / tasuke-desk-panel
api.desk.example.com / tasuke-desk-api
academia.example.com / tasuke-desk-api" ci-values --set customerPublicUrl=https://academia.example.com

for address in http://academia.example.com https://academia.example.com/cursos https://Academia.example.com academia.example.com; do
  refused "not an https origin in lower case: $address" "customerPublicUrl must be an https origin" single-address-values --set "customerPublicUrl=$address"
done
refused "the address of the installation" "customerPublicUrl must be another name than the installation's (desk.example.com)" \
  single-address-values --set customerPublicUrl=https://desk.example.com
refused "the name of the API" "customerPublicUrl must be another name than the installation's (api.desk.example.com)" \
  ci-values --set customerPublicUrl=https://api.desk.example.com
refused "the variable in api.env" "api.env must not set CUSTOMER_PUBLIC_URL" \
  single-address-values --set api.env.CUSTOMER_PUBLIC_URL=https://academia.example.com

[ "$failures" -eq 0 ] || { echo "$failures case(s) failed"; exit 1; }
echo "all cases passed"
