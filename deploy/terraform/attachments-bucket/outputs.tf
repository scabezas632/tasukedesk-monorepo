output "bucket_name" {
  description = "Name of the attachments bucket."
  value       = aws_s3_bucket.this.id
}

output "bucket_arn" {
  description = "ARN of the attachments bucket."
  value       = aws_s3_bucket.this.arn
}

output "prefix" {
  description = "Key prefix the API's role may write under."
  value       = var.prefix
}

output "role_arn" {
  description = "IAM role for the API's ServiceAccount: the chart's serviceAccount.irsaRoleArn."
  value       = aws_iam_role.api.arn
}
