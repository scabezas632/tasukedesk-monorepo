output "certificate_arn" {
  description = "ARN of the validated certificate: the chart's ingress.certificateArn."
  value       = aws_acm_certificate_validation.this.certificate_arn
}
