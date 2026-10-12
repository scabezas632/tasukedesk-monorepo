variable "zone_id" {
  description = "The Route 53 hosted zone external-dns may write (dns-zone's zone_id)."
  type        = string
}

variable "domain_name" {
  description = "The domain of that zone (dns-zone's domain_name): external-dns ignores hosts outside it."
  type        = string
}

variable "oidc_provider_arn" {
  description = "ARN of the EKS cluster's IAM OIDC provider (aws_iam_openid_connect_provider)."
  type        = string
}

variable "oidc_provider_url" {
  description = "Issuer URL of the EKS cluster's OIDC provider, with or without https:// (aws_eks_cluster.identity[0].oidc[0].issuer)."
  type        = string
}

variable "namespace" {
  description = "Namespace of external-dns."
  type        = string
  default     = "external-dns"
}

variable "create_namespace" {
  description = "Create the namespace with the release."
  type        = bool
  default     = true
}

variable "release_name" {
  description = "Helm release name; also the name of its ServiceAccount, the only identity allowed to assume the role."
  type        = string
  default     = "external-dns"
}

variable "chart_version" {
  description = "Version of the external-dns chart (https://kubernetes-sigs.github.io/external-dns/). Pin it; review its notes before raising it."
  type        = string
  default     = "1.15.0"
}

variable "policy" {
  description = "upsert-only (default: creates and updates, never deletes) or sync (also deletes the records of Ingresses that are gone)."
  type        = string
  default     = "upsert-only"

  validation {
    condition     = contains(["upsert-only", "sync"], var.policy)
    error_message = "policy must be upsert-only or sync."
  }
}

variable "txt_owner_id" {
  description = "Identifies the records this external-dns owns (TXT registry), e.g. the cluster's name."
  type        = string
}

variable "role_name" {
  description = "Name of the IAM role. Null: <release_name>-<first 12 characters of zone_id>."
  type        = string
  default     = null
}

variable "permissions_boundary_arn" {
  description = "Optional permissions boundary for the IAM role, when the account requires one."
  type        = string
  default     = null
}

variable "tags" {
  description = "Tags of the IAM role."
  type        = map(string)
  default     = {}
}
