variable "domain_name" {
  description = "The public name of the installation (the host of the chart's publicUrl), e.g. desk.tuempresa.com."
  type        = string
}

variable "subject_alternative_names" {
  description = "Other names on the certificate, e.g. the address for the customers (the host of the chart's customerPublicUrl), the domains for the status pages (those of statusPublicUrls), those for the portals of the academy (academyPublicUrls), or the API's name in the two-name mode (hosts.api)."
  type        = list(string)
  default     = []
}

variable "zone_id" {
  description = "Route 53 hosted zone that holds domain_name and every alternative name (dns-zone's zone_id)."
  type        = string
}

variable "key_algorithm" {
  description = "Key algorithm of the certificate (the ALB accepts RSA_2048 and EC_prime256v1, among others)."
  type        = string
  default     = "RSA_2048"
}

variable "tags" {
  description = "Tags of the certificate."
  type        = map(string)
  default     = {}
}
