#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

for arg in "$@"; do
  case "$arg" in
    --no-recurse) ;; # leaf repo; accepted for uniform invocation
    -h|--help)
      echo "Usage: ./validate.sh [--no-recurse]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

npm run build
npm run typecheck
npm --prefix packages/core run format:check
npm --prefix packages/core run lint
npm --prefix packages/core run coverage
