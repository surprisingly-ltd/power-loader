#!/usr/bin/env bash
# tools/ci-local.sh in a container like the GitHub runners (Ubuntu 24.04 on x86_64), for a machine that can't run it
# itself: a Mac, whose Firefox, CodeQL, gitleaks, osv-scanner and actionlint downloads would be Linux ones. The
# arguments are tools/ci-local.sh's:
#
#   tools/ci-local-container.sh [options] [rev]      as tools/ci-local.sh; --setup checks this machine and builds only
#
# Needs Podman (or Docker, with CONTAINER=docker). On a Mac with Apple silicon, the Podman machine emulates x86_64
# (with QEMU unless Rosetta is on in the machine), which is slow: timing tests and the Firefox suites can time out,
# and some tools crash. tools/ci-local-mac.sh runs the jobs natively instead. Give the machine 8 GiB of memory or more
# for CodeQL and Firefox (16 GiB is comfortable):
#   podman machine stop && podman machine set --memory 16384 && podman machine start
#
# The jobs that pass are recorded in this clone's .git, as tools/ci-local.sh records them anywhere, so the pre-push
# hook's own run then finds nothing left to run for that commit and lets the push through. The hook still needs
# bash 4 or newer on the host (on a Mac: brew install bash). The downloaded tools are kept in the volume
# power-loader-ci-cache; the image is localhost/power-loader-ci, tagged by a hash of the Containerfile and the pinned
# versions, so it is rebuilt when either changes.
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
cd "$repo"
engine=${CONTAINER:-podman}
image=localhost/power-loader-ci

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { echo "ci-local-container: $*" >&2; exit 2; }

command -v "$engine" >/dev/null || die "$engine isn't installed (on a Mac: brew install podman, then podman machine init --memory 16384 && podman machine start)"
"$engine" info >/dev/null 2>&1 || die "$engine isn't running (podman machine start)"

# The host's bash runs the pre-push hook, which runs tools/ci-local.sh: it needs bash 4 or newer.
hostbash=$(bash -c 'echo ${BASH_VERSINFO[0]}')
[ "$hostbash" -ge 4 ] || echo "ci-local-container: the bash on your PATH is $hostbash.x, and the pre-push hook needs 4 or newer (on a Mac: brew install bash)" >&2

if [ "$engine" = podman ] && [ "$(uname -s)" = Darwin ]; then
  mem=$(podman machine inspect --format '{{.Resources.Memory}}' 2>/dev/null | head -1 || true)
  if [ -n "$mem" ] && [ "$mem" -lt 8192 ]; then
    echo "ci-local-container: the Podman machine has $mem MiB; CodeQL and Firefox need 8 GiB or more:" >&2
    echo "  podman machine stop && podman machine set --memory 16384 && podman machine start" >&2
  fi
fi

# The versions CI pins, read from the repo as tools/ci-local.sh reads them.
node_version=$(sed -n 's/^ *node-version: *//p' .github/actions/setup/action.yml | head -1)
pnpm_version=$(sed -n 's/^ *"packageManager": *"pnpm@\([^"]*\)".*/\1/p' package.json)
playwright_version=$(sed -n 's/^ *"@playwright\/test": *"\([^"]*\)".*/\1/p' package.json)
[ -n "$node_version" ] && [ -n "$pnpm_version" ] && [ -n "$playwright_version" ] || die "couldn't read the pinned Node, pnpm or Playwright version"

tag=$( { cat tools/ci-local.Containerfile; echo "$node_version $pnpm_version $playwright_version"; } | shasum -a 256 | cut -c1-16)
if ! "$engine" image exists "$image:$tag" 2>/dev/null && ! "$engine" image inspect "$image:$tag" >/dev/null 2>&1; then
  say "Building $image:$tag (Node $node_version, pnpm $pnpm_version, Playwright $playwright_version)"
  "$engine" build --platform linux/amd64 -t "$image:$tag" \
    --build-arg NODE_VERSION="$node_version" --build-arg PNPM_VERSION="$pnpm_version" \
    --build-arg PLAYWRIGHT_VERSION="$playwright_version" \
    -f tools/ci-local.Containerfile tools
fi

if [ "${1:-}" = --setup ]; then
  say "ci-local-container: ready. Run tools/ci-local-container.sh [options] [rev] before you push."
  exit 0
fi

# zizmor's online audits and the site's published releases use a GitHub token, as on the runner.
token=${GH_TOKEN:-$(gh auth token 2>/dev/null || true)}

exec "$engine" run --rm --platform linux/amd64 \
  -v "$repo:/repo" -w /repo \
  -v power-loader-ci-cache:/root/.cache \
  -e GH_TOKEN="$token" \
  "$image:$tag" tools/ci-local.sh "$@"
