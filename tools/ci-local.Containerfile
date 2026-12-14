# The GitHub runner, as near as a container gets, for tools/ci-local.sh on a machine that isn't Linux on x86_64
# (a Mac): Ubuntu 24.04 on x86_64, the Node and pnpm CI pins, gh, uv for zizmor, and Firefox's and Playwright's system
# libraries (CI's `playwright install --with-deps firefox`). Built and run by tools/ci-local-container.sh, which
# passes the versions from the repo's own pins (.github/actions/setup/action.yml and package.json).
FROM --platform=linux/amd64 docker.io/library/ubuntu:24.04

ARG NODE_VERSION
ARG PNPM_VERSION
ARG PLAYWRIGHT_VERSION

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git xz-utils zstd unzip zip bzip2 file procps \
    && rm -rf /var/lib/apt/lists/*

# Node from nodejs.org, checked against its SHASUMS256.txt as tools/ci-local.sh checks Firefox against Mozilla's.
RUN test -n "$NODE_VERSION" && test -n "$PNPM_VERSION" && test -n "$PLAYWRIGHT_VERSION" \
    && f="node-v${NODE_VERSION}-linux-x64.tar.xz" \
    && curl -sSfLo "/tmp/$f" "https://nodejs.org/dist/v${NODE_VERSION}/$f" \
    && curl -sSfLo /tmp/SHASUMS256.txt "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" \
    && (cd /tmp && grep " $f\$" SHASUMS256.txt | sha256sum -c --quiet -) \
    && tar -xJf "/tmp/$f" -C /usr/local --strip-components=1 && rm "/tmp/$f" /tmp/SHASUMS256.txt \
    && npm install -g "pnpm@${PNPM_VERSION}" && node -v && pnpm -v

# Firefox's and Playwright's libraries, as `playwright install --with-deps firefox` installs them on the runner.
RUN npx -y "playwright@${PLAYWRIGHT_VERSION}" install-deps firefox && rm -rf /var/lib/apt/lists/* /root/.npm

# gh, which the runners have: the site and licences jobs read the published releases and main's lockfile with it,
# using the token tools/ci-local-container.sh passes in. From GitHub's own apt repository, as on the runners.
RUN curl -sSfLo /usr/share/keyrings/githubcli-archive-keyring.gpg https://cli.github.com/packages/githubcli-archive-keyring.gpg \
    && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update && apt-get install -y --no-install-recommends gh && rm -rf /var/lib/apt/lists/* && gh --version

# uv, for `uvx zizmor` (tools/ci-local.sh's zizmor job).
COPY --from=ghcr.io/astral-sh/uv:0.9.30 /uv /uvx /usr/local/bin/

# The clone is mounted from the host, owned by another user id: let git use it.
RUN git config --system --add safe.directory '*'
WORKDIR /repo
