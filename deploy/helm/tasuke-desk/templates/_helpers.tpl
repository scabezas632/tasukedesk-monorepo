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

{{- define "tasuke.panelHost" -}}
{{- required "hosts.panel is required (the panel's public name)" .Values.hosts.panel }}
{{- end }}

{{- define "tasuke.apiHost" -}}
{{- required "hosts.api is required (the API's public name)" .Values.hosts.api }}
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
{{- include "tasuke.assertNotReserved" (dict "env" .Values.api.env "key" "api" "reserved" (list "PORT" "NO_COLOR" "API_PUBLIC_URL" "PROBLEM_TYPE_BASE_URI" "TRUSTED_PROXIES" "MIGRATIONS_AUTO_RUN" "ATTACHMENT_STORE" "ATTACHMENT_S3_BUCKET" "ATTACHMENT_S3_REGION" "ATTACHMENT_S3_PREFIX" "ATTACHMENT_S3_KMS_KEY_ID" "ATTACHMENT_S3_ENDPOINT")) }}
{{- range $name, $value := .Values.api.env }}
- name: {{ $name }}
  value: {{ $value | toString | quote }}
{{- end }}
- name: PORT
  value: "3000"
- name: NO_COLOR
  value: "1"
- name: API_PUBLIC_URL
  value: {{ printf "https://%s" (include "tasuke.apiHost" .) | quote }}
- name: PROBLEM_TYPE_BASE_URI
  value: {{ printf "https://%s/problems" (include "tasuke.apiHost" .) | quote }}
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

{{- define "tasuke.apiEnvFrom" -}}
- secretRef:
    name: {{ required "api.existingSecret is required (the Secret with MONGODB_URI and the API's keys)" .Values.api.existingSecret }}
{{- with .Values.api.extraEnvFrom }}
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
