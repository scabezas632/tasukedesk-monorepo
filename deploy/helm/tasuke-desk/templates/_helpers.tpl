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
{{- include "tasuke.assertNotReserved" (dict "env" .Values.api.env "key" "api" "reserved" (list "PORT" "NO_COLOR" "PUBLIC_URL" "API_PUBLIC_URL" "PROBLEM_TYPE_BASE_URI" "TRUSTED_PROXIES" "MIGRATIONS_AUTO_RUN" "ATTACHMENT_STORE" "ATTACHMENT_S3_BUCKET" "ATTACHMENT_S3_REGION" "ATTACHMENT_S3_PREFIX" "ATTACHMENT_S3_KMS_KEY_ID" "ATTACHMENT_S3_ENDPOINT")) }}
{{- range $name, $value := .Values.api.env }}
- name: {{ $name }}
  value: {{ $value | toString | quote }}
{{- end }}
- name: PORT
  value: "3000"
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
- name: TRUSTED_PROXIES
  value: {{ required "api.trustedProxies is required: the CIDRs of the ALB's subnets and of the subnets the panel pods get their addresses from, never the whole VPC (docs/15)" .Values.api.trustedProxies | quote }}
{{ include "tasuke.attachmentsEnv" . }}
{{- with .Values.api.extraEnv }}
{{ toYaml . }}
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
{{- end }}

{{/*
The Secrets of the API image. The chart-managed generated Secret comes first, so a key of api.existingSecret wins over it (a later envFrom source
wins). The migrations Job leaves it out (dict "ctx" $ "job" true): it needs MONGODB_URI only, and on a first install it runs before the generated
Secret exists.
*/}}
{{- define "tasuke.apiEnvFrom" -}}
{{- $ctx := .ctx | default . }}
{{- if and $ctx.Values.generatedSecrets.enabled (not .job) }}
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
