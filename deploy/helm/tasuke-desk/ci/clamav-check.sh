#!/bin/sh
# ADR-0193 §6: what the chart renders for the optional antivirus that kubeconform cannot check. Nothing of it exists by
# default; with clamav.enabled the API and its doctor are told where it listens, and they are the only ones its
# NetworkPolicy lets in; api.env cannot say otherwise; and its settings are the ones of the Compose kit, AlertEncrypted
# and AlertExceedsMax among them (without them ClamAV calls clean a file it could not open). And a new version of the
# chart does not replace its pod.
# Run from the repository root: sh deploy/helm/tasuke-desk/ci/clamav-check.sh
set -eu

CHART=${CHART:-deploy/helm/tasuke-desk}
COMPOSE=${COMPOSE:-deploy/compose}
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT
failures=0

ok() { echo "ok    $1"; }
fail() {
  echo "FAIL  $1"
  failures=$((failures + 1))
}

render() {
  helm template tasuke-desk "$CHART" -n tasuke -f "$CHART/ci/ci-values.yaml" "$@"
}

# The value the chart gives a variable of the containers read from stdin.
env_value() {
  awk -v name="- name: $1" '{ line = $0; sub(/^ +/, "", line) } line == name { getline; sub(/^ *value: */, ""); gsub(/"/, ""); print; exit }'
}

render > "$OUT"
if grep -qiE 'clamav|MALWARE_SCANNER' "$OUT"; then fail "something of the antivirus renders by default"; else ok "nothing of the antivirus renders by default"; fi

on() { render --set clamav.enabled=true "$@"; }

service=$(on --show-only templates/clamav.yaml | awk '$0 == "kind: Service" { found = 1 } found && /^  name:/ { print $2; exit }')
for template in api-deployment tests/doctor-pod; do
  if ! on --show-only "templates/$template.yaml" > "$OUT" 2>&1; then
    fail "templates/$template.yaml does not render"
    sed 's/^/      /' "$OUT" | head -3
    continue
  fi
  told="$(env_value MALWARE_SCANNER < "$OUT") $(env_value CLAMAV_HOST < "$OUT"):$(env_value CLAMAV_PORT < "$OUT")"
  if [ "$told" = "clamav $service:3310" ]; then ok "$template asks the Service of the antivirus"; else fail "$template is told '$told', and the Service is $service:3310"; fi

  # Its component, as its own pods carry it, is one the NetworkPolicy lets in.
  component=$(awk '/app.kubernetes.io\/component:/ { last = $2 } END { print last }' "$OUT")
  if on --show-only templates/clamav.yaml | awk 'BEGIN { RS = "---" } /kind: NetworkPolicy/ { sub(/.*ingress:/, ""); print }' | grep -qxE " *app.kubernetes.io/component: $component"; then
    ok "the NetworkPolicy of the antivirus lets '$component' in"
  else
    fail "the NetworkPolicy of the antivirus does not let '$component' in"
  fi
done

peers=$(on --show-only templates/clamav.yaml | awk 'BEGIN { RS = "---" } /kind: NetworkPolicy/ { sub(/.*ingress:/, ""); print }' | grep -c 'app.kubernetes.io/component:')
if [ "$peers" -eq 2 ]; then ok "nobody else is let in"; else fail "the NetworkPolicy of the antivirus lets $peers components in, not 2"; fi

for variable in MALWARE_SCANNER CLAMAV_HOST CLAMAV_PORT; do
  if on --set "api.env.$variable=x" > "$OUT" 2>&1; then
    fail "api.env.$variable renders next to the chart's own antivirus"
  elif grep -qF "api.env must not set $variable" "$OUT"; then
    ok "api.env.$variable is refused next to the chart's own antivirus"
  else
    fail "api.env.$variable fails with another error"
    grep Error "$OUT" | head -3 | sed 's/^/      /'
  fi
done
if render --set api.env.MALWARE_SCANNER=clamav --set api.env.CLAMAV_HOST=clamav.example.internal > /dev/null 2>&1; then
  ok "an antivirus of one's own goes in api.env"
else
  fail "an antivirus of one's own cannot be set in api.env"
fi

for file in clamd.conf freshclam.conf; do
  if cmp -s "$CHART/files/$file" "$COMPOSE/clamav/$file"; then ok "$file is the one of the Compose kit"; else fail "$file differs from the one of the Compose kit"; fi
done
for setting in 'AlertEncrypted yes' 'AlertExceedsMax yes'; do
  if grep -qx "$setting" "$CHART/files/clamd.conf"; then ok "clamd.conf says $setting"; else fail "clamd.conf does not say $setting"; fi
