output "attachments_bucket_name" {
  description = "Attachments bucket."
  value       = module.attachments_bucket.bucket_name
}

output "api_role_arn" {
  description = "IAM role of the API's ServiceAccount."
  value       = module.attachments_bucket.role_arn
}

output "alb_hostname_command" {
  description = "Command that prints the ALB's DNS name, the target of the two DNS records."
  value       = "kubectl get ingress -n ${var.namespace} -l app.kubernetes.io/instance=${var.release_name} -o jsonpath='{.items[0].status.loadBalancer.ingress[0].hostname}'"
}
