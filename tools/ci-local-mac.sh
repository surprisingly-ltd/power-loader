#!/usr/bin/env bash
# tools/ci-local.sh on a Mac, natively: the same jobs, run by tools/ci-local.sh itself, with the Mac builds of the
# tools it pins. The arguments are tools/ci-local.sh's:
#
#   tools/ci-local-mac.sh [options] [rev]     as tools/ci-local.sh; --setup fetches the tools only
#
# tools/ci-local.sh downloads the runners' Linux x86_64 builds of gitleaks, osv-scanner, actionlint, CodeQL and
# Firefox into its cache (~/.cache/power-loader-ci), but only when the cache has none that runs. This puts the macOS
# builds of the same versions there first, each checked against its publisher's checksums: the versions are read
# from tools/ci-local.sh, and Firefox's from Mozilla, as tools/ci-local.sh reads them. tools/ci-local.sh then runs
# every job here, records the ones that pass, and the pre-push hook finds them, as on Linux. When Mozilla releases a
# new Firefox, run this again before the hook does (tools/ci-local.sh would fetch the new one's Linux build).
#
# The jobs run on macOS, not on the runners' Ubuntu: GitHub's CI still runs them there. For a closer match (slower:
# x86_64 is emulated) run tools/ci-local-container.sh. Needs bash 4 or newer, zstd and CI's Node and pnpm:
#   brew install bash zstd     and Node from .github/actions/setup/action.yml (nvm install <version>)
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
cd "$repo"
cache=${XDG_CACHE_HOME:-$HOME/.cache}/power-loader-ci

say() { printf '\033[1m%s\033[0m\n' "$*" >&2; }
die() { echo "ci-local-mac: $*" >&2; exit 2; }

[ "$(uname -s)" = Darwin ] || die "this is for a Mac; elsewhere run tools/ci-local.sh"
case $(uname -m) in arm64) arch=arm64 ;; x86_64) arch=amd64 ;; *) die "unknown Mac: $(uname -m)" ;; esac
command -v zstd >/dev/null || die "zstd is needed to unpack CodeQL (brew install zstd)"
hostbash=$(bash -c 'echo ${BASH_VERSINFO[0]}')
[ "$hostbash" -ge 4 ] || die "tools/ci-local.sh needs bash 4 or newer, and the bash on your PATH is $hostbash.x (brew install bash)"

# The versions tools/ci-local.sh pins.
pin() { sed -n "s/^$1=\([^ ]*\).*/\1/p" tools/ci-local.sh | head -1; }
GITLEAKS_VERSION=$(pin GITLEAKS_VERSION) OSV_VERSION=$(pin OSV_VERSION) CODEQL_VERSION=$(pin CODEQL_VERSION) ACTIONLINT_VERSION=$(pin ACTIONLINT_VERSION)
for v in GITLEAKS_VERSION OSV_VERSION CODEQL_VERSION ACTIONLINT_VERSION; do [ -n "${!v}" ] || die "couldn't read $v from tools/ci-local.sh"; done

