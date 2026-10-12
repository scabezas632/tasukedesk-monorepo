variable "region" {
  description = "AWS region of the EKS cluster and the bucket."
  type        = string
}

variable "cluster_name" {
  description = "Name of the existing EKS cluster (with the AWS Load Balancer Controller installed)."
  type        = string
}

variable "trusted_proxy_cidrs" {
  description = <<-EOT
    The API's TRUSTED_PROXIES (docs/15): the CIDRs of the ALB's subnets and of the subnets the panel pods get their
    addresses from. Never the whole VPC: any pod inside a trusted range can claim any visitor address.
  EOT
  type        = list(string)

  validation {
    condition     = length(var.trusted_proxy_cidrs) > 0 && alltrue([for c in var.trusted_proxy_cidrs : can(cidrhost(c, 0)) && !endswith(c, "/0")])
    error_message = "trusted_proxy_cidrs must list at least one valid CIDR, and none of them may be /0."
  }
}

variable "namespace" {
  description = "Namespace of the release. It must exist, with the two Secrets below, before the first apply."
  type        = string
  default     = "tasuke"
}

variable "release_name" {
  description = "Helm release name. With the default, the chart's resources are named tasuke-desk-api, tasuke-desk-panel..."
  type        = string
  default     = "tasuke-desk"
}

variable "chart_path" {
  description = "Path to the chart (a checkout of the repository at the version being installed)."
  type        = string
  default     = "../../helm/tasuke-desk"
}

variable "api_image_repository" {
  description = "Repository of the API image, e.g. <account>.dkr.ecr.<region>.amazonaws.com/tasuke-api."
  type        = string
}

variable "panel_image_repository" {
  description = "Repository of the panel image, e.g. <account>.dkr.ecr.<region>.amazonaws.com/tasuke-panel."
  type        = string
}

variable "image_tag" {
  description = "Tag of both images (the version being installed)."
  type        = string
}

variable "panel_host" {
  description = "Public name of the panel, e.g. desk.example.com."
  type        = string
}

variable "api_host" {
  description = "Public name of the API, e.g. api.desk.example.com."
  type        = string
}

variable "acm_certificate_arn" {
  description = "ACM certificate covering both names, in the cluster's region."
  type        = string
}

variable "alb_scheme" {
  description = "internet-facing or internal."
  type        = string
  default     = "internet-facing"
}

variable "api_secret_name" {
  description = "Existing Secret with the API's secrets (MONGODB_URI, signing keys...), e.g. synchronised by External Secrets."
  type        = string
  default     = "tasuke-api"
}

variable "panel_secret_name" {
  description = "Existing Secret with NUXT_SESSION_PASSWORD."
  type        = string
  default     = "tasuke-panel"
}

variable "api_env" {
  description = "Non-secret API settings (AGENT_IDENTITY_PROVIDERS, BOOTSTRAP_ADMIN_*...), as the chart's api.env."
  type        = map(string)
  default     = {}
}

variable "panel_env" {
  description = "Non-secret panel settings (NUXT_AGENT_PROVIDERS...), as the chart's panel.env."
  type        = map(string)
  default     = {}
}

variable "attachments_bucket_name" {
  description = "Name of the attachments bucket to create."
  type        = string
}

variable "attachments_kms_key_arn" {
  description = "Optional KMS key for SSE-KMS on the attachments bucket."
  type        = string
  default     = null
}

variable "tags" {
  description = "Tags for the AWS resources."
  type        = map(string)
  default     = {}
}
