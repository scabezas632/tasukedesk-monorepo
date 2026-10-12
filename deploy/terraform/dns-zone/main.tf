# Route 53 hosted zone for a subdomain the company delegates to AWS once (ADR-0052, docs/15): for example
# desk.tuempresa.com, or aws.tuempresa.com to hold several names. After the first apply, create the NS records of
# `name_servers` for that name at the current DNS provider of the parent domain; from then on external-dns and ACM
# validation write the records here without anybody touching the parent domain again.
#
# No provider block: the caller's aws provider decides the account. Pin it by release tag (docs/15):
#   source = "git::https://github.com/<org>/<repo>.git//deploy/terraform/dns-zone?ref=vX.Y.Z"

resource "aws_route53_zone" "this" {
  name          = var.domain_name
  comment       = var.comment
  force_destroy = var.force_destroy
  tags          = var.tags
}