fetch() { curl -sSfL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"; }
# sha256 of a file against the line for name in a checksums file: "<sha>  <name>" or "<sha> *<name>".
check() { # file checksums name
  local want; want=$(awk -v n="$3" '{f=$0; sub(/^[0-9a-fA-F]+ [ *]?/, "", f)} f == n {print $1}' "$2" | head -1)
  [ -n "$want" ] || { echo "no checksum for $3" >&2; return 1; }
  echo "$want  $1" | shasum -a 256 -c --quiet - || { echo "$3: checksum doesn't match" >&2; return 1; }
}
# Is a cache entry the Mac build? One from an earlier native run of tools/ci-local.sh may be a Linux one. CodeQL's
# and Firefox's entry points are scripts, so they are known by what is beside them.
macbin() { [ -x "$1" ] && file -b "$1" | grep -q 'Mach-O'; }
is_gitleaks() { macbin "$1/gitleaks"; }
is_actionlint() { macbin "$1/actionlint"; }
is_osv() { macbin "$1/osv-scanner"; }
is_codeql() { [ -x "$1/codeql/codeql" ] && [ -d "$1/codeql/tools/osx64" ]; }
is_firefox() { [ -x "$1/firefox/firefox" ] && [ -d "$1/Firefox.app" ]; }
# Make dir anew, run fn in a temporary directory beside it, and keep the result only if it worked.
fresh() { # dir fn
  local dir=$1 tmp; mkdir -p "$(dirname "$dir")"; tmp=$(mktemp -d "$dir.XXXXXX")
  if (cd "$tmp" && "$2"); then rm -rf "$dir" && mv "$tmp" "$dir"; else rm -rf "$tmp"; return 1; fi
}

get_gitleaks() {
  local f=gitleaks_${GITLEAKS_VERSION}_darwin_${arch}.tar.gz base=https://github.com/gitleaks/gitleaks/releases/download/v$GITLEAKS_VERSION
  fetch "$base/$f" "$f" && fetch "$base/gitleaks_${GITLEAKS_VERSION}_checksums.txt" sums && check "$f" sums "$f" &&
    tar -xzf "$f" gitleaks && rm "$f" sums && ./gitleaks version >/dev/null
}
get_actionlint() {
  local f=actionlint_${ACTIONLINT_VERSION}_darwin_${arch}.tar.gz base=https://github.com/rhysd/actionlint/releases/download/v$ACTIONLINT_VERSION
  fetch "$base/$f" "$f" && fetch "$base/actionlint_${ACTIONLINT_VERSION}_checksums.txt" sums && check "$f" sums "$f" &&
    tar -xzf "$f" actionlint && rm "$f" sums && ./actionlint -version >/dev/null
}
get_osv() {
  local f=osv-scanner_darwin_${arch} base=https://github.com/google/osv-scanner/releases/download/v$OSV_VERSION
  fetch "$base/$f" "$f" && fetch "$base/osv-scanner_SHA256SUMS" sums && check "$f" sums "$f" &&
    mv "$f" osv-scanner && chmod +x osv-scanner && rm sums && ./osv-scanner --version >/dev/null
}
get_codeql() {
  local f=codeql-bundle-osx64.tar.zst base=https://github.com/github/codeql-action/releases/download/codeql-bundle-v$CODEQL_VERSION
  say "Downloading the CodeQL $CODEQL_VERSION bundle for macOS (~600 MB, once)"
  fetch "$base/$f" "$f" && fetch "$base/$f.checksum.txt" sums &&
    echo "$(awk '{print $1}' sums)  $f" | shasum -a 256 -c --quiet - &&
    zstd -dc "$f" | tar -xf - && rm "$f" sums && ./codeql/codeql version >/dev/null
}
# Firefox as tools/ci-local.sh has it, $dir/firefox/firefox: here a script that starts the Mac app beside it.
firefox_version() { # esr|latest
  local key; [ "$1" = esr ] && key=FIREFOX_ESR || key=LATEST_FIREFOX_VERSION
  local json; json=$(curl -sSf --retry 3 https://product-details.mozilla.org/1.0/firefox_versions.json) || return 1
  node -p 'JSON.parse(process.argv[1])[process.argv[2]]' "$json" "$key"
}
get_firefox() {
  local v=$ff_version f="Firefox $ff_version.dmg" base="https://ftp.mozilla.org/pub/firefox/releases/$ff_version"
  say "Downloading Firefox $v for macOS"
  fetch "$base/mac/en-US/Firefox%20$v.dmg" "$f" && fetch "$base/SHA256SUMS" sums && check "$f" sums "mac/en-US/$f" || return 1
  local mnt; mnt=$(mktemp -d "$PWD/mnt.XXXXXX")
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mnt" "$f" || return 1
  ditto "$mnt/Firefox.app" Firefox.app; local rc=$?
  hdiutil detach -quiet "$mnt"; rmdir "$mnt"; rm "$f" sums
  [ $rc = 0 ] || return 1
  # Not quarantined: it was checked against Mozilla's checksums, and is started by the tests, not by hand.
  xattr -dr com.apple.quarantine Firefox.app 2>/dev/null || true
  # The app's own path, with no "..": from one that has, Firefox can't find its libraries ("Couldn't load XPCOM").
  mkdir firefox && printf '#!/bin/sh\nd=$(cd "$(dirname "$0")/.." && pwd -P)\nexec "$d/Firefox.app/Contents/MacOS/firefox" "$@"\n' > firefox/firefox && chmod +x firefox/firefox
  ./firefox/firefox --version
}

ensure() { # name dir is-fn get-fn
  if "$3" "$2"; then return 0; fi
  [ -e "$2" ] && say "$1: replacing the cached build, which isn't a Mac one"
  say "Fetching $1 for macOS"
  fresh "$2" "$4" || die "couldn't fetch $1 for macOS"
}
ensure gitleaks "$cache/gitleaks-$GITLEAKS_VERSION" is_gitleaks get_gitleaks
ensure actionlint "$cache/actionlint-$ACTIONLINT_VERSION" is_actionlint get_actionlint
ensure osv-scanner "$cache/osv-scanner-$OSV_VERSION" is_osv get_osv
ensure CodeQL "$cache/codeql-$CODEQL_VERSION" is_codeql get_codeql
for which in esr latest; do
  ff_version=$(firefox_version $which) || die "couldn't read Firefox's versions from Mozilla"
  ensure "Firefox $ff_version" "$cache/firefox-$ff_version" is_firefox get_firefox
done

if [ "${1:-}" = --setup ]; then
  say "ci-local-mac: ready. Run tools/ci-local-mac.sh [options] [rev] before you push."
  exit 0
fi
exec tools/ci-local.sh "$@"
