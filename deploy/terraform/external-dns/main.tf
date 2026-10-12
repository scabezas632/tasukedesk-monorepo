# external-dns for Tasuke Desk on EKS (ADR-0052, docs/15): it watches the Ingresses that carry the
# external-dns.alpha.kubernetes.io/hostname annotation (the chart's ingress.externalDns.enabled) and keeps their
# records in ONE Route 53 zone pointing at the ALB. Its IAM role (IRSA) can change records of that zone only.
#
# No provider blocks: the caller's aws and helm providers decide the account and the cluster. Pin it by release tag:
#   source = "git::https://github.com/<org>/<repo>.git//deploy/terraform/external-dns?ref=vX.Y.Z"

data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  oidc_issuer = trimprefix(var.oidc_provider_url, "https://")
  role_name   = coalesce(var.role_name, "${var.release_name}-${substr(var.zone_id, 0, 12)}")
  zone_arn    = "arn:${data.aws_partition.current.partition}:route53:::hostedzone/${var.zone_id}"
}

# IRSA: only the ServiceAccount of this external-dns, in its namespace, assumes the role through the cluster's OIDC provider.
data "aws_iam_policy_document" "assume_role" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [var.oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_issuer}:sub"
      values   = ["system:serviceaccount:${var.namespace}:${var.release_name}"]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_issuer}:aud"
      values   = ["sts.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "this" {
  name                 = local.role_name
  assume_role_policy   = data.aws_iam_policy_document.assume_role.json
  permissions_boundary = var.permissions_boundary_arn
  tags                 = var.tags
}

# The records of the one zone, and the two reads external-dns needs to find it and what it holds.
data "aws_iam_policy_document" "records" {
  statement {
    sid       = "ChangeRecordsOfTheZone"
    actions   = ["route53:ChangeResourceRecordSets", "route53:ListResourceRecordSets"]
    resources = [local.zone_arn]
  }

  statement {
    sid       = "FindTheZone"
    actions   = ["route53:ListHostedZones"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "records" {
  name   = "route53-records"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.records.json
}

resource "helm_release" "external_dns" {
  name             = var.release_name
  namespace        = var.namespace
  create_namespace = var.create_namespace
  repository       = "https://kubernetes-sigs.github.io/external-dns/"
  chart            = "external-dns"
  version          = var.chart_version

  values = [yamlencode({
    provider      = { name = "aws" }
    sources       = ["ingress"]
    domainFilters = [var.domain_name]
    # Only the zone of this module, even when the account holds others for the same name.
    extraArgs  = ["--zone-id-filter=${var.zone_id}", "--aws-zone-type=public"]
    policy     = var.policy
    registry   = "txt"
    txtOwnerId = var.txt_owner_id
    env        = [{ name = "AWS_DEFAULT_REGION", value = data.aws_region.current.region }]
    serviceAccount = {
      create      = true
      name        = var.release_name
      annotations = { "eks.amazonaws.com/role-arn" = aws_iam_role.this.arn }
    }
  })]
}
