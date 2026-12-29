# Attachments bucket of a Tasuke Desk installation on AWS and the IAM role (IRSA) its API assumes. With panel_origins it
# also holds the videos of the academy's articles, in a folder of their own.
#
# - Private: Block Public Access on, ACLs disabled, no bucket policy grants, no public URLs. Attachments always go
#   through the API and the panel's server with the agent's or customer's authorization (ADR-0049). Only the videos
#   travel straight between the browser and the bucket, with addresses the API signs for one file and at most an hour
#   (ADR-0170 §1); the CORS rule lets the panel, and nobody else, upload them.
# - TLS only (aws:SecureTransport, TLS 1.2 or newer) and encrypted at rest (SSE-S3, or SSE-KMS with kms_key_arn).
# - Lifecycle: the parts of uploads that never completed are deleted; with versioning, previous versions expire.
#   Unlinked attachments are deleted by the API's own scheduler (ADR-0049 §1); S3 cannot tell an orphan apart.
# - The role reaches only s3:PutObject, s3:GetObject and s3:DeleteObject on <bucket>/<prefix>/* (and on
#   <bucket>/<videos_prefix>/* with panel_origins), plus the KMS actions S3 needs when kms_key_arn is set, and only for
#   the API's ServiceAccount. With writes_captions, also its own jobs of Amazon Transcribe, and no others.

data "aws_partition" "current" {}
data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

locals {
  role_name      = coalesce(var.role_name, "${var.bucket_name}-api")
  oidc_issuer    = trimprefix(var.oidc_provider_url, "https://")
  holds_videos   = length(var.panel_origins) > 0
  prefixes       = distinct(concat([var.prefix], local.holds_videos ? [var.videos_prefix] : []))
  uses_kms       = var.kms_key_arn != null
  captions_jobs  = "arn:${data.aws_partition.current.partition}:transcribe:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:transcription-job/tasuke-*"
  s3_service_url = "s3.${data.aws_region.current.region}.amazonaws.com"
}

resource "aws_s3_bucket" "this" {
  bucket        = var.bucket_name
  force_destroy = var.force_destroy
  tags          = var.tags
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket                  = aws_s3_bucket.this.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = local.uses_kms ? "aws:kms" : "AES256"
      kms_master_key_id = var.kms_key_arn
    }
    # Fewer KMS calls (and cost) with SSE-KMS; no effect with SSE-S3.
    bucket_key_enabled = local.uses_kms
  }
}

resource "aws_s3_bucket_versioning" "this" {
  bucket = aws_s3_bucket.this.id

  versioning_configuration {
    # The input is the status itself, so what is planned is what S3 gets. S3 refuses "Disabled" on a bucket that was
    # ever versioned: such a bucket can only be "Suspended".
    status = var.versioning
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    id     = "abort-incomplete-multipart-uploads"
    status = "Enabled"

    filter {}

    abort_incomplete_multipart_upload {
      days_after_initiation = var.abort_incomplete_multipart_upload_days
    }
  }

  rule {
    id = "expire-previous-versions"
    # Suspended buckets still hold the previous versions made while versioning was on: keep expiring them.
    status = var.versioning == "Disabled" ? "Disabled" : "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = var.noncurrent_version_expiration_days
    }

    # Delete markers left alone once their previous versions expired.
    expiration {
      expired_object_delete_marker = true
    }
  }

  depends_on = [aws_s3_bucket_versioning.this]
}

# The editor's browser sends the videos itself, so the bucket has to answer the panel's preflight. It also reads them back
# to join the audio of another language to one (ADR-0179 §6). Watching one needs no rule: a page plays a video of another
# origin without CORS.
resource "aws_s3_bucket_cors_configuration" "videos" {
  count  = local.holds_videos ? 1 : 0
  bucket = aws_s3_bucket.this.id

  cors_rule {
    id              = "panel-videos"
    allowed_origins = var.panel_origins
    allowed_methods = ["PUT", "GET"]
    # What the API signs in the address (s3-article-video.store.ts); the last two only with SSE-KMS.
    allowed_headers = [
      "content-type",
      "if-none-match",
      "x-amz-server-side-encryption",
      "x-amz-server-side-encryption-aws-kms-key-id",
    ]
    max_age_seconds = 3600
  }
}

data "aws_iam_policy_document" "bucket" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.this.arn, "${aws_s3_bucket.this.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }

  statement {
    sid       = "DenyOutdatedTls"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.this.arn, "${aws_s3_bucket.this.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "NumericLessThan"
      variable = "s3:TlsVersion"
      values   = ["1.2"]
    }
  }
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.bucket.json

  # The public access block must exist first, or a policy change could briefly be evaluated without it.
  depends_on = [aws_s3_bucket_public_access_block.this]
}

# IRSA: only the API's ServiceAccount, in its namespace, can assume the role through the cluster's OIDC provider.
data "aws_iam_policy_document" "assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [var.oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_issuer}:sub"
      values   = ["system:serviceaccount:${var.namespace}:${var.service_account_name}"]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_issuer}:aud"
      values   = ["sts.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "api" {
  name                 = local.role_name
  description          = "Tasuke Desk API: attachments in s3://${var.bucket_name}/${var.prefix}/"
  assume_role_policy   = data.aws_iam_policy_document.assume_role.json
  permissions_boundary = var.permissions_boundary_arn
  tags                 = var.tags
}

data "aws_iam_policy_document" "api" {
  statement {
    sid       = "AttachmentObjects"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
    resources = [for prefix in local.prefixes : "${aws_s3_bucket.this.arn}/${prefix}/*"]
  }

  dynamic "statement" {
    for_each = local.uses_kms ? [var.kms_key_arn] : []

    content {
      sid       = "AttachmentEncryption"
      effect    = "Allow"
      actions   = ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey"]
      resources = [statement.value]

      # Only through S3 in this region, never as a general-purpose use of the key.
      condition {
        test     = "StringEquals"
        variable = "kms:ViaService"
        values   = [local.s3_service_url]
      }
    }
  }
}

# ADR-0179 §7: the subtitles of the videos. What the service writes never enters the bucket, so nothing of S3 is added: the
# role already reads the videos.
data "aws_iam_policy_document" "captions" {
  count = var.writes_captions ? 1 : 0

  # AWS has no resource to limit this one to.
  statement {
    sid       = "StartCaptions"
    effect    = "Allow"
    actions   = ["transcribe:StartTranscriptionJob"]
    resources = ["*"]
  }

  statement {
    sid       = "OwnCaptions"
    effect    = "Allow"
    actions   = ["transcribe:GetTranscriptionJob", "transcribe:DeleteTranscriptionJob"]
    resources = [local.captions_jobs]
  }
}

resource "aws_iam_role_policy" "captions" {
  count  = var.writes_captions ? 1 : 0
  name   = "captions"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.captions[0].json

  lifecycle {
    precondition {
      condition     = local.holds_videos
      error_message = "writes_captions needs the videos in this bucket: set panel_origins too."
    }
  }
}

resource "aws_iam_role_policy" "api" {
  name   = "attachments"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}
