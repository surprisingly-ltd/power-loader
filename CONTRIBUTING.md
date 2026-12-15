# Contributing to Power Loader

Thanks for helping. Power Loader runs in caseworkers' browsers next to personal data, so changes are
reviewed for safety first and features second.

## Set up

Use **Node.js 24.19.0** and **pnpm 11.3.0** (the versions CI and the AMO rebuild use):

```sh
pnpm install --frozen-lockfile   # also installs vendor/aquarium's own dependencies (postinstall)
pnpm vendor            # third-party runtime files, and the aquarium bundle, into extension/vendor/ (not in git)
pnpm demo              # demo pages and library at http://localhost:8787/demo/
```

Load `extension/manifest.json` from `about:debugging#/runtime/this-firefox` (Firefox 140 or newer).

## Before you open a pull request

```sh
pnpm test              # offline unit and jsdom tests
pnpm test:prototype    # the clickable prototype's journeys
pnpm lint:ext          # web-ext lint; new warnings in our own code fail CI
pnpm build:ext         # dist/power-loader-<version>.zip
pnpm build:site && node tools/check-site.mjs   # the site, with every link checked
POWERLOADER_FIREFOX=/path/to/firefox pnpm test:firefox   # real Firefox suites (CI runs ESR and release)
```

CI runs all of these on every pull request, plus CodeQL, dependency, secret and workflow scanning.

To run what CI runs, the way it runs it, before you push, commit and then run `tools/ci-local.sh`. It
runs each job in a fresh clone of the commit, with the same tool versions, Firefox ESR and release, and
CodeQL, gitleaks, osv-scanner and zizmor. It runs only the jobs your changes can affect compared with
`main`, and `--full` runs them all. To run it automatically before every push to this repo, run
`git config core.hooksPath .githooks` once.

It downloads the runners' Linux x86_64 builds of its tools, so on a Mac run `tools/ci-local-mac.sh` instead, with
the same arguments. It puts the macOS builds of the same versions of gitleaks, osv-scanner, actionlint, CodeQL and
Firefox (ESR and release) in `tools/ci-local.sh`'s cache, each checked against its publisher's checksums, and then
runs `tools/ci-local.sh` itself: the same jobs, recorded the same way, so the pre-push hook works as on Linux. The
jobs run on macOS rather than on the runners' Ubuntu; GitHub's CI runs them there.

To set a Mac up once, run `tools/ci-local-mac-setup.sh`. It asks before it installs anything: bash 4 or newer, zstd,
gh and uv (with Homebrew when you have it; without, it offers to install Homebrew or shows how to install each
another way), CI's exact Node and pnpm (with nvm), a GitHub login for gh and the pre-push hook, and then it fetches
the Mac builds of the pinned tools.

## Rules that keep it safe

- **No remote code.** Everything the extension runs ships in the package. Third-party code goes through
  `tools/vendor.mjs`, unmodified, with its licence and a line in `vendor/SOURCES.tsv`.
- **Data stays local unless the caseworker approves.** Every AI request goes through
  `previewBeforeSend()` in `extension/lib/ai/boundary.js`; nothing reaches the gateway without the
  redaction preview and an explicit Send. AI features use the organisation's own gateway and key, never a
  provider key.
- **No release younger than a week.** pnpm refuses any package version published in the last 7 days
  (`minimumReleaseAge` in `pnpm-workspace.yaml`). If a security fix can't wait, add that exact version to
  `minimumReleaseAgeExclude` with its reason and the date it's a week old; remove it after that date.
  `vendor/aquarium` (the agent harness, a subtree installed by our `postinstall` from its own lockfile) has the
  same rule in its own `vendor/aquarium/pnpm-workspace.yaml`: an exclusion for one of its dependencies goes there,
  as a change to aquarium (`vendor/aquarium/CLAUDE.md`; it is sent back upstream like any other).
- **Library content is untrusted.** Profiles are data, validated on load; they never run code.
- **The DSL fixtures are the specification.** `fixtures/dsl-cases.json` and the frozen outputs in
  `fixtures/expected/` (with `fixtures/reference-hashes.json`) are not regenerated to make a failing
  change pass. A deliberate change to them goes in its own commit with a reviewed diff and an explanation.
- **No real people or organisations in demo content.** Demo pages and libraries are fictional and say so.

## Pull requests

Keep each pull request to one change, with a description of what changed and why, and how you checked it.
Changes to `main` go through pull requests, and the required checks must pass. By contributing you agree
that your contribution is licensed under the Apache License 2.0 (see `LICENSE`).

Releases are made by the maintainers: see [docs/releasing.md](docs/releasing.md). Claude Code sessions in this
repository can follow the same steps with the `release` skill (`.claude/skills/release/SKILL.md`).

Security issues: please follow [SECURITY.md](SECURITY.md) instead of opening an issue.
