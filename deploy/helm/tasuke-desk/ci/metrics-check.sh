#!/bin/sh
# SP-14: what the chart renders for the operational metrics that kubeconform cannot check. The ServiceMonitor needs the
# Prometheus Operator's CRD, which kubeconform has no schema for, so it is rendered here and its selector is compared with
# the labels of the metrics Service it must find; api.metrics.port is refused when it is not a port or is the API's own;
# and METRICS_HOST is the chart's 0.0.0.0, which api.env cannot change.
# Run from the repository root: sh deploy/helm/tasuke-desk/ci/metrics-check.sh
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
  helm template tasuke-desk "$CHART" -n tasuke -f "$CHART/ci/ci-values.yaml" --set api.metrics.serviceMonitor.enabled=true "$@"
}

# The `key: value` lines of the mapping under the first line that ends in `<key>:`, read from stdin, without their indent.
mapping_under() {
  awk -v key="$1:" '
    found { match($0, /^ */); if (RLENGTH <= indent) exit; sub(/^ +/, ""); print; next }
    { line = $0; sub(/^ +/, "", line) }
    line == key { found = 1; match($0, /^ */); indent = RLENGTH }
  '
}

# ServiceMonitor selector = metrics Service labels: otherwise the Prometheus Operator finds no target and nothing says so.
if ! render --show-only templates/servicemonitor.yaml > "$OUT" 2>&1; then
  fail "the ServiceMonitor does not render"
  sed 's/^/      /' "$OUT" | head -3
else
  selector=$(mapping_under matchLabels < "$OUT")
  endpoint_port=$(awk '/^ *- port:/ { print $3; exit }' "$OUT")
  if ! render --show-only templates/services.yaml > "$OUT" 2>&1; then
    fail "the Services do not render"
    sed 's/^/      /' "$OUT" | head -3
    : > "$OUT"
  fi
  service=$(awk 'BEGIN { RS = "---" } /name: tasuke-desk-api-metrics/ { print }' "$OUT")
  labels=$(printf '%s\n' "$service" | mapping_under labels)
  ports=$(printf '%s\n' "$service" | awk '/^ *- name:/ { print $3 }')
  if [ -z "$selector" ]; then
    fail "the ServiceMonitor selects no label"
  else
    missing=$(printf '%s\n' "$selector" | while IFS= read -r label; do printf '%s\n' "$labels" | grep -qxF -- "$label" || echo "$label"; done)
    if [ -n "$missing" ]; then
      fail "the ServiceMonitor selects labels the metrics Service does not have"
      printf '%s\n' "$missing" | sed 's/^/      /'
    else
      echo "ok    the ServiceMonitor selects the metrics Service"
    fi
  fi
  if [ -z "$endpoint_port" ]; then
    fail "the ServiceMonitor scrapes no named port"
  elif printf '%s\n' "$ports" | grep -qxF -- "$endpoint_port"; then
    echo "ok    the ServiceMonitor scrapes a port the metrics Service names ($endpoint_port)"
  else
    fail "the ServiceMonitor scrapes the port '$endpoint_port', which the metrics Service does not name"
  fi
fi

# The API's own port, as the chart renders it (the PORT of the API container): never a copy of the tasuke.apiPort helper.
api_port=$(render --show-only templates/api-deployment.yaml | awk '/- name: PORT$/ { getline; gsub(/[^0-9]/, ""); print; exit }')
[ -n "$api_port" ] || fail "the API Deployment renders no PORT"

# METRICS_HOST is the chart's: the Service and the scraper reach the pod's own address.
if render --show-only templates/api-deployment.yaml | grep -A1 -- '- name: METRICS_HOST$' | grep -qF 'value: "0.0.0.0"'; then
  echo "ok    the API listens for the metrics on 0.0.0.0 (METRICS_HOST)"
else
  fail "the API Deployment does not set METRICS_HOST to 0.0.0.0"
fi

# render_case <name> <expected error, or - when it renders> [helm args...]
render_case() {
  name=$1 expected=$2
  shift 2
  if render "$@" > "$OUT" 2>&1; then
    if [ "$expected" = "-" ]; then echo "ok    $name"; else fail "$name (rendered)"; fi
  elif [ "$expected" != "-" ] && grep -qF -- "$expected" "$OUT"; then
    echo "ok    $name"
  else
    fail "$name"
    grep -E 'Error' "$OUT" | head -3 | sed 's/^/      /'
  fi
}

render_case "api.metrics.port 9464 (a YAML number) renders" - --set api.metrics.port=9464
render_case "api.metrics.port the API's own port ($api_port) is refused" "not $api_port, the API's own port" --set api.metrics.port="$api_port"
render_case "api.metrics.port out of range is refused" "must be from 1 to 65535" --set api.metrics.port=70000
render_case "api.metrics.port 0 is refused" "must be from 1 to 65535" --set api.metrics.port=0
render_case "api.metrics.port that is not a number is refused" "must be a port number" --set-string api.metrics.port=metrics
render_case "api.metrics.port with a decimal part is refused" "must be a port number" --set-string api.metrics.port=9464.5
render_case "api.env.METRICS_HOST is refused" "api.env must not set METRICS_HOST" --set api.env.METRICS_HOST=127.0.0.1

[ "$failures" -eq 0 ] || { echo "$failures case(s) failed"; exit 1; }
echo "all cases passed"
