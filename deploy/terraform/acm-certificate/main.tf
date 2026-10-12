# ACM certificate for the public address of Tasuke Desk (ADR-0052, docs/15), validated by DNS in a Route 53 zone
# (dns-zone, or any zone the company already has). The ALB of the chart's Ingress uses it: pass `certificate_arn` as
# the chart's ingress.certificateArn. ACM renews it by itself while the validation records stay in the zone.
#
# Create it in the region of the cluster (an ALB only takes certificates of its own region): the caller's aws
# provider decides. Pin it by release tag (docs/15):
#   source = "git::https://github.com/<org>/<repo>.git//deploy/terraform/acm-certificate?ref=vX.Y.Z"

resource "aws_acm_certificate" "this" {
  domain_name               = var.domain_name
  subject_alternative_names = var.subject_alternative_names
  validation_method         = "DNS"
  key_algorithm             = var.key_algorithm
  tags                      = var.tags

  lifecycle {
    create_before_destroy = true
  }
}

# One record per distinct validation name (a name and its wildcard share one).
resource "aws_route53_record" "validation" {
  for_each = {
    for option in aws_acm_certificate.this.domain_validation_options : option.resource_record_name => {
      type  = option.resource_record_type
      value = option.resource_record_value
    }...
  }

  zone_id         = var.zone_id
  name            = each.key
  type            = each.value[0].type
  records         = [each.value[0].value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "this" {
  certificate_arn         = aws_acm_certificate.this.arn
  validation_record_fqdns = [for record in aws_route53_record.validation : record.fqdn]
}
