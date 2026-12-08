#!/usr/bin/env bash
# Try the working copy by hand: serves the demo site and library on http://localhost:8787/demo/ and opens
# Firefox with the extension loaded and the demo library already connected. Ctrl+C (or closing Firefox) stops both.
#
# Firefox runs dist/try-local/, a copy of extension/ kept up to date as you edit (Firefox won't load an add-on's
# files through links), so it still reloads on every change. Its manifest differs: it grants http://localhost and
# its background is try-local.js, which runs background.js and then connects the demo library when no library is
# set, as if the caseworker had pressed Connect, and sets up the remote AI from this machine's environment when none
# is set (tools/try-local-ai.mjs: Anthropic, else OpenRouter, else OpenAI, by whose key is set), as if the caseworker
# had entered it in Settings, acknowledged it and ticked "Remember". Only for trying it here: never packaged. Each run
# starts from a new, empty Firefox profile, so the library and the AI are set up from scratch (--keep keeps the last
# run's profile, with what was changed in it). WebGPU is turned on, as Firefox on Linux ships with it off and the
# privacy model needs it (as in tests/tools/firefox-suite.mjs). The privacy model and the profile assistant come
# from a caching mirror of Hugging Face on the demo server (tools/model-mirror.mjs): downloaded once into
# ~/.cache/power-loader/models (POWERLOADER_MODEL_CACHE), then from disk in every run and profile. The privacy model
# loads as the sidebar first opens, as it does once it has been loaded before, so there is nothing to click.
#
#   tools/try-local.sh            # a new, empty profile
#   tools/try-local.sh --keep     # keep the last run's profile
#   POWERLOADER_FIREFOX=/path/to/firefox tools/try-local.sh   # another Firefox (140 or newer)
set -euo pipefail
cd "$(dirname "$0")/.."

# One at a time: a second copy would rebuild dist/try-local under the first one's Firefox.
if curl -sf -o /dev/null http://localhost:8787/demo/; then
  echo "Something is already serving http://localhost:8787 (tools/try-local.sh or pnpm demo running?). Stop it first." >&2
  exit 1
fi

profile="${POWERLOADER_PROFILE:-$HOME/.cache/power-loader/firefox-profile}"
if [[ "${1:-}" != "--keep" ]]; then rm -rf "$profile"; fi
mkdir -p "$profile"

[[ -d node_modules ]] || pnpm install --frozen-lockfile
# Third-party runtime files and the aquarium bundle: written again only when missing or out of date.
node tools/check-vendor.mjs >/dev/null 2>&1 || pnpm vendor

dev=dist/try-local
server=; watcher=
# The AI key is written into the copy only for the extension to read at startup: deleted when this stops.
trap 'kill $server $watcher 2>/dev/null || true; rm -f "$dev/try-local.ai.json"' EXIT INT TERM
rm -rf "$dev"; cp -a extension "$dev"
node --env-file-if-exists=.env.eval tools/try-local-ai.mjs "$dev/try-local.ai.json"
cat > "$dev/try-local.js" <<'JS'
import './background.js';
import { AI_ACK, aiAcknowledged, saveCredential, saveSettings, validateAI } from './lib/ai/settings.js';
import { syncLibrary } from './lib/library-sync.js';
const { settings = {} } = await browser.storage.local.get('settings');
const ai = await fetch(browser.runtime.getURL('try-local.ai.json')).then((r) => (r.ok ? r.json() : null), () => null);
// Each part on its own, so a failure in one never stops the other.
if (ai && !(aiAcknowledged(settings) && settings.ai?.baseUrl)) {
  try {
    const next = validateAI({ ...settings.ai, baseUrl: ai.baseUrl, model: ai.model, api: ai.api, auth: 'bearer' });
    await saveCredential(next.baseUrl, ai.key, true);
    await saveSettings({ ai: next, aiConsent: AI_ACK, aiConsentAt: new Date().toISOString() });
    console.log('try-local: remote AI set up', next.baseUrl, next.model);
  } catch (e) { console.error('try-local: remote AI not set up:', e.message); }
}
// The privacy model and the profile assistant come from the demo server's caching mirror of Hugging Face, so
// they download from the internet once on this machine, not once per profile (tools/model-mirror.mjs).
if (!settings.privacy?.modelUrl && !settings.privacy?.modelFilesUrl) {
  await saveSettings({ privacy: { ...settings.privacy, modelUrl: 'http://localhost:8787/hf/' } });
  console.log('try-local: models from the local mirror http://localhost:8787/hf/');
  // As if it had been loaded before: the sidebar loads the privacy model as it opens, without a click.
  await browser.storage.local.set({ modelWanted: true });
}
if (!settings.library?.baseUrl) {
  await saveSettings({ library: { baseUrl: 'http://localhost:8787/demo/library/', branch: 'main' } });
  const out = await syncLibrary();
  console.log('try-local: demo library', out.ok ? 'connected' : `not connected: ${out.error}`);
}
JS
# Writes the manifest, then (with --watch) copies each change under extension/ into the copy.
mirror='
  const fs = require("node:fs"), path = require("node:path");
  const [dev, watch] = process.argv.slice(1);
  const manifest = () => {
    const m = JSON.parse(fs.readFileSync("extension/manifest.json", "utf8"));
    m.background.scripts = ["try-local.js"];
    const ai = fs.existsSync(path.join(dev, "try-local.ai.json")) ? JSON.parse(fs.readFileSync(path.join(dev, "try-local.ai.json"), "utf8")) : null;
    m.host_permissions = [...(m.host_permissions || []), "http://localhost/*", "http://127.0.0.1/*", ...(ai ? [ai.origin] : [])];
    fs.writeFileSync(path.join(dev, "manifest.json"), JSON.stringify(m, null, 2));
  };
  manifest();
  if (watch) fs.watch("extension", { recursive: true }, (_, file) => {
    if (!file) return;
    try {
      if (file === "manifest.json") return manifest();
      const from = path.join("extension", file), to = path.join(dev, file);
      if (!fs.existsSync(from)) fs.rmSync(to, { recursive: true, force: true });
      else if (fs.statSync(from).isFile()) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
    } catch (e) { console.error(`try-local: could not copy ${file}: ${e.message}`); }
  });
'
node -e "$mirror" "$dev"
node -e "$mirror" "$dev" --watch &
watcher=$!

POWERLOADER_MODEL_CACHE="${POWERLOADER_MODEL_CACHE:-$HOME/.cache/power-loader/models}" node tools/serve-demo.mjs &
server=$!
for _ in $(seq 50); do curl -sf -o /dev/null http://localhost:8787/demo/ && break; sleep 0.1; done

cat <<'EOF'

The demo library (http://localhost:8787/demo/library/) is connected at start; Settings → Forms library
changes it. So is the remote AI, set up at start from this machine's environment if a key is set:
Settings → Remote AI changes or turns it off. The privacy model and the profile assistant come from a local
mirror of Hugging Face (http://localhost:8787/hf/) that keeps them in ~/.cache/power-loader/models. Changes last until the next run (--keep keeps them). Procedures are under Build, on the tab named after the library's source ("Northshire Handbook").

EOF

pnpm exec web-ext run --source-dir "$dev" \
  ${POWERLOADER_FIREFOX:+--firefox "$POWERLOADER_FIREFOX"} \
  --firefox-profile "$profile" --profile-create-if-missing --keep-profile-changes \
  --pref dom.webgpu.enabled=true \
  --start-url http://localhost:8787/demo/
