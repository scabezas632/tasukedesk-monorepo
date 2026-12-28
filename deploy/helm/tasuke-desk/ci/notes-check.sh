#!/bin/sh
# SP-13b: what NOTES.txt tells the operator after `helm install`, for each example values file. `helm template` does not render
# NOTES; `helm install --dry-run=client` does, without a cluster. Each case checks lines that must and must not appear.
# Run from the repository root: sh deploy/helm/tasuke-desk/ci/notes-check.sh
set -eu

CHART=${CHART:-deploy/helm/tasuke-desk}
OUT=$(mktemp)
NOTES=$(mktemp)
trap 'rm -f "$OUT" "$NOTES"' EXIT
failures=0

# case <name> <values file> <newline-separated fixed strings that must appear> <...that must not appear, or -> [helm args...]
case_() {
  name=$1 values=$2 must=$3 mustnot=$4
  shift 4
  if ! helm install tasuke-desk "$CHART" -n tasuke -f "$CHART/ci/$values.yaml" --dry-run=client "$@" > "$OUT" 2>&1; then
    echo "FAIL  $name (render failed)"
    grep -E 'Error' "$OUT" | head -3 | sed 's/^/      /'
    failures=$((failures + 1))
    return
  fi
  awk 'found { print } /^NOTES:$/ { found = 1 }' "$OUT" > "$NOTES"
  missing=$(printf '%s\n' "$must" | while IFS= read -r line; do [ -z "$line" ] || grep -qF -- "$line" "$NOTES" || echo "missing: $line"; done)
  present=$( [ "$mustnot" = "-" ] || printf '%s\n' "$mustnot" | while IFS= read -r line; do [ -z "$line" ] || ! grep -qF -- "$line" "$NOTES" || echo "unexpected: $line"; done)
  if [ -n "$missing$present" ]; then
    echo "FAIL  $name"
    printf '%s\n%s\n' "$missing" "$present" | grep -v '^$' | sed 's/^/      /'
    failures=$((failures + 1))
  else
    echo "ok    $name"
  fi
}

case_ "two names, existing Secrets, BOOTSTRAP_ADMIN_*: no setup code, the ALB address to point the DNS at" ci-values \
"Panel: https://desk.example.com
API:   https://api.desk.example.com/v1
kubectl get ingress tasuke-desk -n tasuke
TLS: the ALB ends TLS with the ACM certificate arn:aws:acm:
helm test tasuke-desk -n tasuke --logs
https://desk.example.com/auth/oidc/callback
Gmail OAuth client (example-mailboxes.apps.googleusercontent.com) authorizes this redirect URI:
https://desk.example.com/mailboxes/callback
Organización › Casillas de correo" \
"installation_setup_code
Email channel (optional)
Back up the Secret"

case_ "one public address with external-dns and generated keys" single-address-values \
"Panel: https://desk.example.com
external-dns creates and keeps the record of the host
helm test tasuke-desk -n tasuke --logs
open https://desk.example.com/setup
kubectl logs -n tasuke deploy/tasuke-desk-api | grep installation_setup_code
https://desk.example.com/auth/oidc/callback
Email channel (optional): set api.gmail.clientId
https://desk.example.com/mailboxes/callback
Organización › Casillas de correo
Back up the Secret tasuke-desk-generated" \
"kubectl get ingress
kubectl port-forward"

case_ "an address for the customers: named, and its record is to be created too" ci-values \
"Customers: https://academia.example.com
create the records yourself" \
"-" --set customerPublicUrl=https://academia.example.com

case_ "an address for the customers beside one public address with external-dns" single-address-values \
"Customers: https://academia.example.com
external-dns creates and keeps the records of the hosts" \
"-" --set customerPublicUrl=https://academia.example.com

case_ "domains for the status pages: named, and their records are to be created too" ci-values \
"Status pages: https://status.example.com, https://status.example.org
create the records yourself" \
"Customers:" --set-json 'statusPublicUrls=["https://status.example.com","https://status.example.org"]'

case_ "a domain for the status pages beside one public address with external-dns" single-address-values \
"Status pages: https://status.example.com
external-dns creates and keeps the records of the hosts" \
"-" --set-json 'statusPublicUrls=["https://status.example.com"]'

case_ "a domain for a portal of the academy: named, and its record is to be created too" ci-values \
"Academy portals: https://academy.example.com
create the records yourself" \
"Status pages:" --set-json 'academyPublicUrls=["https://academy.example.com"]'

case_ "port-forward without an Ingress" port-forward-values \
"Panel: http://localhost:3001
kubectl port-forward -n tasuke svc/tasuke-desk-panel 3001:80
open http://localhost:3001/setup
http://localhost:3001/auth/oidc/callback
http://localhost:3001/mailboxes/callback
helm test tasuke-desk -n tasuke --logs" \
"DNS and TLS:
API:   "

case_ "no test pod: no helm test line" single-address-values \
"Panel: https://desk.example.com" \
"helm test" --set doctor.helmTest=false

case_ "no certificate ARN: says the controller must find one" single-address-values \
"no ingress.certificateArn" \
"ends TLS with the ACM certificate" --set ingress.certificateArn=

case_ "BOOTSTRAP_ADMIN_SUBJECT left empty in api.env: nobody is named, so the setup code is read" single-address-values \
"grep installation_setup_code" \
"-" --set-string api.env.BOOTSTRAP_ADMIN_SUBJECT=

case_ "BOOTSTRAP_ADMIN_SUBJECT given through api.extraEnv: no setup code is offered" single-address-values \
"Panel: https://desk.example.com" \
"installation_setup_code" --set-json 'api.extraEnv=[{"name":"BOOTSTRAP_ADMIN_SUBJECT","value":"100000000000000000000"}]'

case_ "hosted mode never offers a setup code" ci-values \
"Panel: https://desk.example.com" \
"installation_setup_code" --set api.env.BOOTSTRAP_ADMIN_SUBJECT= --set api.env.TENANCY_MODE=hosted

case_ "SP-14: operational metrics on, scraped from the monitoring namespace" ci-values \
"Operational metrics (docs/14): each API pod serves them on port 9464 (/metrics)
tasuke-desk-api-metrics, never through the Ingress
  kubectl port-forward -n tasuke deploy/tasuke-desk-api 9464
  curl -s localhost:9464/metrics" \
"no scraper in the cluster can reach that port
9464 && curl"

case_ "SP-14: metrics behind the NetworkPolicy with nobody allowed: says no scraper can reach them" ci-values \
"no scraper in the cluster can reach that port" \
"-" --set-json 'api.metrics.allowedFrom=[]'

case_ "SP-14: metrics off by default: not mentioned" single-address-values \
"Panel: https://desk.example.com" \
"Operational metrics"

[ "$failures" -eq 0 ] || { echo "$failures case(s) failed"; exit 1; }
echo "all cases passed"
