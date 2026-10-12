output "zone_id" {
  description = "Id of the hosted zone (for acm-certificate and external-dns)."
  value       = aws_route53_zone.this.zone_id
}

output "zone_arn" {
  description = "ARN of the hosted zone."
  value       = aws_route53_zone.this.arn
}

output "domain_name" {
  description = "The delegated subdomain."
  value       = aws_route53_zone.this.name
}

output "name_servers" {
  description = "The four name servers of the zone: create one NS record for domain_name with these values at the parent domain's DNS provider, once."
  value       = aws_route53_zone.this.name_servers
}

output "delegation_records" {
  description = "The NS record to create at the parent domain's DNS provider, written as a zone file line."
  value       = "${aws_route53_zone.this.name}. 172800 IN NS ${join(" ", formatlist("%s.", aws_route53_zone.this.name_servers))}"
}
