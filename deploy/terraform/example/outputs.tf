output "attachments_bucket_name" {
  description = "Attachments bucket."
  value       = module.attachments_bucket.bucket_name
}

output "api_role_arn" {
  description = "IAM role of the API's ServiceAccount."
  value       = module.attachments_bucket.role_arn
}

output "delegation_records" {
  description = "With dns_zone_name: the NS record to create once at the parent domain's DNS provider."
  value       = local.manage_dns ? module.dns_zone[0].delegation_records : null
}

output "setup_code_command" {
  description = "Command that prints the setup code of the first administrator (ADR-0052), valid 24 hours."
  value       = "kubectl logs -n ${var.namespace} -l app.kubernetes.io/instance=${var.release_name},app.kubernetes.io/component=api --tail=-1 | grep installation_setup_code"
}

output "alb_hostname_command" {
  description = "Command that prints the ALB's DNS name, the target of the DNS record when external-dns does not create it."
  value       = "kubectl get ingress -n ${var.namespace} -l app.kubernetes.io/instance=${var.release_name} -o jsonpath='{.items[0].status.loadBalancer.ingress[0].hostname}'"
}

output "atlas_mongodb_uri" {
  description = "With atlas_enabled: MONGODB_URI for the API's Secret (terraform output -raw atlas_mongodb_uri; docs/15)."
  value       = var.atlas_enabled ? module.atlas[0].mongodb_uri : null
  sensitive   = true
}
