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

variable "chart_version" {
  description = "Version of the published chart to install (a release, e.g. 1.4.2; docs/16). Null: install from chart_path."
  type        = string
  default     = null
}

variable "chart_repository" {
  description = "OCI repository of the published chart."
  type        = string
  default     = "oci://ghcr.io/scabezas632/charts"
}

variable "chart_registry_username" {
  description = "User for the chart registry while the GHCR packages are private (the owner of the read:packages token)."
  type        = string
  default     = null
}

variable "chart_registry_password" {
  description = "Token with read:packages for the chart registry; read it from AWS Secrets Manager, never from a file in git."
  type        = string
  default     = null
  sensitive   = true
}

variable "chart_path" {
  description = "Path to a local chart (a checkout of the repository at the version being installed), used when chart_version is null."
  type        = string
  default     = "../../helm/tasuke-desk"
}

variable "image_pull_secrets" {
  description = "Names of existing kubernetes.io/dockerconfigjson Secrets for pulling the images (GHCR while private). Empty with an ECR pull-through cache."
  type        = list(string)
  default     = []
}

variable "api_image_repository" {
  description = "Repository of the API image. Null: the chart's default (GHCR). With an ECR pull-through cache: <account>.dkr.ecr.<region>.amazonaws.com/ghcr/scabezas632/tasuke-api."
  type        = string
  default     = null
}

variable "panel_image_repository" {
  description = "Repository of the panel image. Null: the chart's default (GHCR). With an ECR pull-through cache: <account>.dkr.ecr.<region>.amazonaws.com/ghcr/scabezas632/tasuke-panel."
  type        = string
  default     = null
}

variable "image_tag" {
  description = "Tag of both images. Null: the chart's appVersion, which for a published chart is its own version."
  type        = string
  default     = null
}

variable "public_host" {
  description = "The one public name of the installation (ADR-0052), e.g. desk.tuempresa.com: the panel, with /v1 routed to the API."
  type        = string
}

variable "customer_host" {
  description = <<-EOT
    Optional: the name of the address for the customers (the chart's customerPublicUrl, ADR-0170), e.g.
    academia.aws.tuempresa.com: only the public pages (certificates and status pages) answer there. With dns_zone_name
    it must be inside that zone, and the certificate covers it; without it, acm_certificate_arn must cover it too.
  EOT
  type        = string
  default     = null
}

variable "status_hosts" {
  description = <<-EOT
    Optional: the names of the domains for the status pages (the chart's statusPublicUrls, ADR-0173), e.g.
    ["status.aws.tuempresa.com"]: only the status pages answer there. With dns_zone_name each must be inside that zone,
    and the certificate covers them; without it, acm_certificate_arn must cover them too.
  EOT
  type        = list(string)
  default     = []
}

variable "academy_hosts" {
  description = <<-EOT
    Optional: the names of the domains for the portals of the academy (the chart's academyPublicUrls, ADR-0176), e.g.
    ["academy.aws.tuempresa.com"]: only a portal answers there. Never customer_host, which a portal may take too. With
    dns_zone_name each must be inside that zone, and the certificate covers them; without it, acm_certificate_arn must
    cover them too.
  EOT
  type        = list(string)
  default     = []
}

variable "dns_zone_name" {
  description = <<-EOT
    The subdomain delegated to Route 53 once (ADR-0052, docs/15), e.g. desk.tuempresa.com itself or aws.tuempresa.com
    that contains public_host. Set: the example creates the zone, the ACM certificate and external-dns, and the only
    manual step is the NS record of `delegation_records` at the parent domain's provider. Null: bring
    acm_certificate_arn and create the DNS record to the ALB yourself.
  EOT
  type        = string
  default     = null
}

variable "acm_certificate_arn" {
  description = "ACM certificate covering public_host (and customer_host, status_hosts and academy_hosts), in the cluster's region. Only without dns_zone_name."
  type        = string
  default     = null
}

variable "alb_scheme" {
  description = "internet-facing or internal."
  type        = string
  default     = "internet-facing"
}

variable "api_secret_name" {
  description = "Existing Secret with MONGODB_URI and the identity providers' client secrets, e.g. synchronised by External Secrets. The chart generates the rest."
  type        = string
  default     = "tasuke-api"
}

variable "panel_secret_name" {
  description = "Existing Secret with NUXT_SESSION_PASSWORD. Null: the chart generates it."
  type        = string
  default     = null

  validation {
    condition     = var.panel_secret_name == null || try(length(trimspace(var.panel_secret_name)) > 0, false)
    error_message = "panel_secret_name must be null (the chart generates the password) or the name of a Secret, never empty."
  }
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

variable "atlas_enabled" {
  description = "Create the MongoDB Atlas cluster, its user and a PrivateLink endpoint with ../atlas. False: bring MONGODB_URI yourself (docs/15)."
  type        = bool
  default     = false
}

variable "atlas_project_id" {
  description = "With atlas_enabled: existing Atlas project. Null: a project is created in atlas_org_id."
  type        = string
  default     = null
}

variable "atlas_org_id" {
  description = "With atlas_enabled and no atlas_project_id: Atlas organization of the new project."
  type        = string
  default     = null
}

variable "atlas_cluster_name" {
  description = "With atlas_enabled: name of the Atlas cluster."
  type        = string
  default     = "tasuke-desk"
}

variable "atlas_instance_size" {
  description = "With atlas_enabled: dedicated tier of the cluster (M10 or larger)."
  type        = string
  default     = "M10"
}

variable "atlas_privatelink_subnet_ids" {
  description = <<-EOT
    With atlas_enabled (required then): the private subnets of the EKS nodes, one per availability zone they run in,
    where the Atlas PrivateLink endpoint is created. Never public subnets.
  EOT
  type        = list(string)
  default     = []
}

variable "atlas_node_security_group_ids" {
  description = <<-EOT
    With atlas_enabled: security groups of the EKS nodes, allowed to the endpoint on TCP 1024-65535. Empty: the EKS
    cluster security group, which managed node groups carry; self-managed nodes pass their own.
  EOT
  type        = list(string)
  default     = []
}
