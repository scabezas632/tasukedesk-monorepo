#!/bin/sh
# What the chart renders for the optional addresses of the customers: customerPublicUrl (ADR-0170 §8), the one of the public
# pages, statusPublicUrls (ADR-0173 §8), the domains for the status pages, and academyPublicUrls (ADR-0176 §2), those for the
# portals of the academy. The API gets CUSTOMER_PUBLIC_URL, STATUS_PUBLIC_URLS and ACADEMY_PUBLIC_URLS, and the Ingress gives those hosts to the API alone, in both address modes, with their certificate and
# their DNS records. Unset, nothing of it; and the chart refuses a host that is already in use, as the API does at startup.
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

# The variables of the API, the names of the certificate and of the DNS records, and `<host> <path> <service>` per rule.
address() {
  awk '
    /^ *- name: CUSTOMER_PUBLIC_URL$/ { getline; print "env " $2 }
    /^ *- name: STATUS_PUBLIC_URLS$/ { getline; sub(/^ *value: /, ""); print "status " $0 }
    /^ *- name: ACADEMY_PUBLIC_URLS$/ { getline; sub(/^ *value: /, ""); print "academy " $0 }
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

expect "domains for the status pages: the whole host of each goes to the API" "status https://status.example.com, https://status.example.org
dns desk.example.com,status.example.com,status.example.org
tls desk.example.com
tls status.example.com
tls status.example.org
desk.example.com /v1 tasuke-desk-api
desk.example.com / tasuke-desk-panel
status.example.com / tasuke-desk-api
status.example.org / tasuke-desk-api" single-address-values --set-json 'statusPublicUrls=["https://status.example.com/","https://status.example.org"]'

expect "a domain for the status pages beside the two names and the address for the customers" "env https://academia.example.com
status https://status.example.com
dns desk.example.com,api.desk.example.com,academia.example.com,status.example.com
tls desk.example.com
tls api.desk.example.com
tls academia.example.com
tls status.example.com
desk.example.com / tasuke-desk-panel
api.desk.example.com / tasuke-desk-api
academia.example.com / tasuke-desk-api
status.example.com / tasuke-desk-api" ci-values --set customerPublicUrl=https://academia.example.com --set-json 'statusPublicUrls=["https://status.example.com"]'

expect "domains for the portals of the academy beside every other name" "env https://academia.example.com
status https://status.example.com
academy https://academy.example.com, https://academy.example.org
dns desk.example.com,academia.example.com,status.example.com,academy.example.com,academy.example.org
tls desk.example.com
tls academia.example.com
tls status.example.com
tls academy.example.com
tls academy.example.org
desk.example.com /v1 tasuke-desk-api
desk.example.com / tasuke-desk-panel
academia.example.com / tasuke-desk-api
status.example.com / tasuke-desk-api
academy.example.com / tasuke-desk-api
academy.example.org / tasuke-desk-api" single-address-values --set customerPublicUrl=https://academia.example.com \
  --set-json 'statusPublicUrls=["https://status.example.com"]' --set-json 'academyPublicUrls=["https://academy.example.com/","https://academy.example.org"]'

for address in http://academia.example.com https://academia.example.com/cursos https://Academia.example.com academia.example.com; do
  refused "not an https origin in lower case: $address" "customerPublicUrl must be an https origin" single-address-values --set "customerPublicUrl=$address"
done
refused "the address of the installation" "customerPublicUrl must be another name than the installation's (desk.example.com)" \
  single-address-values --set customerPublicUrl=https://desk.example.com
refused "the name of the API" "customerPublicUrl must be another name than the installation's (api.desk.example.com)" \
  ci-values --set customerPublicUrl=https://api.desk.example.com
refused "the variable in api.env" "api.env must not set CUSTOMER_PUBLIC_URL" \
  single-address-values --set api.env.CUSTOMER_PUBLIC_URL=https://academia.example.com

for address in http://status.example.com https://status.example.com/ibuilder https://Status.example.com status.example.com; do
  refused "a domain that is not an https origin in lower case: $address" "each of statusPublicUrls must be an https origin" \
    single-address-values --set-json "statusPublicUrls=[\"https://status.example.org\",\"$address\"]"
done
refused "domains that are not a list" "statusPublicUrls must be a list" single-address-values --set statusPublicUrls=https://status.example.com
refused "a domain with the name of the installation" "statusPublicUrls: desk.example.com is already in use" \
  single-address-values --set-json 'statusPublicUrls=["https://desk.example.com"]'
refused "a domain with the name of the API" "statusPublicUrls: api.desk.example.com is already in use" \
  ci-values --set-json 'statusPublicUrls=["https://api.desk.example.com:8443"]'
refused "a domain with the name of the address for the customers" "statusPublicUrls: academia.example.com is already in use" \
  single-address-values --set customerPublicUrl=https://academia.example.com --set-json 'statusPublicUrls=["https://academia.example.com"]'
refused "the same domain twice" "statusPublicUrls: status.example.com is already in use" \
  single-address-values --set-json 'statusPublicUrls=["https://status.example.com","https://status.example.com/"]'
refused "the domains in api.env" "api.env must not set STATUS_PUBLIC_URLS" \
  single-address-values --set api.env.STATUS_PUBLIC_URLS=https://status.example.com

refused "a portal that is not an https origin in lower case" "each of academyPublicUrls must be an https origin" \
  single-address-values --set-json 'academyPublicUrls=["https://academy.example.com/cursos"]'
refused "portals that are not a list" "academyPublicUrls must be a list" single-address-values --set academyPublicUrls=https://academy.example.com
for taken in desk.example.com academia.example.com status.example.com academy.example.com; do
  refused "a portal with a name in use: $taken" "academyPublicUrls: $taken is already in use" \
    single-address-values --set customerPublicUrl=https://academia.example.com --set-json 'statusPublicUrls=["https://status.example.com"]' \
    --set-json "academyPublicUrls=[\"https://academy.example.com\",\"https://$taken\"]"
done
refused "the portals in api.env" "api.env must not set ACADEMY_PUBLIC_URLS" \
  single-address-values --set api.env.ACADEMY_PUBLIC_URLS=https://academy.example.com

[ "$failures" -eq 0 ] || { echo "$failures case(s) failed"; exit 1; }
echo "all cases passed"
