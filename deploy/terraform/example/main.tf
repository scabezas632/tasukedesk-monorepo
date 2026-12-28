# Example: Tasuke Desk on an existing EKS cluster with MongoDB Atlas (docs/15-despliegue-en-kubernetes.md), on ONE
# public name (ADR-0052). A reference, not a module: the modules are ../attachments-bucket, ../dns-zone,
# ../acm-certificate, ../external-dns and, optionally, ../atlas, which a company's own Terraform sources pinned by release tag:
#   source = "git::https://github.com/<org>/<repo>.git//deploy/terraform/<module>?ref=vX.Y.Z"
# It assumes, before the first apply:
# - the AWS Load Balancer Controller in the cluster;
# - the namespace and the API's Secret in it (MONGODB_URI and the client secret of the identity provider), for
#   example synchronised from AWS Secrets Manager by the External Secrets Operator. Terraform never sees a secret
#   value here; the chart generates the installation's own keys. With atlas_enabled, the module creates the cluster and
#   its user, and the sensitive `atlas_mongodb_uri` output is the MONGODB_URI to put in that Secret (docs/15).
# With dns_zone_name: the zone, the certificate and external-dns are created too; then create the NS record of the
# `delegation_records` output at the parent domain's DNS provider, once.

provider "aws" {
  region = var.region
}

data "aws_eks_cluster" "this" {
  name = var.cluster_name
}

data "aws_iam_openid_connect_provider" "this" {
  url = data.aws_eks_cluster.this.identity[0].oidc[0].issuer
}

locals {
  # Named explicitly (serviceAccount.name below) so the IAM trust policy and the chart cannot drift apart.
  api_service_account = "${var.release_name}-api"
}

locals {
  manage_dns = var.dns_zone_name != null
}

module "dns_zone" {
  source = "../dns-zone"
  count  = local.manage_dns ? 1 : 0

  domain_name = var.dns_zone_name
  tags        = var.tags
}

module "certificate" {
  source = "../acm-certificate"
  count  = local.manage_dns ? 1 : 0

  domain_name               = var.public_host
  subject_alternative_names = concat(var.customer_host == null ? [] : [var.customer_host], var.status_hosts, var.academy_hosts)
  zone_id                   = module.dns_zone[0].zone_id
  tags                      = var.tags
}

module "external_dns" {
  source = "../external-dns"
  count  = local.manage_dns ? 1 : 0

  zone_id           = module.dns_zone[0].zone_id
  domain_name       = module.dns_zone[0].domain_name
  oidc_provider_arn = data.aws_iam_openid_connect_provider.this.arn
  oidc_provider_url = data.aws_eks_cluster.this.identity[0].oidc[0].issuer
  txt_owner_id      = var.cluster_name
  tags              = var.tags
}

module "attachments_bucket" {
  source = "../attachments-bucket"

  bucket_name          = var.attachments_bucket_name
  prefix               = "attachments"
  kms_key_arn          = var.attachments_kms_key_arn
  versioning           = "Enabled"
  oidc_provider_arn    = data.aws_iam_openid_connect_provider.this.arn
  oidc_provider_url    = data.aws_eks_cluster.this.identity[0].oidc[0].issuer
  namespace            = var.namespace
  service_account_name = local.api_service_account
  tags                 = var.tags
}

# Optional: MongoDB Atlas (../atlas), reached from the EKS VPC through PrivateLink. Credentials from the environment
# (MONGODB_ATLAS_CLIENT_ID and MONGODB_ATLAS_CLIENT_SECRET of an Atlas service account); without atlas_enabled the
# provider is never used.
provider "mongodbatlas" {}

module "atlas" {
  source = "../atlas"
  count  = var.atlas_enabled ? 1 : 0

