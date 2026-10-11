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

variable "versioning_enabled" {
  description = "Keep previous versions of overwritten or deleted objects, to restore the bucket to the point of a database backup."
  type        = bool
  default     = false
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
  description = "ServiceAccount of the API pods: <release>-tasuke-desk-api unless the chart's serviceAccount.name says otherwise."
  type        = string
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
