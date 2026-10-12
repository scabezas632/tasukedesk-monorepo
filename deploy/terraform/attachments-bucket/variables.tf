variable "bucket_name" {
  description = "Name of the private S3 bucket that holds the attachments."
  type        = string
}

variable "prefix" {
  description = "Key prefix the API writes under (no leading or trailing slash). The IAM role only reaches <bucket>/<prefix>/*."
  type        = string
  default     = "attachments"

  validation {
    condition     = length(var.prefix) > 0 && !startswith(var.prefix, "/") && !endswith(var.prefix, "/")
    error_message = "prefix must be non-empty, without a leading or trailing slash."
  }
}

variable "kms_key_arn" {
  description = "Customer managed KMS key for SSE-KMS. Null: SSE-S3 (AES256) and no KMS permissions on the role."
  type        = string
  default     = null
}

variable "versioning" {
  description = <<-EOT
    Versioning status of the bucket: "Enabled" (default; previous versions of overwritten or deleted objects are kept,
    so the bucket can go back to the point of a database backup), "Suspended" (stop versioning a bucket that was ever
    versioned; S3 cannot return it to unversioned) or "Disabled" (only for a new bucket that was never versioned).
  EOT
  type        = string
  default     = "Enabled"

  validation {
    condition     = contains(["Enabled", "Suspended", "Disabled"], var.versioning)
    error_message = "versioning must be \"Enabled\", \"Suspended\" or \"Disabled\" (Disabled only for a bucket that was never versioned)."
  }
}

variable "noncurrent_version_expiration_days" {
  description = "With versioning: days a previous version is kept. Match the retention of the MongoDB backups it pairs with."
  type        = number
  default     = 35
}

variable "abort_incomplete_multipart_upload_days" {
  description = "Days after which the parts of an upload that never completed are deleted."
  type        = number
  default     = 1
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
  description = "Kubernetes namespace of the Tasuke Desk release."
  type        = string
}

variable "service_account_name" {
  description = <<-EOT
    Exact name of the API pods' ServiceAccount, the only identity allowed to assume the role. Pass the same value as
    the chart's serviceAccount.name (the example does). Without serviceAccount.name the chart names it
    <fullname>-api, where fullname is the release name when it already contains "tasuke-desk" (release tasuke-desk:
    tasuke-desk-api) and <release>-tasuke-desk otherwise (release desk: desk-tasuke-desk-api).
  EOT
  type        = string

  validation {
    condition     = length(var.service_account_name) <= 63 && can(regex("^[a-z0-9]([-a-z0-9]*[a-z0-9])?$", var.service_account_name))
    error_message = "service_account_name must be a Kubernetes name: lowercase letters, digits and '-', at most 63 characters."
  }
}

variable "role_name" {
  description = "Name of the IAM role for the API. Null: <bucket_name>-api."
  type        = string
  default     = null
}

variable "permissions_boundary_arn" {
  description = "Optional permissions boundary for the IAM role, when the account requires one."
  type        = string
  default     = null
}

variable "force_destroy" {
  description = "Let terraform destroy delete a bucket that still has objects. Keep false outside test accounts."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Tags for every resource of the module."
  type        = map(string)
  default     = {}
}