  project_id     = var.atlas_project_id
  org_id         = var.atlas_org_id
  cluster_name   = var.atlas_cluster_name
  instance_size  = var.atlas_instance_size
  aws_region     = var.region
  database_name  = "tasuke"
  network_access = "privatelink"
  vpc_id         = data.aws_eks_cluster.this.vpc_config[0].vpc_id
  # The endpoint lives in the nodes' private subnets (never the cluster's full subnet list, which may hold public
  # ones); its security group admits the nodes on the Atlas PrivateLink ports (TCP 1024-65535). Managed node groups
  # carry the EKS cluster security group; self-managed nodes pass their own in atlas_node_security_group_ids.
  privatelink_subnet_ids = var.atlas_privatelink_subnet_ids
  privatelink_allowed_security_group_ids = (length(var.atlas_node_security_group_ids) > 0 ? var.atlas_node_security_group_ids :
  [data.aws_eks_cluster.this.vpc_config[0].cluster_security_group_id])
  tags = var.tags
}

provider "helm" {
  kubernetes = {
    host                   = data.aws_eks_cluster.this.endpoint
    cluster_ca_certificate = base64decode(data.aws_eks_cluster.this.certificate_authority[0].data)
    exec = {
      api_version = "client.authentication.k8s.io/v1beta1"
      command     = "aws"
      args        = ["eks", "get-token", "--cluster-name", var.cluster_name, "--region", var.region]
    }
  }
}

resource "helm_release" "tasuke" {
  name      = var.release_name
  namespace = var.namespace

  # The published chart (docs/16): oci://ghcr.io/scabezas632/charts/tasuke-desk at chart_version, whose images default
  # to the same version. With chart_version null, a local checkout of the chart (chart_path) instead.
  repository          = var.chart_version == null ? null : var.chart_repository
  chart               = var.chart_version == null ? var.chart_path : "tasuke-desk"
  version             = var.chart_version
  repository_username = var.chart_version == null ? null : var.chart_registry_username
  repository_password = var.chart_version == null ? null : var.chart_registry_password

  # The migrations Job runs as a pre-install/pre-upgrade hook and may wait up to 15 minutes (its
  # activeDeadlineSeconds): the release timeout must be longer.
  timeout = 1200
  # external-dns must be running to create the record once the ALB exists.
  depends_on = [module.external_dns]
  wait       = true
  # No automatic rollback: after a failed migration the previous version keeps running, and rolling back the release
  # does not undo data migrations (docs/15, "Volver atrás").
  atomic = false

  values = [yamlencode({
    publicUrl         = "https://${var.public_host}"
    customerPublicUrl = var.customer_host == null ? "" : "https://${var.customer_host}"
    statusPublicUrls  = [for host in var.status_hosts : "https://${host}"]
    academyPublicUrls = [for host in var.academy_hosts : "https://${host}"]
    generatedSecrets  = { enabled = true }
    imagePullSecrets  = [for name in var.image_pull_secrets : { name = name }]
    api = {
      # Null entries are dropped, so the chart's defaults (GHCR, tag = the chart's appVersion) apply.
      image          = { for k, v in { repository = var.api_image_repository, tag = var.image_tag } : k => v if v != null }
      existingSecret = var.api_secret_name
      trustedProxies = join(",", var.trusted_proxy_cidrs)
      env            = var.api_env
    }
    panel = {
      image = { for k, v in { repository = var.panel_image_repository, tag = var.image_tag } : k => v if v != null }
      # Null: the chart's generated password (ADR-0052). Never coalesce(): it fails on null and "" alike.
      existingSecret = var.panel_secret_name == null ? "" : var.panel_secret_name
      env            = var.panel_env
    }
    serviceAccount = {
      name        = local.api_service_account
      irsaRoleArn = module.attachments_bucket.role_arn
    }
    ingress = {
      scheme         = var.alb_scheme
      certificateArn = local.manage_dns ? module.certificate[0].certificate_arn : var.acm_certificate_arn
      externalDns    = { enabled = local.manage_dns }
    }
  })]
}
