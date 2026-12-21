#!/usr/bin/env bash
set -euo pipefail

export AWS_PAGER=""
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --no-recurse) ;; # leaf repo; accepted for uniform invocation
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      echo "Usage: ./deploy.sh [--no-recurse] [--dry-run]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

for env_file in .env.defaults .env; do
  if [[ -f "$env_file" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "$env_file"
    set +a
  fi
done

BUCKET="${BUCKET:-s3://md2.cognotik.com}"
DISTRIBUTION="${DISTRIBUTION:-E3UVO0RWXFPSKR}"

die() {
  echo "$1"
  exit 1
}

build() {
  pushd packages/core || die "Failed to enter packages/core"
  npm run fix || die "Failed to build packages/core"
  npm run check || die "Failed to build packages/core"
  popd
  pushd apps/pwa || die "Failed to enter apps/pwa"
  npm run build || die "Failed to build apps/pwa"
  popd
  pushd apps/lib || die "Failed to enter apps/lib"
  npm run build || die "Failed to build apps/lib"
  popd
}

install() {
  pushd packages/core || die "Failed to enter packages/core"
  npm install || die "Failed to install packages/core"
  popd
  pushd apps/pwa || die "Failed to enter apps/pwa"
  npm install || die "Failed to install apps/pwa"
  popd
  pushd apps/lib || die "Failed to enter apps/lib"
  npm install || die "Failed to install apps/lib"
  popd
}

infra() {
  pushd terraform || die "Failed to enter terraform"
  terraform init -input=false || die "terraform init failed"
  terraform apply -input=false -auto-approve || die "terraform apply failed"
  popd
}

deploy() {
  # The reader app, at the root of the bucket (protect /lib/* managed below).
  aws s3 sync --delete \
    --exclude "lib/*" \
    ./apps/pwa/dist/ "$BUCKET/" || die "Failed to upload apps/pwa"

  # The library and its example page, under /lib/. File names are not hashed,
  # so keep the cache short, and drop chunks left over from earlier builds.
  aws s3 sync --delete \
    --cache-control "public, max-age=300, must-revalidate" \
    ./apps/lib/dist/ "$BUCKET/lib/" || die "Failed to upload apps/lib"

  aws cloudfront create-invalidation \
    --no-cli-pager \
    --distribution-id "$DISTRIBUTION" \
    --paths "/*" || die "Failed to invalidate CloudFront"
}

install
./fixup.sh --no-recurse
build
#infra
if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[dry-run] Would upload apps/pwa/dist/ and apps/lib/dist/ to $BUCKET and invalidate CloudFront $DISTRIBUTION"
  exit 0
fi
deploy