done
# What is over MaxFileSize inside another file is skipped without a word, and over MaxScanSize it is said.
limit() { sed -n "s/^$1 \([0-9]*\)M$/\1/p" "$CHART/files/clamd.conf"; }
if [ "$(limit MaxFileSize)" -gt "$(limit MaxScanSize)" ]; then ok "MaxFileSize is over MaxScanSize"; else fail "MaxFileSize ($(limit MaxFileSize)M) is not over MaxScanSize ($(limit MaxScanSize)M)"; fi
# Kubernetes stops the pod when the scans of the moment do not fit in its temporary space: twice MaxScanSize and the file itself, each.
threads=$(sed -n 's/^MaxThreads \([0-9]*\)$/\1/p' "$CHART/files/clamd.conf")
room=$(sed -n 's/^  tmpSizeLimit: \([0-9]*\)Gi$/\1/p' "$CHART/values.yaml")
needed=$((${threads:-10} * (2 * $(limit MaxScanSize) + $(limit StreamMaxLength))))
if [ "$needed" -le "$((room * 1024))" ]; then ok "the scans of the moment fit in tmpSizeLimit"; else fail "the scans of the moment take $needed MB and tmpSizeLimit is ${room}Gi"; fi

# freshclam tells clamd that there are new signatures only once. Told before clamd listens, clamd keeps the ones of the image until its
# own look at the folder, ten minutes later. Each command runs here as it is written, over stand-ins that say who came first.
STAND_INS=$(mktemp -d)
trap 'rm -rf "$OUT" "$STAND_INS"' EXIT
printf '#!/bin/sh\nsleep 1; touch "$STAND_INS/listens"; exec sleep 30\n' > "$STAND_INS/clamd"
printf '#!/bin/sh\ntest -e "$STAND_INS/listens"\n' > "$STAND_INS/clamdcheck.sh"
printf '#!/bin/sh\nclamdcheck.sh && echo after || echo before; exec sleep 30\n' > "$STAND_INS/freshclam"
chmod +x "$STAND_INS/clamd" "$STAND_INS/clamdcheck.sh" "$STAND_INS/freshclam"
export STAND_INS
command_of() { sed -n 's/^ *\(command\|entrypoint\): \["sh", "-c", "\(.*exec clamd.*\)"\]$/\2/p'; }
of_chart=$(on --show-only templates/clamav.yaml | command_of)
of_compose=$(command_of < "$COMPOSE/compose.clamav.yaml")
if [ -n "$of_chart" ] && [ "$of_chart" = "$of_compose" ]; then ok "the chart and the Compose kit start it alike"; else fail "the chart starts it with '$of_chart' and the Compose kit with '$of_compose'"; fi
# `timeout` ends the whole group, the loop of freshclam too.
order=$(PATH="$STAND_INS:$PATH" timeout 8 sh -c "$of_chart" || true)
if [ "$order" = after ]; then ok "freshclam starts once clamd listens"; else fail "freshclam started '$order' clamd listened"; fi

# While its pod is replaced nobody can upload a file, so only a change of its own may replace it, never the number of a version.
NEXT=$(mktemp -d)
trap 'rm -rf "$OUT" "$STAND_INS" "$NEXT"' EXIT
cp -R "$CHART/." "$NEXT"
sed 's/^version: .*/version: 99.0.0/; s/^appVersion: .*/appVersion: "99.0.0"/' "$CHART/Chart.yaml" > "$NEXT/Chart.yaml"
deployment_of() { (CHART=$1 && on --show-only templates/clamav.yaml) | awk 'BEGIN { RS = "---" } /kind: Deployment/'; }
pod_of() { deployment_of "$1" | sed -n '/^  template:$/,$p'; }
pod=$(pod_of "$CHART")
if deployment_of "$NEXT" | grep -q 'app.kubernetes.io/version: "99.0.0"'; then ok "its Deployment says the version"; else fail "its Deployment does not say the version"; fi
if [ -n "$pod" ] && [ "$pod" = "$(pod_of "$NEXT")" ]; then ok "a new version keeps its pod"; else fail "a new version replaces its pod"; fi
echo '# changed' >> "$NEXT/files/clamd.conf"
if [ "$pod" != "$(pod_of "$NEXT")" ]; then ok "a change of its settings starts a new pod"; else fail "a change of its settings keeps the old pod"; fi

[ "$failures" -eq 0 ] || { echo "$failures case(s) failed"; exit 1; }
echo "all cases passed"
