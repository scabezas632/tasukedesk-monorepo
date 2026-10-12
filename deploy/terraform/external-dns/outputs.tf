output "role_arn" {
  description = "IAM role external-dns assumes (IRSA)."
  value       = aws_iam_role.this.arn
}

output "policy_json" {
  description = "The permissions of the role, for a team that installs external-dns its own way."
  value       = data.aws_iam_policy_document.records.json
}
