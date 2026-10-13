# MongoDB Atlas for Tasuke Desk on EKS (docs/15, "Atlas con Terraform"): a dedicated replica set cluster (transactions,
# continuous backup), the API's own database user (readWrite on the organization database and the directory only) and
# private network access from the cluster's VPC. Output: the mongodb+srv connection string for the API's Secret.
#
# Optional: a team that already has Atlas, or creates it by hand, skips this module (docs/15 lists the requirements).
# No provider block: the caller's mongodbatlas provider (API key or service account) decides the organization and its
# aws provider the account of the VPC. Pin it by release tag (docs/15):
#   source = "git::https://github.com/<org>/<repo>.git//deploy/terraform/atlas?ref=vX.Y.Z"

locals {
  create_project = var.project_id == null
  project_id     = local.create_project ? mongodbatlas_project.this[0].id : var.project_id
  atlas_region   = upper(replace(var.aws_region, "-", "_"))

  privatelink    = var.network_access == "privatelink"
  vpc_peering    = var.network_access == "vpc_peering"
  ip_access_list = var.network_access == "ip_access_list"

  password = var.database_password != null ? var.database_password : random_password.database[0].result
}

resource "mongodbatlas_project" "this" {
  count = local.create_project ? 1 : 0

  org_id = var.org_id
  name   = var.project_name
  tags   = var.tags

  lifecycle {
    precondition {
      condition     = var.org_id != null
      error_message = "Set project_id (an existing project) or org_id (to create one)."
    }
  }
}

resource "mongodbatlas_advanced_cluster" "this" {
  project_id             = local.project_id
  name                   = var.cluster_name
  cluster_type           = "REPLICASET"
  mongo_db_major_version = var.mongodb_major_version

  # Continuous cloud backup (point-in-time restore), the basis of the restore procedure in docs/15 "Respaldo".
  backup_enabled                 = true
  pit_enabled                    = true
  termination_protection_enabled = var.termination_protection

  replication_specs = [{
    region_configs = [{
      provider_name = "AWS"
      region_name   = local.atlas_region
      priority      = 7
      electable_specs = {
        instance_size = var.instance_size
        node_count    = 3
        disk_size_gb  = var.disk_size_gb
      }
      auto_scaling = {
        disk_gb_enabled = true
      }
    }]
  }]

  advanced_configuration = {
    minimum_enabled_tls_protocol = "TLS1_2"
    javascript_enabled           = false
  }

  tags = var.tags

  lifecycle {
    # Disk auto-scaling is on: Atlas grows the disk and the provider then reads a size that differs from the
    # configuration. Without this every plan would try to shrink it back (and Atlas refuses to shrink below the data).
    ignore_changes = [replication_specs[0].region_configs[0].electable_specs.disk_size_gb]

    precondition {
      condition = !local.privatelink || (var.vpc_id != null && length(var.privatelink_subnet_ids) > 0 &&
      length(var.privatelink_allowed_security_group_ids) + length(var.privatelink_allowed_cidr_blocks) > 0)
      error_message = "network_access \"privatelink\" needs vpc_id, privatelink_subnet_ids and at least one of privatelink_allowed_security_group_ids or privatelink_allowed_cidr_blocks."
    }
    precondition {
      condition     = !local.vpc_peering || (var.vpc_id != null && var.vpc_cidr_block != null && length(var.route_table_ids) > 0)
      error_message = "network_access \"vpc_peering\" needs vpc_id, vpc_cidr_block and route_table_ids."
    }
    precondition {
      condition     = !local.ip_access_list || length(var.ip_access_list) > 0
      error_message = "network_access \"ip_access_list\" needs at least one CIDR in ip_access_list."
    }
  }
}

resource "random_password" "database" {
  count = var.database_password == null ? 1 : 0

  # Letters and digits only: the password goes into the connection string without any URL encoding.
  length  = 32
  special = false
}

resource "mongodbatlas_database_user" "api" {
  project_id         = local.project_id
  auth_database_name = "admin"
  username           = var.database_username
  password           = local.password
  description        = "Tasuke Desk API (deploy/terraform/atlas)"

  # Exactly the two databases of the installation (ADR-0030 §3); nothing at the project or cluster level.
  roles {
    role_name     = "readWrite"
    database_name = var.database_name
  }
  roles {
    role_name     = "readWrite"
    database_name = "${var.database_name}_directory"
  }

  # Valid on this cluster only, not on other clusters of the project.
  scopes {
    name = mongodbatlas_advanced_cluster.this.name
    type = "CLUSTER"
  }
}

# --- PrivateLink: an interface endpoint in the VPC, connected to the Atlas endpoint service of the region. ---

resource "mongodbatlas_privatelink_endpoint" "this" {
  count = local.privatelink ? 1 : 0

  project_id    = local.project_id
  provider_name = "AWS"
  region        = var.aws_region
}

resource "aws_security_group" "privatelink" {
  count = local.privatelink ? 1 : 0

  name_prefix = "${var.cluster_name}-atlas-"
  description = "Access to the MongoDB Atlas private endpoint of ${var.cluster_name}"
  vpc_id      = var.vpc_id
  tags        = var.tags

  lifecycle {
    create_before_destroy = true
  }
}

