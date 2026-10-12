#!/bin/sh
# ADR-0052: what the chart does with its generated Secret on installs and upgrades, without a cluster. `lookup` answers nothing under `helm template`, so
# the value `lookupStubs` (test only) stands in for the Secrets that exist, and `--is-upgrade` plays an upgrade. Each case renders the single-address
# example and checks that the render succeeds or fails, and what it holds. Run from the repository root: sh deploy/helm/tasuke-desk/ci/generated-secrets-matrix.sh
set -eu

CHART=${CHART:-deploy/helm/tasuke-desk}
VALUES="$CHART/ci/single-address-values.yaml"
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT
failures=0

# b64 of "x": what a stubbed key holds.
API_ALL='{"MONGODB_URI":"eA==","AGENT_TOKEN_SIGNING_KEY":"eA==","AGENT_TOKEN_KEY_ID":"eA==","AGENT_SESSION_TOKEN_SECRET":"eA==","SECRET_SEALING_KEYS":"eA==","SECRET_SEALING_ACTIVE_KEY_ID":"eA=="}'
API_URI='{"MONGODB_URI":"eA=="}'
PANEL='{"NUXT_SESSION_PASSWORD":"eA=="}'
GENERATED='{"AGENT_TOKEN_SIGNING_KEY":"a2VwdA==","AGENT_TOKEN_KEY_ID":"a2VwdA==","AGENT_SESSION_TOKEN_SECRET":"a2VwdA==","SECRET_SEALING_KEYS":"a2VwdA==","SECRET_SEALING_ACTIVE_KEY_ID":"a2VwdA==","NUXT_SESSION_PASSWORD":"a2VwdA=="}'

# case <name> <expect: ok|fail> <pattern that must appear (output or error)> <pattern that must not appear, or -> <helm args...>
case_() {
  name=$1 expect=$2 must=$3 mustnot=$4
  shift 4
  if helm template tasuke-desk "$CHART" -n tasuke -f "$VALUES" "$@" > "$OUT" 2>&1; then got=ok; else got=fail; fi
  if [ "$got" != "$expect" ] || ! grep -qE -- "$must" "$OUT" || { [ "$mustnot" != "-" ] && grep -qE -- "$mustnot" "$OUT"; }; then
    echo "FAIL  $name (expected $expect, got $got)"
    sed 's/^/      /' "$OUT" | grep -E 'Error|kind: Secret|tasuke-desk-generated' | head -5
    failures=$((failures + 1))
  else
    echo "ok    $name"
  fi
}

case_ "install, nothing exists: generated and used by the API and the panel" ok \
  'name: tasuke-desk-generated' - --set-json "lookupStubs={}"
case_ "upgrade, the generated Secret exists: its values are kept" ok \
  'AGENT_TOKEN_SIGNING_KEY: "a2VwdA=="' - --is-upgrade --set-json "lookupStubs={\"tasuke-desk-generated\":$GENERATED}"
case_ "upgrade of a release whose Secrets hold every key: nothing generated nor required" ok \
  'name: tasuke-api' 'tasuke-desk-generated' --is-upgrade --set panel.existingSecret=tasuke-panel \
  --set-json "lookupStubs={\"tasuke-api\":$API_ALL,\"tasuke-panel\":$PANEL}"
case_ "upgrade with keys nobody holds any more: refused, naming them" fail \
  'no Secret of the operator holds AGENT_TOKEN_SIGNING_KEY, .*NUXT_SESSION_PASSWORD' - --is-upgrade --set-json "lookupStubs={\"tasuke-api\":$API_URI}"
case_ "the same with createOnUpgrade: generated knowingly" ok \
  'name: tasuke-desk-generated' - --is-upgrade --set generatedSecrets.createOnUpgrade=true --set-json "lookupStubs={\"tasuke-api\":$API_URI}"
case_ "upgrade, API keys held, no panel Secret: refused for the session password only" fail \
  'holds NUXT_SESSION_PASSWORD:' - --is-upgrade --set-json "lookupStubs={\"tasuke-api\":$API_ALL}"
case_ "install, the operator holds every key: nothing generated" ok \
  'name: tasuke-api' 'tasuke-desk-generated' --set panel.existingSecret=tasuke-panel \
  --set-json "lookupStubs={\"tasuke-api\":$API_ALL,\"tasuke-panel\":$PANEL}"
case_ "a panel Secret without NUXT_SESSION_PASSWORD and nothing generated: refused" fail \
  'has no NUXT_SESSION_PASSWORD' - --set generatedSecrets.enabled=false --set panel.existingSecret=tasuke-panel \
  --set-json "lookupStubs={\"tasuke-api\":$API_ALL,\"tasuke-panel\":{\"OTHER\":\"eA==\"}}"
case_ "a panel Secret without NUXT_SESSION_PASSWORD: the generated one is used" ok \
  'key: NUXT_SESSION_PASSWORD' - --set panel.existingSecret=tasuke-panel --set-json "lookupStubs={\"tasuke-panel\":{\"OTHER\":\"eA==\"}}"
case_ "generatedSecrets off and no panel Secret: refused" fail \
  'panel.existingSecret is required' - --set generatedSecrets.enabled=false --set-json "lookupStubs={}"

[ "$failures" -eq 0 ] || { echo "$failures case(s) failed"; exit 1; }
echo "all cases passed"
