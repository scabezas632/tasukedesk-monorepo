variable "domain_name" {
  description = "The delegated subdomain the zone serves, in lower case and without a trailing dot, e.g. desk.tuempresa.com."
  type        = string

  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.domain_name))
    error_message = "domain_name must be a lower-case DNS name without a trailing dot, e.g. desk.tuempresa.com."
  }
}

variable "comment" {
  description = "Comment of the hosted zone."
  type        = string
  default     = "Tasuke Desk (ADR-0052): delegated from the parent domain"
}

variable "force_destroy" {
  description = "Let terraform destroy delete a zone that still has records. Keep false outside test accounts."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Tags of the hosted zone."
  type        = map(string)
  default     = {}
}
