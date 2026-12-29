#!/bin/sh
# What the chart renders for the stores of files that are off by default:
# - api.attachments.previous (ADR-0072 §4), the store the attachments move away from during a change of store. Set, the
#   API container gets ATTACHMENT_STORE_PREVIOUS and, for s3, ATTACHMENT_PREVIOUS_S3_*; unset, none of them; and the
#   chart refuses a previous store that is the current one, as the API does at startup.
# - api.articleVideos (ADR-0170 §1), the videos of the academy's articles: ARTICLE_VIDEO_STORE and ARTICLE_VIDEO_S3_*,
#   and who writes their subtitles (ADR-0179 §7): ARTICLE_CAPTIONS_GENERATOR.
# Run from the repository root: sh deploy/helm/tasuke-desk/ci/file-stores-check.sh
set -eu

CHART=${CHART:-deploy/helm/tasuke-desk}
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT
failures=0

fail() {
  echo "FAIL  $1"
  failures=$((failures + 1))
}

render() {
  helm template tasuke-desk "$CHART" -n tasuke -f "$CHART/ci/ci-values.yaml" --show-only templates/api-deployment.yaml "$@"
}

# Those variables of the API container as NAME=value lines (value unquoted), sorted.
stores_env() {
  awk '
    /^ *- name: api$/ { in_api = 1; next }
    in_api && /^ *- name: (ATTACHMENT_[A-Z0-9_]*PREVIOUS[A-Z0-9_]*|ARTICLE_VIDEO_[A-Z0-9_]*|ARTICLE_CAPTIONS_GENERATOR)$/ { name = $3; getline; sub(/^ *value: /, ""); gsub(/"/, ""); print name "=" $0 }
  ' "$OUT" | sort
}

# expect_env <name> <expected NAME=value lines, one per line, sorted; empty for none> [helm args...]
expect_env() {
  name=$1 expected=$2
  shift 2
  if ! render "$@" > "$OUT" 2>&1; then
    fail "$name (does not render)"
    grep -E 'Error' "$OUT" | head -3 | sed 's/^/      /'
    return
  fi
  actual=$(stores_env)
  if [ "$actual" = "$expected" ]; then
    echo "ok    $name"
  else
    fail "$name"
    printf '      expected:\n%s\n      rendered:\n%s\n' "$expected" "$actual" | sed 's/^/      /'
  fi
}

# refused <name> <expected error> [helm args...]
refused() {
  name=$1 expected=$2
  shift 2
  if render "$@" > "$OUT" 2>&1; then
    fail "$name (rendered)"
  elif grep -qF -- "$expected" "$OUT"; then
    echo "ok    $name"
  else
    fail "$name"
    grep -E 'Error' "$OUT" | head -3 | sed 's/^/      /'
  fi
}

# ci-values: the current store is s3 (example-tasuke-attachments, us-east-1, prefix attachments).
expect_env "no previous store and no videos: none of their variables" ""

expect_env "previous gridfs: ATTACHMENT_STORE_PREVIOUS only" "ATTACHMENT_STORE_PREVIOUS=gridfs" \
  --set api.attachments.previous.store=gridfs

expect_env "previous s3 (another bucket): every ATTACHMENT_PREVIOUS_S3_* variable" "$(printf '%s\n' \
  ATTACHMENT_PREVIOUS_S3_BUCKET=old-tasuke-attachments \
  ATTACHMENT_PREVIOUS_S3_ENDPOINT=http://minio.storage:9000 \
  ATTACHMENT_PREVIOUS_S3_KMS_KEY_ID=alias/old-tasuke \
  ATTACHMENT_PREVIOUS_S3_PREFIX=tasuke/files \
  ATTACHMENT_PREVIOUS_S3_REGION=sa-east-1 \
  ATTACHMENT_STORE_PREVIOUS=s3)" \
  --set api.attachments.previous.store=s3 --set api.attachments.previous.s3.bucket=old-tasuke-attachments \
  --set api.attachments.previous.s3.region=sa-east-1 --set api.attachments.previous.s3.prefix=tasuke/files \
  --set api.attachments.previous.s3.kmsKeyId=alias/old-tasuke --set api.attachments.previous.s3.endpoint=http://minio.storage:9000

expect_env "previous s3 without the optional settings: bucket, region and the default prefix" "$(printf '%s\n' \
  ATTACHMENT_PREVIOUS_S3_BUCKET=example-tasuke-attachments \
  ATTACHMENT_PREVIOUS_S3_PREFIX=attachments \
  ATTACHMENT_PREVIOUS_S3_REGION=us-east-1 \
  ATTACHMENT_STORE_PREVIOUS=s3)" \
  --set api.attachments.store=gridfs --set api.attachments.previous.store=s3 \
  --set api.attachments.previous.s3.bucket=example-tasuke-attachments --set api.attachments.previous.s3.region=us-east-1

refused "previous gridfs while the current store is gridfs" "api.attachments.previous.store cannot be the current store (gridfs)" \
  --set api.attachments.store=gridfs --set api.attachments.previous.store=gridfs
refused "previous s3 with the current bucket, prefix and endpoint" "api.attachments.previous cannot be the current store" \
  --set api.attachments.previous.store=s3 --set api.attachments.previous.s3.bucket=example-tasuke-attachments \
  --set api.attachments.previous.s3.region=sa-east-1 --set api.attachments.previous.s3.prefix=/attachments/
refused "previous s3 whose endpoint differs only in case and trailing slashes" "api.attachments.previous cannot be the current store" \
  --set api.attachments.s3.endpoint=http://minio.storage:9000 --set api.attachments.previous.store=s3 \
  --set api.attachments.previous.s3.bucket=example-tasuke-attachments --set api.attachments.previous.s3.region=sa-east-1 \
  --set api.attachments.previous.s3.prefix=attachments --set api.attachments.previous.s3.endpoint=HTTP://MinIO.storage:9000//
refused "previous s3 without a bucket" "api.attachments.previous.s3.bucket is required" \
  --set api.attachments.previous.store=s3 --set api.attachments.previous.s3.region=sa-east-1
refused "previous s3 without a region" "api.attachments.previous.s3.region is required" \
  --set api.attachments.previous.store=s3 --set api.attachments.previous.s3.bucket=old-tasuke-attachments
refused "an unknown previous store" "api.attachments.previous.store must be empty, gridfs or s3" \
  --set api.attachments.previous.store=azure

expect_env "videos in the attachments' bucket, in the default folder" "$(printf '%s\n' \
  ARTICLE_VIDEO_S3_BUCKET=example-tasuke-attachments \
  ARTICLE_VIDEO_S3_PREFIX=videos \
  ARTICLE_VIDEO_S3_REGION=us-east-1 \
  ARTICLE_VIDEO_STORE=s3)" \
  --set api.articleVideos.store=s3 --set api.articleVideos.s3.bucket=example-tasuke-attachments --set api.articleVideos.s3.region=us-east-1

expect_env "videos with every optional setting" "$(printf '%s\n' \
  ARTICLE_VIDEO_S3_BUCKET=example-tasuke-videos \
  ARTICLE_VIDEO_S3_ENDPOINT=https://files.example.com \
  ARTICLE_VIDEO_S3_KMS_KEY_ID=alias/tasuke-videos \
  ARTICLE_VIDEO_S3_PREFIX=tasuke/videos \
  ARTICLE_VIDEO_S3_REGION=sa-east-1 \
  ARTICLE_VIDEO_STORE=s3)" \
  --set api.articleVideos.store=s3 --set api.articleVideos.s3.bucket=example-tasuke-videos --set api.articleVideos.s3.region=sa-east-1 \
  --set api.articleVideos.s3.prefix=tasuke/videos --set api.articleVideos.s3.kmsKeyId=alias/tasuke-videos \
  --set api.articleVideos.s3.endpoint=https://files.example.com

expect_env "a service that writes the subtitles of the videos" "$(printf '%s\n' \
  ARTICLE_CAPTIONS_GENERATOR=transcribe \
  ARTICLE_VIDEO_S3_BUCKET=example-tasuke-videos \
  ARTICLE_VIDEO_S3_PREFIX=videos \
  ARTICLE_VIDEO_S3_REGION=sa-east-1 \
  ARTICLE_VIDEO_STORE=s3)" \
  --set api.articleVideos.store=s3 --set api.articleVideos.s3.bucket=example-tasuke-videos --set api.articleVideos.s3.region=sa-east-1 \
  --set api.articleVideos.captionsGenerator=transcribe

refused "an unknown service for the subtitles" "api.articleVideos.captionsGenerator must be empty or transcribe" \
  --set api.articleVideos.store=s3 --set api.articleVideos.s3.bucket=example-tasuke-videos --set api.articleVideos.s3.region=sa-east-1 \
  --set api.articleVideos.captionsGenerator=whisper
refused "subtitles of videos that are nowhere" "api.articleVideos.captionsGenerator needs the videos in S3 of AWS" \
  --set api.articleVideos.captionsGenerator=transcribe
refused "subtitles of videos outside AWS" "api.articleVideos.captionsGenerator needs the videos in S3 of AWS" \
  --set api.articleVideos.store=s3 --set api.articleVideos.s3.bucket=example-tasuke-videos --set api.articleVideos.s3.region=sa-east-1 \
  --set api.articleVideos.s3.endpoint=https://files.example.com --set api.articleVideos.captionsGenerator=transcribe
refused "videos without a bucket" "api.articleVideos.s3.bucket is required" \
  --set api.articleVideos.store=s3 --set api.articleVideos.s3.region=sa-east-1
refused "videos without a region" "api.articleVideos.s3.region is required" \
  --set api.articleVideos.store=s3 --set api.articleVideos.s3.bucket=example-tasuke-videos
refused "videos in MongoDB" "api.articleVideos.store must be empty or s3" \
  --set api.articleVideos.store=gridfs
refused "a setting of the videos in api.env" "api.env must not set ARTICLE_VIDEO_S3_BUCKET" \
  --set api.env.ARTICLE_VIDEO_S3_BUCKET=example-tasuke-videos

[ "$failures" -eq 0 ] || { echo "$failures case(s) failed"; exit 1; }
echo "all cases passed"