# Atlas maps each node to its own port of the endpoint, in 1024-65535.
resource "aws_vpc_security_group_ingress_rule" "privatelink_from_security_groups" {
  for_each = local.privatelink ? toset(var.privatelink_allowed_security_group_ids) : toset([])

  security_group_id            = aws_security_group.privatelink[0].id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 1024
  to_port                      = 65535
  description                  = "MongoDB Atlas from ${each.value}"
}

resource "aws_vpc_security_group_ingress_rule" "privatelink_from_cidrs" {
  for_each = local.privatelink ? toset(var.privatelink_allowed_cidr_blocks) : toset([])

  security_group_id = aws_security_group.privatelink[0].id
  cidr_ipv4         = each.value
  ip_protocol       = "tcp"
  from_port         = 1024
  to_port           = 65535
  description       = "MongoDB Atlas from ${each.value}"
}

resource "aws_vpc_endpoint" "atlas" {
  count = local.privatelink ? 1 : 0

  vpc_id             = var.vpc_id
  service_name       = mongodbatlas_privatelink_endpoint.this[0].endpoint_service_name
  vpc_endpoint_type  = "Interface"
  subnet_ids         = var.privatelink_subnet_ids
  security_group_ids = [aws_security_group.privatelink[0].id]
  # Atlas publishes the private names itself (the private endpoint connection string); no private hosted zone.
  private_dns_enabled = false
  tags                = merge(var.tags, { Name = "${var.cluster_name}-atlas" })
}

resource "mongodbatlas_privatelink_endpoint_service" "this" {
  count = local.privatelink ? 1 : 0

  project_id          = local.project_id
  private_link_id     = mongodbatlas_privatelink_endpoint.this[0].private_link_id
  endpoint_service_id = aws_vpc_endpoint.atlas[0].id
  provider_name       = "AWS"
}

# --- VPC peering: the Atlas network container peered with the VPC, routes to it and the VPC in the access list. ---

data "aws_caller_identity" "current" {
  count = local.vpc_peering ? 1 : 0
}

resource "mongodbatlas_network_container" "this" {
  count = local.vpc_peering ? 1 : 0

  project_id       = local.project_id
  provider_name    = "AWS"
  region_name      = local.atlas_region
  atlas_cidr_block = var.atlas_cidr_block
}

resource "mongodbatlas_network_peering" "this" {
  count = local.vpc_peering ? 1 : 0

  project_id             = local.project_id
  container_id           = mongodbatlas_network_container.this[0].container_id
  provider_name          = "AWS"
  accepter_region_name   = var.aws_region
  aws_account_id         = data.aws_caller_identity.current[0].account_id
  vpc_id                 = var.vpc_id
  route_table_cidr_block = var.vpc_cidr_block
}

resource "aws_vpc_peering_connection_accepter" "atlas" {
  count = local.vpc_peering ? 1 : 0

  vpc_peering_connection_id = mongodbatlas_network_peering.this[0].connection_id
  auto_accept               = true
  tags                      = merge(var.tags, { Name = "${var.cluster_name}-atlas" })
}

resource "aws_route" "atlas" {
  for_each = local.vpc_peering ? toset(var.route_table_ids) : toset([])

  route_table_id            = each.value
  destination_cidr_block    = var.atlas_cidr_block
  vpc_peering_connection_id = aws_vpc_peering_connection_accepter.atlas[0].id
}

# --- Access list: the VPC's CIDR with peering, or the given addresses. Never 0.0.0.0/0 (validated). ---

resource "mongodbatlas_project_ip_access_list" "this" {
  for_each = toset(local.vpc_peering ? [var.vpc_cidr_block] : (local.ip_access_list ? var.ip_access_list : []))

  project_id = local.project_id
  cidr_block = each.value
  comment    = "Tasuke Desk (deploy/terraform/atlas)"

  depends_on = [aws_vpc_peering_connection_accepter.atlas]
}

# Read back once the network access exists: the private endpoint's connection string only appears after the endpoint
# is available, and the peering's private string once the peering is active.
data "mongodbatlas_advanced_cluster" "this" {
  project_id = local.project_id
  name       = mongodbatlas_advanced_cluster.this.name

  depends_on = [
    mongodbatlas_privatelink_endpoint_service.this,
    mongodbatlas_project_ip_access_list.this,
    aws_route.atlas,
  ]
}

locals {
  connection_strings = data.mongodbatlas_advanced_cluster.this.connection_strings

  # The SRV address of this module's endpoint, among every private endpoint of the cluster.
  privatelink_srv = local.privatelink ? one([
    for pe in coalesce(local.connection_strings.private_endpoint, []) : pe.srv_connection_string
    if contains([for e in pe.endpoints : e.endpoint_id], aws_vpc_endpoint.atlas[0].id)
  ]) : null

  # Never the public address with private access: outputs.tf refuses a missing private string instead.
  srv = local.privatelink ? local.privatelink_srv : (
    local.vpc_peering ? local.connection_strings.private_srv : local.connection_strings.standard_srv
  )

  # mongodb+srv://<user>:<password>@<host>/<database>?...: TLS is on by default with mongodb+srv.
  mongodb_uri = format(
    "mongodb+srv://%s:%s@%s/%s?retryWrites=true&w=majority&appName=%s",
    urlencode(var.database_username),
    urlencode(local.password),
    trimprefix(coalesce(local.srv, "missing"), "mongodb+srv://"),
    var.database_name,
    var.app_name,
  )
}
