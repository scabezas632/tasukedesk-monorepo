variable "project_id" {
  description = "Existing Atlas project to create the cluster in. Null: create a project (org_id and project_name)."
  type        = string
  default     = null
}

variable "org_id" {
  description = "Atlas organization id, only to create the project (project_id null)."
  type        = string
  default     = null
}

variable "project_name" {
  description = "Name of the Atlas project to create (project_id null)."
  type        = string
  default     = "tasuke-desk"
}

variable "cluster_name" {
  description = "Name of the Atlas cluster."
  type        = string
  default     = "tasuke-desk"

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9-]{0,62}$", var.cluster_name))
    error_message = "cluster_name must be letters, digits and '-', at most 63 characters, not starting with '-'."
  }
}

variable "instance_size" {
  description = <<-EOT
    Dedicated tier of the cluster (M10 or larger). Shared and free tiers (M0, M2, M5, Flex) cannot use PrivateLink or
    VPC peering and have no continuous backup, which docs/15 requires for the restore procedure.
  EOT
  type        = string
  default     = "M10"

  validation {
    condition     = can(regex("^M[0-9]+$", var.instance_size)) && !contains(["M0", "M2", "M5"], var.instance_size)
    error_message = "instance_size must be a dedicated tier such as M10, M20 or M30."
  }
}

variable "mongodb_major_version" {
  description = "MongoDB major version of the cluster (the series Tasuke Desk is tested with, docs/15)."
  type        = string
  default     = "8.0"
}

variable "aws_region" {
  description = "AWS region of the cluster, in AWS form (us-east-1): the EKS cluster's region, so traffic stays in it."
  type        = string

  validation {
    condition     = can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", var.aws_region))
    error_message = "aws_region must be an AWS region name such as us-east-1 or sa-east-1."
  }
}

variable "disk_size_gb" {
  description = "Initial disk of each node in GB. Null: the tier's default. Storage auto-scaling is on, so Atlas manages the size afterwards and later changes of this value are ignored."
  type        = number
  default     = null
}

variable "termination_protection" {
  description = "Atlas refuses to delete the cluster while true (terraform destroy fails). Keep it outside test projects."
  type        = bool
  default     = true
}

variable "database_name" {
  description = <<-EOT
    The organization database (TASUKE_DATABASE); the directory is <database_name>_directory (ADR-0030 §3). It goes in
    the connection string, which is how the API learns it. Do not change it after the first start.
  EOT
  type        = string
  default     = "tasuke"

  validation {
    condition     = can(regex("^[A-Za-z0-9_-]{1,40}$", var.database_name))
    error_message = "database_name must be letters, digits, '_' or '-', at most 40 characters."
  }
}

variable "database_username" {
  description = "Database user of the API: readWrite on database_name and <database_name>_directory only, scoped to this cluster."
  type        = string
  default     = "tasuke"
}

variable "database_password" {
  description = "Password of the database user. Null: a random one (32 letters and digits). Either way it ends in the Terraform state: keep the state encrypted."
  type        = string
  default     = null
  sensitive   = true

  validation {
    condition     = var.database_password == null || try(length(var.database_password) >= 24, false)
    error_message = "database_password must be null (generated) or at least 24 characters."
  }
}

variable "network_access" {
  description = <<-EOT
    How the cluster is reached; never from everywhere.
    - "privatelink" (default, recommended for EKS): an AWS PrivateLink interface endpoint in the VPC; traffic never
      leaves AWS. Needs vpc_id, privatelink_subnet_ids and privatelink_allowed_security_group_ids or
      privatelink_allowed_cidr_blocks.
    - "vpc_peering": a peering between the Atlas network container and the VPC, routes in route_table_ids and the VPC's
      CIDR in the access list. Needs vpc_id, vpc_cidr_block, route_table_ids and atlas_cidr_block.
    - "ip_access_list": public endpoint limited to ip_access_list (e.g. the NAT gateways' Elastic IPs, as /32).
  EOT
  type        = string
  default     = "privatelink"

  validation {
    condition     = contains(["privatelink", "vpc_peering", "ip_access_list"], var.network_access)
    error_message = "network_access must be \"privatelink\", \"vpc_peering\" or \"ip_access_list\"."
  }
}

variable "vpc_id" {
  description = "VPC of the EKS cluster (privatelink and vpc_peering)."
  type        = string
  default     = null
}

variable "privatelink_subnet_ids" {
  description = "Private subnets of the EKS nodes for the interface endpoint, one per availability zone they run in; never public subnets (privatelink)."
  type        = list(string)
  default     = []
}

variable "privatelink_allowed_security_group_ids" {
  description = "Security groups of the EKS nodes (the cluster security group for managed node groups, or the node group's own), allowed to the endpoint on the Atlas PrivateLink ports, TCP 1024-65535 (privatelink)."
  type        = list(string)
  default     = []
}

variable "privatelink_allowed_cidr_blocks" {
  description = "CIDRs that may reach the endpoint, e.g. the node subnets (privatelink). Never 0.0.0.0/0."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for c in var.privatelink_allowed_cidr_blocks : can(cidrhost(c, 0)) && !endswith(c, "/0")])
    error_message = "privatelink_allowed_cidr_blocks must be valid CIDRs, none of them /0."
  }
}

variable "vpc_cidr_block" {
  description = "CIDR of the VPC, added to the Atlas access list (vpc_peering)."
  type        = string
  default     = null
}

variable "route_table_ids" {
  description = "Route tables of the node subnets, which get a route to atlas_cidr_block through the peering (vpc_peering)."
  type        = list(string)
  default     = []
}

variable "atlas_cidr_block" {
  description = "CIDR of the Atlas network container, /21 or larger, not overlapping the VPC (vpc_peering). It cannot change once the project has a cluster."
  type        = string
  default     = "192.168.248.0/21"
}

variable "ip_access_list" {
  description = "CIDRs allowed to the public endpoint (ip_access_list), e.g. [\"203.0.113.10/32\"]. Never 0.0.0.0/0."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for c in var.ip_access_list : can(cidrhost(c, 0)) && !endswith(c, "/0")])
    error_message = "ip_access_list must be valid CIDRs, none of them /0: Atlas must never be open to every address."
  }
}

variable "app_name" {
  description = "appName of the connection string, which Atlas shows next to each connection."
  type        = string
  default     = "tasuke-desk"
}

variable "tags" {
  description = "Tags for the AWS resources, and labels-as-tags for the Atlas project and cluster."
  type        = map(string)
  default     = {}
}
