{{/* Chart name, truncated to the 63 characters of a DNS label. */}}
{{- define "tasuke.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/* Release-scoped base name; the release name alone when it already contains the chart name. */}}
{{- define "tasuke.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "tasuke.apiName" -}}
{{- printf "%s-api" (include "tasuke.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "tasuke.panelName" -}}
{{- printf "%s-panel" (include "tasuke.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "tasuke.migrateName" -}}
{{- printf "%s-migrate" (include "tasuke.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
ADR-0052 §4: whether the API offers a setup code as far as the values tell ("true" or ""): single mode (TENANCY_MODE unset or "single" in api.env) and no
BOOTSTRAP_ADMIN_SUBJECT with a value in api.env or api.extraEnv. A BOOTSTRAP_ADMIN_* kept in api.existingSecret cannot be seen here: the notes say so.
*/}}
{{- define "tasuke.offersSetupCode" -}}
{{- $named := ne (toString (index .Values.api.env "BOOTSTRAP_ADMIN_SUBJECT" | default "") | trim) "" }}
{{- range .Values.api.extraEnv }}{{ if eq (toString .name) "BOOTSTRAP_ADMIN_SUBJECT" }}{{ $named = true }}{{ end }}{{ end }}
{{- $hosted := eq (toString (index .Values.api.env "TENANCY_MODE" | default "single") | trim) "hosted" }}
{{- if not (or $named $hosted) }}true{{ end }}
{{- end }}

{{- define "tasuke.doctorName" -}}
{{- printf "%s-doctor" (include "tasuke.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "tasuke.clamavName" -}}
{{- printf "%s-clamav" (include "tasuke.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "tasuke.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "tasuke.apiName" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{- define "tasuke.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "tasuke.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: tasuke-desk
{{- end }}

{{/* Selector labels of one component: pass (dict "ctx" $ "component" "api"). */}}
{{- define "tasuke.selectorLabels" -}}
app.kubernetes.io/name: {{ include "tasuke.name" .ctx }}
app.kubernetes.io/instance: {{ .ctx.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{/* Image reference of one component: pass (dict "ctx" $ "image" .Values.api.image "key" "api"). */}}
{{- define "tasuke.image" -}}
{{- $repository := required (printf "%s.image.repository is required" .key) .image.repository }}
{{- if .image.digest }}
{{- printf "%s@%s" $repository .image.digest }}
{{- else }}
{{- printf "%s:%s" $repository (default .ctx.Chart.AppVersion .image.tag | toString) }}
{{- end }}
{{- end }}

{{/*
ADR-0052: how the installation is published. "publicUrl": one public address, /v1 routed to the API and the rest to the panel (the default
way). "hosts": the panel and the API on two names (hosts.panel and hosts.api). Exactly one of them.
*/}}
{{- define "tasuke.addressMode" -}}
{{- $hosts := or .Values.hosts.panel .Values.hosts.api -}}
{{- if and .Values.publicUrl $hosts }}
{{- fail "set publicUrl (one public address, ADR-0052) or hosts.panel and hosts.api (two names), not both" }}
{{- else if .Values.publicUrl -}}
publicUrl
{{- else if $hosts -}}
hosts
{{- else }}
{{- fail "publicUrl is required: the address of the installation, e.g. https://desk.example.com, or http://localhost:3001 with kubectl port-forward (docs/15). hosts.panel and hosts.api are the two-name alternative" }}
{{- end }}
{{- end }}

{{/* publicUrl, validated: an origin only, https, or http on localhost or 127.0.0.1 (port-forward). Without a trailing slash. */}}
{{- define "tasuke.publicUrl" -}}
{{- $url := .Values.publicUrl | trimSuffix "/" }}
{{- if not (or (regexMatch "^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$" $url) (regexMatch "^http://(localhost|127\\.0\\.0\\.1)(:[0-9]{1,5})?$" $url)) }}
{{- fail "publicUrl must be an https origin in lower case without a path (e.g. https://desk.example.com), or http://localhost:<port> for kubectl port-forward" }}
{{- end }}
{{- $url }}
{{- end }}

{{/* Whether publicUrl is a local address for kubectl port-forward (plain http): no Ingress then. */}}
{{- define "tasuke.portForward" -}}
{{- if and (eq (include "tasuke.addressMode" .) "publicUrl") (hasPrefix "http://" (include "tasuke.publicUrl" .)) }}true{{ end }}
{{- end }}

{{/* The host of publicUrl, without the scheme and the port. */}}
{{- define "tasuke.publicHost" -}}
{{- regexReplaceAll "^https?://([^:/]+).*$" (include "tasuke.publicUrl" .) "${1}" }}
{{- end }}

{{- define "tasuke.panelHost" -}}
{{- required "hosts.panel is required with hosts.api (the panel's public name)" .Values.hosts.panel }}
{{- end }}

{{- define "tasuke.apiHost" -}}
{{- required "hosts.api is required with hosts.panel (the API's public name)" .Values.hosts.api }}
{{- end }}

{{/* The public names of the installation, comma-separated: one with publicUrl, else the panel's and the API's. */}}
{{- define "tasuke.installationHosts" -}}
{{- if eq (include "tasuke.addressMode" .) "publicUrl" }}{{ include "tasuke.publicHost" . }}{{ else }}{{ include "tasuke.panelHost" . }},{{ include "tasuke.apiHost" . }}{{ end }}
{{- end }}

{{/* ADR-0170 §8: customerPublicUrl, validated: an https origin with a name of its own. Without a trailing slash; empty when there is none. */}}
{{- define "tasuke.customerPublicUrl" -}}
{{- with .Values.customerPublicUrl }}
{{- $url := . | trimSuffix "/" }}
{{- if not (regexMatch "^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$" $url) }}
{{- fail "customerPublicUrl must be an https origin in lower case without a path (e.g. https://academia.example.com)" }}
{{- end }}
{{- $host := regexReplaceAll "^https://([^:/]+).*$" $url "${1}" }}
{{- if has $host (splitList "," (include "tasuke.installationHosts" $)) }}
{{- fail (printf "customerPublicUrl must be another name than the installation's (%s): only the customers' public pages answer there (docs/15)" $host) }}
{{- end }}
{{- $url }}
{{- end }}
{{- end }}

{{/* The host of customerPublicUrl, without the scheme and the port; empty when there is none. */}}
{{- define "tasuke.customerHost" -}}
{{- regexReplaceAll "^https://([^:/]+).*$" (include "tasuke.customerPublicUrl" .) "${1}" }}
{{- end }}

{{/* The hosts of a list of origins (as "tasuke.ownDomains" writes it), comma-separated. */}}
{{- define "tasuke.hostsOf" -}}
{{- $hosts := list }}
{{- range compact (splitList ", " .) }}
{{- $hosts = append $hosts (regexReplaceAll "^https://([^:/]+).*$" . "${1}") }}
{{- end }}
{{- join "," $hosts }}
{{- end }}

{{/*
A value with a list of https origins, each with a name of its own, validated: pass (dict "urls" .Values.statusPublicUrls "key" "statusPublicUrls"
"example" "https://status.example.com" "pages" "the status pages answer" "taken" (list <the hosts in use>)). As the API reads them, with a comma and a
space between them and no trailing slash; empty when there is none.
*/}}
{{- define "tasuke.ownDomains" -}}
{{- $key := .key }}{{ $example := .example }}{{ $pages := .pages }}{{ $taken := .taken }}
{{- with .urls }}
{{- if not (kindIs "slice" .) }}
{{- fail (printf "%s must be a list of https origins (e.g. [%s])" $key $example) }}
{{- end }}
{{- $urls := list }}
{{- range . }}
{{- $url := . | toString | trimSuffix "/" }}
{{- if not (regexMatch "^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$" $url) }}
{{- fail (printf "each of %s must be an https origin in lower case without a path (e.g. %s)" $key $example) }}
{{- end }}
{{- $host := regexReplaceAll "^https://([^:/]+).*$" $url "${1}" }}
{{- if has $host $taken }}
{{- fail (printf "%s: %s is already in use, and only %s in each of these names (docs/15)" $key $host $pages) }}
{{- end }}
{{- $taken = append $taken $host }}
{{- $urls = append $urls $url }}
{{- end }}
{{- join ", " $urls }}
{{- end }}
{{- end }}

{{/* ADR-0173 §8: statusPublicUrls, validated. */}}
{{- define "tasuke.statusPublicUrls" -}}
{{- $taken := append (splitList "," (include "tasuke.installationHosts" .)) (include "tasuke.customerHost" .) }}
{{- include "tasuke.ownDomains" (dict "urls" .Values.statusPublicUrls "key" "statusPublicUrls" "example" "https://status.example.com" "pages" "the status pages answer" "taken" $taken) }}
{{- end }}

{{/* ADR-0176 §2: academyPublicUrls, validated. Never the host of customerPublicUrl, which a portal may take without being here. */}}
{{- define "tasuke.academyPublicUrls" -}}
{{- $status := splitList "," (include "tasuke.hostsOf" (include "tasuke.statusPublicUrls" .)) }}
{{- $taken := concat (append (splitList "," (include "tasuke.installationHosts" .)) (include "tasuke.customerHost" .)) $status }}
{{- include "tasuke.ownDomains" (dict "urls" .Values.academyPublicUrls "key" "academyPublicUrls" "example" "https://academy.example.com" "pages" "the portal of an academy answers" "taken" $taken) }}
{{- end }}

{{/* The hosts that are the API's alone, comma-separated: that of customerPublicUrl and those of statusPublicUrls and academyPublicUrls; empty when there is none. */}}
{{- define "tasuke.publicPagesHosts" -}}
{{- join "," (compact (list (include "tasuke.customerHost" .) (include "tasuke.hostsOf" (include "tasuke.statusPublicUrls" .)) (include "tasuke.hostsOf" (include "tasuke.academyPublicUrls" .)))) }}
{{- end }}

{{/* The public address of the panel and of the API, for the notes: the same with publicUrl. */}}
{{- define "tasuke.panelUrl" -}}
{{- if eq (include "tasuke.addressMode" .) "publicUrl" }}{{ include "tasuke.publicUrl" . }}{{ else }}{{ printf "https://%s" (include "tasuke.panelHost" .) }}{{ end }}
{{- end }}

{{- define "tasuke.apiUrl" -}}
{{- if eq (include "tasuke.addressMode" .) "publicUrl" }}{{ include "tasuke.publicUrl" . }}{{ else }}{{ printf "https://%s" (include "tasuke.apiHost" .) }}{{ end }}
{{- end }}

{{/* The chart-managed Secret of the generated secrets (ADR-0052). */}}
{{- define "tasuke.generatedSecretName" -}}
{{- printf "%s-generated" (include "tasuke.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/* Fails when a component's env map sets a variable the chart derives: pass (dict "env" .Values.api.env "key" "api" "reserved" (list ...)). */}}
{{- define "tasuke.assertNotReserved" -}}
{{- range .reserved }}
{{- if hasKey $.env . }}
{{- fail (printf "%s.env must not set %s: the chart sets it (see values.yaml)" $.key .) }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Environment of the API image, shared by the API Deployment and the migrations Job. Secrets come from envFrom
(api.existingSecret); a name defined here wins over the same key in the Secret.
*/}}
{{- define "tasuke.apiEnv" -}}
{{- include "tasuke.assertNotReserved" (dict "env" .Values.api.env "key" "api" "reserved" (list "PORT" "NO_COLOR" "PUBLIC_URL" "API_PUBLIC_URL" "CUSTOMER_PUBLIC_URL" "STATUS_PUBLIC_URLS" "ACADEMY_PUBLIC_URLS" "PROBLEM_TYPE_BASE_URI" "TRUSTED_PROXIES" "MIGRATIONS_AUTO_RUN" "ATTACHMENT_STORE" "ATTACHMENT_S3_BUCKET" "ATTACHMENT_S3_REGION" "ATTACHMENT_S3_PREFIX" "ATTACHMENT_S3_KMS_KEY_ID" "ATTACHMENT_S3_ENDPOINT" "ATTACHMENT_STORE_PREVIOUS" "ATTACHMENT_PREVIOUS_S3_BUCKET" "ATTACHMENT_PREVIOUS_S3_REGION" "ATTACHMENT_PREVIOUS_S3_PREFIX" "ATTACHMENT_PREVIOUS_S3_KMS_KEY_ID" "ATTACHMENT_PREVIOUS_S3_ENDPOINT" "ARTICLE_VIDEO_STORE" "ARTICLE_VIDEO_S3_BUCKET" "ARTICLE_VIDEO_S3_REGION" "ARTICLE_VIDEO_S3_PREFIX" "ARTICLE_VIDEO_S3_KMS_KEY_ID" "ARTICLE_VIDEO_S3_ENDPOINT" "ARTICLE_CAPTIONS_GENERATOR" "GMAIL_OAUTH_CLIENT_ID" "GMAIL_OAUTH_REDIRECT_URI" "GMAIL_POLL_INTERVAL_SECONDS" "METRICS_ENABLED" "METRICS_PORT" "METRICS_HOST")) }}
{{- range $name, $value := .Values.api.env }}
- name: {{ $name }}
  value: {{ $value | toString | quote }}
{{- end }}
- name: PORT
  value: {{ include "tasuke.apiPort" . | quote }}
- name: NO_COLOR
  value: "1"
{{- if eq (include "tasuke.addressMode" .) "publicUrl" }}
# ADR-0052: the API derives API_PUBLIC_URL, PROBLEM_TYPE_BASE_URI and the OIDC callbacks from it.
- name: PUBLIC_URL
  value: {{ include "tasuke.publicUrl" . | quote }}
{{- else }}
- name: API_PUBLIC_URL
  value: {{ printf "https://%s" (include "tasuke.apiHost" .) | quote }}
- name: PROBLEM_TYPE_BASE_URI
  value: {{ printf "https://%s/problems" (include "tasuke.apiHost" .) | quote }}
{{- end }}
{{- with include "tasuke.customerPublicUrl" . }}
- name: CUSTOMER_PUBLIC_URL
  value: {{ . | quote }}
{{- end }}
{{- with include "tasuke.statusPublicUrls" . }}
- name: STATUS_PUBLIC_URLS
  value: {{ . | quote }}
{{- end }}
{{- with include "tasuke.academyPublicUrls" . }}
- name: ACADEMY_PUBLIC_URLS
  value: {{ . | quote }}
{{- end }}
- name: TRUSTED_PROXIES
  value: {{ required "api.trustedProxies is required: the CIDRs of the ALB's subnets and of the subnets the panel pods get their addresses from, never the whole VPC (docs/15)" .Values.api.trustedProxies | quote }}
{{ include "tasuke.attachmentsEnv" . }}
{{- include "tasuke.articleVideosEnv" . }}
{{ include "tasuke.gmailEnv" . }}
{{- if .Values.clamav.enabled }}
{{- include "tasuke.assertNotReserved" (dict "env" .Values.api.env "key" "api" "reserved" (list "MALWARE_SCANNER" "CLAMAV_HOST" "CLAMAV_PORT")) }}
# ADR-0193: the chart's own ClamAV.
- name: MALWARE_SCANNER
  value: clamav
- name: CLAMAV_HOST
  value: {{ include "tasuke.clamavName" . | quote }}
- name: CLAMAV_PORT
  value: "3310"
{{- end }}
{{- if .Values.api.metrics.enabled }}
- name: METRICS_ENABLED
  value: "true"
- name: METRICS_PORT
  value: {{ include "tasuke.metricsPort" . | quote }}
# The Service and the scraper reach the pod's own address: a key of api.existingSecret cannot bind the server to another one.
- name: METRICS_HOST
  value: "0.0.0.0"
{{- end }}
{{- with .Values.api.extraEnv }}
{{ toYaml . }}
{{- end }}
{{- end }}

{{- /* The port the API container listens on (its PORT and its `http` containerPort): one place, so the metrics port check never compares with a stale copy. */ -}}
{{- define "tasuke.apiPort" -}}
3000
{{- end }}

{{- /*
SP-14: the port of the operational metrics, a whole number that is not the API's own port (`tasuke.apiPort`). A YAML 9464 reaches the template as a
float64, whose toString is "9464"; a string with anything but digits is refused.
*/ -}}
{{- define "tasuke.metricsPort" -}}
{{- $port := toString .Values.api.metrics.port -}}
{{- $apiPort := include "tasuke.apiPort" . -}}
{{- if not (regexMatch "^[0-9]{1,5}$" $port) }}{{ fail "api.metrics.port must be a port number, from 1 to 65535" }}{{ end -}}
{{- if or (lt (int $port) 1) (gt (int $port) 65535) (eq (int $port) (int $apiPort)) }}{{ fail (printf "api.metrics.port must be from 1 to 65535 and not %s, the API's own port" $apiPort) }}{{ end -}}
{{- $port -}}
{{- end }}

{{- /* The annotations of the API pods: the prometheus.io ones when api.metrics asks for them, then api.podAnnotations (which wins). */ -}}
{{- define "tasuke.apiPodAnnotations" -}}
{{- $annotations := dict -}}
{{- if and .Values.api.metrics.enabled .Values.api.metrics.podAnnotations -}}
{{- $_ := set $annotations "prometheus.io/scrape" "true" -}}
{{- $_ := set $annotations "prometheus.io/port" (include "tasuke.metricsPort" .) -}}
{{- $_ := set $annotations "prometheus.io/path" "/metrics" -}}
{{- end -}}
{{- with .Values.api.podAnnotations }}{{ $annotations = merge (deepCopy .) $annotations }}{{ end -}}
{{- with $annotations }}{{ toYaml . }}{{ end -}}
{{- end }}

{{- /* ADR-0048: the installation's OAuth client for the support mailboxes. Its secret (GMAIL_OAUTH_CLIENT_SECRET) comes from api.existingSecret; Google
     returns to the panel's /mailboxes/callback, which the OAuth client registers exactly. Without a client id, no mailbox can be connected. */ -}}
{{- define "tasuke.gmailEnv" -}}
{{- $g := .Values.api.gmail -}}
{{- $interval := $g.pollIntervalSeconds | default 15 -}}
{{- if not (regexMatch "^[0-9]+$" (toString $interval)) }}{{ fail "api.gmail.pollIntervalSeconds must be a whole number of seconds, from 5 to 3600" }}{{ end -}}
{{- if or (lt (int $interval) 5) (gt (int $interval) 3600) }}{{ fail "api.gmail.pollIntervalSeconds must be from 5 to 3600 seconds" }}{{ end -}}
{{- with $g.clientId }}
{{- if not (regexMatch "^[A-Za-z0-9._-]+\\.apps\\.googleusercontent\\.com$" .) }}{{ fail "api.gmail.clientId must be the ID of a Google OAuth client (….apps.googleusercontent.com); its secret goes in api.existingSecret as GMAIL_OAUTH_CLIENT_SECRET (docs/15)" }}{{ end -}}
{{- end }}
- name: GMAIL_POLL_INTERVAL_SECONDS
  value: {{ $interval | toString | quote }}
{{- with $g.clientId }}
- name: GMAIL_OAUTH_CLIENT_ID
  value: {{ . | quote }}
- name: GMAIL_OAUTH_REDIRECT_URI
  value: {{ printf "%s/mailboxes/callback" (include "tasuke.panelUrl" $) | quote }}
{{- end }}
{{- end }}

{{- /* ADR-0049, P10: where the attachments live. s3 needs a bucket and a region; credentials come from the IRSA role. */ -}}
{{- define "tasuke.attachmentsEnv" -}}
{{- $a := .Values.api.attachments -}}
{{- if not (has $a.store (list "gridfs" "s3")) }}{{ fail "api.attachments.store must be gridfs or s3" }}{{ end -}}
- name: ATTACHMENT_STORE
  value: {{ $a.store | quote }}
{{- if eq $a.store "s3" }}
- name: ATTACHMENT_S3_BUCKET
  value: {{ required "api.attachments.s3.bucket is required with the s3 store" $a.s3.bucket | quote }}
- name: ATTACHMENT_S3_REGION
  value: {{ required "api.attachments.s3.region is required with the s3 store" $a.s3.region | quote }}
- name: ATTACHMENT_S3_PREFIX
  value: {{ $a.s3.prefix | default "" | quote }}
{{- with $a.s3.kmsKeyId }}
- name: ATTACHMENT_S3_KMS_KEY_ID
  value: {{ . | quote }}
{{- end }}
{{- with $a.s3.endpoint }}
- name: ATTACHMENT_S3_ENDPOINT
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- /* ADR-0072 §4: the previous store during a change of store, only when set. The API refuses one equal to the current store; the chart says so first. */ -}}
{{- $p := $a.previous | default dict -}}
{{- $ps := $p.s3 | default dict -}}
{{- with $p.store }}
{{- if not (has . (list "gridfs" "s3")) }}{{ fail "api.attachments.previous.store must be empty, gridfs or s3" }}{{ end -}}
{{- if and (eq . "gridfs") (eq $a.store "gridfs") }}{{ fail "api.attachments.previous.store cannot be the current store (gridfs)" }}{{ end -}}
{{- if and (eq . "s3") (eq $a.store "s3") (eq ($ps.bucket | default "") $a.s3.bucket) (eq (trimAll "/" ($ps.prefix | default "")) (trimAll "/" ($a.s3.prefix | default ""))) (eq (regexReplaceAll "/+$" ($ps.endpoint | default "") "" | lower) (regexReplaceAll "/+$" ($a.s3.endpoint | default "") "" | lower)) }}{{ fail "api.attachments.previous cannot be the current store (same bucket, prefix and endpoint)" }}{{ end }}
- name: ATTACHMENT_STORE_PREVIOUS
  value: {{ . | quote }}
{{- if eq . "s3" }}
- name: ATTACHMENT_PREVIOUS_S3_BUCKET
  value: {{ required "api.attachments.previous.s3.bucket is required with a previous s3 store" $ps.bucket | quote }}
- name: ATTACHMENT_PREVIOUS_S3_REGION
  value: {{ required "api.attachments.previous.s3.region is required with a previous s3 store" $ps.region | quote }}
- name: ATTACHMENT_PREVIOUS_S3_PREFIX
  value: {{ $ps.prefix | default "" | quote }}
{{- with $ps.kmsKeyId }}
- name: ATTACHMENT_PREVIOUS_S3_KMS_KEY_ID
  value: {{ . | quote }}
{{- end }}
{{- with $ps.endpoint }}
- name: ATTACHMENT_PREVIOUS_S3_ENDPOINT
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{- /* ADR-0170 §1: where the videos of the academy's articles live. Empty: no videos can be uploaded. */ -}}
{{- define "tasuke.articleVideosEnv" -}}
{{- $v := .Values.api.articleVideos -}}
{{- with $v.store }}
{{- if ne . "s3" }}{{ fail "api.articleVideos.store must be empty or s3" }}{{ end }}
- name: ARTICLE_VIDEO_STORE
  value: {{ . | quote }}
- name: ARTICLE_VIDEO_S3_BUCKET
  value: {{ required "api.articleVideos.s3.bucket is required with the s3 store" $v.s3.bucket | quote }}
- name: ARTICLE_VIDEO_S3_REGION
  value: {{ required "api.articleVideos.s3.region is required with the s3 store" $v.s3.region | quote }}
- name: ARTICLE_VIDEO_S3_PREFIX
  value: {{ $v.s3.prefix | default "" | quote }}
{{- with $v.s3.kmsKeyId }}
- name: ARTICLE_VIDEO_S3_KMS_KEY_ID
  value: {{ . | quote }}
{{- end }}
{{- with $v.s3.endpoint }}
- name: ARTICLE_VIDEO_S3_ENDPOINT
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- /* ADR-0179 §7: who writes their subtitles. */ -}}
{{- with $v.captionsGenerator }}
{{- if ne . "transcribe" }}{{ fail "api.articleVideos.captionsGenerator must be empty or transcribe" }}{{ end }}
{{- if or (ne $v.store "s3") $v.s3.endpoint }}{{ fail "api.articleVideos.captionsGenerator needs the videos in S3 of AWS: api.articleVideos.store s3, without s3.endpoint" }}{{ end }}
- name: ARTICLE_CAPTIONS_GENERATOR
  value: {{ . | quote }}
{{- end }}
{{- end }}

{{/*
The Secrets of the API image. The chart-managed generated Secret comes first, so a key of api.existingSecret wins over it (a later envFrom source
wins). The migrations Job leaves it out (dict "ctx" $ "job" true): it needs MONGODB_URI only, and on a first install it runs before the generated
Secret exists.
*/}}
{{- define "tasuke.apiEnvFrom" -}}
{{- $ctx := .ctx | default . }}
{{- if and (include "tasuke.generatedActive" $ctx) (not .job) }}
- secretRef:
    name: {{ include "tasuke.generatedSecretName" $ctx }}
{{- end }}
- secretRef:
    name: {{ required "api.existingSecret is required (the Secret with MONGODB_URI and the client secret of each identity provider)" $ctx.Values.api.existingSecret }}
{{- with $ctx.Values.api.extraEnvFrom }}
{{ toYaml . }}
{{- end }}
{{- end }}

{{- define "tasuke.tmpVolume" -}}
- name: tmp
  emptyDir:
    sizeLimit: {{ .Values.tmpVolume.sizeLimit }}
{{- end }}

{{- define "tasuke.tmpMount" -}}
- name: tmp
  mountPath: /tmp
{{- end }}

{{/*
ADR-0052: the data of a Secret of the release's namespace, as JSON ({} when it does not exist or cannot be read). `lookup` answers {} in `helm template`
and `--dry-run=client`; `lookupStubs` (values, never in production) stands in for it so ci/generated-secrets-matrix.sh can test upgrades without a cluster.
Pass (dict "ctx" $ "name" <secret>).
*/}}
{{- define "tasuke.secretData" -}}
{{- $stubs := .ctx.Values.lookupStubs | default dict }}
{{- if hasKey $stubs .name }}
{{- index $stubs .name | default dict | toJson }}
{{- else }}
{{- (lookup "v1" "Secret" .ctx.Release.Namespace .name).data | default dict | toJson }}
{{- end }}
{{- end }}

{{/* The keys the chart can generate, per component: what api.existingSecret / panel.existingSecret must hold when no generated Secret does. */}}
{{- define "tasuke.generatedApiKeys" -}}
AGENT_TOKEN_SIGNING_KEY,AGENT_TOKEN_KEY_ID,AGENT_SESSION_TOKEN_SECRET,SECRET_SEALING_KEYS,SECRET_SEALING_ACTIVE_KEY_ID
{{- end }}

{{/*
ADR-0052: whether the chart renders and uses its generated Secret ("true") or not (""). With generatedSecrets.enabled:
- the generated Secret exists: used, its values kept;
- it does not, and the operator's Secrets already hold every key (a release installed with existing Secrets only): not needed, nothing generated;
- it does not, some key is held by nobody, on an install (or an upgrade with createOnUpgrade): generated;
- the same on an upgrade: the render fails naming the keys, because new keys there would replace ones that were lost (sealed secrets unreadable, sessions
  ended). Restore the Secret or provide the keys in api.existingSecret / panel.existingSecret.
*/}}
{{- define "tasuke.generatedActive" -}}
{{- if .Values.generatedSecrets.enabled }}
{{- $existing := include "tasuke.secretData" (dict "ctx" . "name" (include "tasuke.generatedSecretName" .)) | fromJson }}
{{- if $existing }}true{{- else }}
{{- $api := dict }}
{{- if .Values.api.existingSecret }}{{ $api = include "tasuke.secretData" (dict "ctx" . "name" .Values.api.existingSecret) | fromJson }}{{ end }}
{{- $panel := dict }}
{{- if .Values.panel.existingSecret }}{{ $panel = include "tasuke.secretData" (dict "ctx" . "name" .Values.panel.existingSecret) | fromJson }}{{ end }}
{{- $missing := list }}
{{- range (include "tasuke.generatedApiKeys" . | splitList ",") }}{{ if not (hasKey $api .) }}{{ $missing = append $missing . }}{{ end }}{{ end }}
{{- if not (hasKey $panel "NUXT_SESSION_PASSWORD") }}{{ $missing = append $missing "NUXT_SESSION_PASSWORD" }}{{ end }}
{{- if $missing }}
{{- if and .Release.IsUpgrade (not .Values.generatedSecrets.createOnUpgrade) }}
{{- fail (printf "the Secret %s with the generated keys is missing on an upgrade and no Secret of the operator holds %s: restore it from the backup (docs/14), put those keys in api.existingSecret / panel.existingSecret, or set generatedSecrets.createOnUpgrade=true to generate new keys knowingly (sealed secrets become unreadable, sessions end)" (include "tasuke.generatedSecretName" .) (join ", " $missing)) }}
{{- end -}}
true
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Where the panel's NUXT_SESSION_PASSWORD comes from: "existing" (panel.existingSecret, through envFrom) or "generated". Never nothing: the render fails when
no source can give it (generatedSecrets off without panel.existingSecret, or a panel.existingSecret that is known to lack the key and nothing generated).
*/}}
{{- define "tasuke.panelPasswordSource" -}}
{{- $generated := include "tasuke.generatedActive" . }}
{{- if .Values.panel.existingSecret }}
{{- $panel := include "tasuke.secretData" (dict "ctx" . "name" .Values.panel.existingSecret) | fromJson }}
{{- if or (not $panel) (hasKey $panel "NUXT_SESSION_PASSWORD") -}}
existing
{{- else if $generated -}}
generated
{{- else }}
{{- fail (printf "panel.existingSecret %s has no NUXT_SESSION_PASSWORD and the chart generates none (generatedSecrets): add the key to that Secret" .Values.panel.existingSecret) }}
{{- end }}
{{- else if $generated -}}
generated
{{- else }}
{{- fail "panel.existingSecret is required (the Secret with NUXT_SESSION_PASSWORD) when generatedSecrets.enabled is false" }}
{{- end }}
{{- end }}
