output "mongodb_uri" {
  description = <<-EOT
    MONGODB_URI of the API, with the user's password: the value for the API's existing Secret (api.existingSecret,
    docs/15 step 3), e.g. written to AWS Secrets Manager and synchronised by External Secrets. Over PrivateLink or
    peering it only resolves from inside the VPC.
  EOT
  value       = local.mongodb_uri
  sensitive   = true

  precondition {
    condition     = local.srv != null && local.srv != ""
    error_message = "Atlas has not published the cluster's connection string for this network access yet (the private endpoint or the peering is still pending): run terraform apply again once it is available."
  }
}

output "database_password" {
  description = "Password of the API's database user (generated or given)."
  value       = local.password
  sensitive   = true
}

output "database_username" {
  description = "Database user of the API."
  value       = mongodbatlas_database_user.api.username
}

output "database_names" {
  description = "The organization database and the directory, the only two the user can read and write."
  value       = [var.database_name, "${var.database_name}_directory"]
}

output "project_id" {
  description = "Atlas project of the cluster."
  value       = local.project_id
}

output "cluster_name" {
  description = "Name of the Atlas cluster."
  value       = mongodbatlas_advanced_cluster.this.name
}

output "privatelink_vpc_endpoint_id" {
  description = "With privatelink: the interface endpoint in the VPC."
  value       = local.privatelink ? aws_vpc_endpoint.atlas[0].id : null
}

output "peering_connection_id" {
  description = "With vpc_peering: the accepted peering connection."
  value       = local.vpc_peering ? aws_vpc_peering_connection_accepter.atlas[0].id : null
}
