#!/bin/bash
# Sets a Mac up to run tools/ci-local-mac.sh (tools/ci-local.sh, natively): the commands its jobs need, CI's Node and
# pnpm, a GitHub login for gh, then the Mac builds of the pinned tools. Asks before installing anything.
#
#   tools/ci-local-mac-setup.sh
#
# Homebrew is preferred, never required: without it, this offers to install Homebrew, to show how to install each
# command another way, or to stop. It runs in macOS's own bash 3.2, since a newer bash is one of the things it installs.
set -eu
repo=$(git rev-parse --show-toplevel)
cd "$repo"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die() { echo "ci-local-mac-setup: $*" >&2; exit 1; }
[ "$(uname -s)" = Darwin ] || die "this is for a Mac; elsewhere see CONTRIBUTING.md"
# Questions are read from the terminal; with none, nothing is installed and what is missing is listed.
ask() { # question -> 0 for yes
  [ -t 0 ] || return 1
  local a; printf '%s [y/N] ' "$1"; read -r a; case $a in y|Y|yes|Yes) return 0 ;; *) return 1 ;; esac
}

# --- the commands the jobs use ----------------------------------------------------------------------------
# Each: name, how to tell it is there, its Homebrew formula, and how to install it without Homebrew.
has_bash() { command -v bash >/dev/null && [ "$(bash -c 'echo ${BASH_VERSINFO[0]}')" -ge 4 ]; }
has_zstd() { command -v zstd >/dev/null; }
has_gh() { command -v gh >/dev/null; }
has_uv() { command -v uvx >/dev/null; }
TOOLS="bash zstd gh uv"
why() { case $1 in
  bash) echo "bash 4 or newer: tools/ci-local.sh and the pre-push hook (macOS's own is 3.2)" ;;
  zstd) echo "zstd: unpacks the CodeQL bundle" ;;
  gh) echo "gh: the site and licences jobs read GitHub with it" ;;
  uv) echo "uv: the zizmor job runs zizmor with uvx" ;;
esac; }
formula() { echo "$1"; }
manual() { case $1 in
  bash) echo "bash: MacPorts (sudo port install bash), or build it from https://ftp.gnu.org/gnu/bash/; put it on your PATH before /bin" ;;
  zstd) echo "zstd: MacPorts (sudo port install zstd), or build it from https://github.com/facebook/zstd/releases" ;;
  gh) echo "gh: the macOS installer (.pkg) from https://github.com/cli/cli/releases" ;;
  uv) echo "uv: its installer, curl -LsSf https://astral.sh/uv/install.sh | sh (https://docs.astral.sh/uv/)" ;;
esac; }

missing=""
for t in $TOOLS; do "has_$t" || missing="$missing $t"; done
if [ -n "$missing" ]; then
  say "Missing:"
  for t in $missing; do note "$(why "$t")"; done
  if ! command -v brew >/dev/null; then
    [ -t 0 ] || { echo; for t in $missing; do note "$(manual "$t")"; done; die "install the commands above, or Homebrew (https://brew.sh), and run this again"; }
    say "Homebrew isn't installed. Do you want to:"
    note "1) install Homebrew (https://brew.sh), then install these with it"
    note "2) see how to install each without Homebrew, and stop here"
    note "3) stop"
    printf 'Choose 1, 2 or 3: '; read -r choice
    case $choice in
      1) /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
         # The installer says how to put brew on the PATH; do it here for the rest of this run.
         for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)" && break; done
         command -v brew >/dev/null || die "Homebrew didn't install; see https://brew.sh" ;;
      2) for t in $missing; do note "$(manual "$t")"; done; exit 0 ;;
      *) exit 0 ;;
    esac
  fi
  formulas=""; for t in $missing; do formulas="$formulas $(formula "$t")"; done
  ask "Install$formulas with Homebrew?" || die "stopped: install$formulas and run this again"
  # shellcheck disable=SC2086
  brew install $formulas
  hash -r
  for t in $missing; do "has_$t" || die "$t still isn't on your PATH: open a new terminal (or fix PATH) and run this again"; done
fi
say "bash, zstd, gh and uv: ready"

# --- CI's Node and pnpm ------------------------------------------------------------------------------------
want_node=$(sed -n 's/^ *node-version: *//p' .github/actions/setup/action.yml | head -1)
want_pnpm=$(sed -n 's/^ *"packageManager": *"pnpm@\([^"]*\)".*/\1/p' package.json)
[ -n "$want_node" ] && [ -n "$want_pnpm" ] || die "couldn't read CI's Node and pnpm versions"
have_node=$(node -v 2>/dev/null | sed 's/^v//' || true)
nvm_sh=${NVM_DIR:-$HOME/.nvm}/nvm.sh
if [ "$have_node" != "$want_node" ]; then
  if [ -s "$nvm_sh" ]; then
    # nvm is a shell function: loaded here for this run. Your default Node is left as it is.
    set +eu; . "$nvm_sh"
    if ! nvm ls "$want_node" >/dev/null 2>&1; then
      ask "CI uses Node $want_node (this is ${have_node:-none}). Install it with nvm (your default stays as it is)?" || { set -eu; die "stopped: install Node $want_node and run this again"; }
      nvm install "$want_node" --no-progress >/dev/null || { set -eu; die "nvm couldn't install Node $want_node"; }
    fi
    nvm use "$want_node" >/dev/null; set -eu
  else
    note "CI uses exactly Node $want_node, and this is ${have_node:-none}. Install it with a version manager, such as"
    note "nvm (https://github.com/nvm-sh/nvm): nvm install $want_node"
    die "stopped: run this again with Node $want_node first on your PATH"
  fi
fi
if [ "$(pnpm -v 2>/dev/null || true)" != "$want_pnpm" ]; then
  ask "CI uses pnpm $want_pnpm. Install it for Node $want_node (npm install -g pnpm@$want_pnpm)?" || die "stopped: install pnpm $want_pnpm for Node $want_node and run this again"
  npm install -g "pnpm@$want_pnpm" >/dev/null
fi
say "Node $want_node and pnpm $want_pnpm: ready"
[ -s "$nvm_sh" ] && note "Before running the CI scripts in a new terminal: nvm use $want_node"

# --- a GitHub login for gh ------------------------------------------------------------------------------------
if ! gh auth status >/dev/null 2>&1; then
  if ask "gh isn't logged in to GitHub, which the site and licences jobs need. Log in now (gh auth login)?"; then gh auth login
  else note "Without it, log in later with: gh auth login"; fi
fi

# --- the pre-push hook -----------------------------------------------------------------------------------------
if [ "$(git config core.hooksPath || true)" != .githooks ]; then
  ask "Run tools/ci-local.sh before every push to this repo (git config core.hooksPath .githooks)?" && git config core.hooksPath .githooks
fi

# --- the Mac builds of the pinned tools ---------------------------------------------------------------------
# In a bash 4 or newer, found on the PATH now.
say "Fetching the Mac builds of the tools tools/ci-local.sh pins"
bash tools/ci-local-mac.sh --setup
say "Ready: run tools/ci-local-mac.sh (or tools/ci-local-mac.sh --full) before you push."
