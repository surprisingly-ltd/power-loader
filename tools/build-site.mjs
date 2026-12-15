// Builds the public site from site/ into dist/site/: the homepage (with its loader scene, bundled from
// site/hero/), its three parts (Set up; Try it, with Bigger cases; Customise, with Create a flow), privacy, how
// it works and reviewer notes. demo/ is copied to dist/site/demo/ with its forms library pointing at the hosted
// pages instead of localhost:8787, and the demo flows are exported from that library to dist/site/flows/ with
// the extension's own code.
// The output is static, for GitHub Pages (CNAME, .nojekyll). Signed releases fetched into dist/releases/ by
// tools/fetch-releases.mjs become /download/ and /updates.json; with none, updates.json lists no versions.
// The films fetched into dist/films/ (the same tool) become /films/ and a player on the pages that show them;
// with none, those pages show the transcript if there is one, and else nothing of the film.
// The version, ID and library checksums come from the build itself, so run `pnpm vendor` first.
// SITE_URL overrides the address the demo library and links are built for (no trailing slash).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { DEFAULT_MODEL } from '../extension/lib/model-fetch.js';
import { writeManifests } from './build-demo-library.mjs';
import { buildDemoFlows } from './build-demo-flows.mjs';
import { ensureSystems } from './build-demo-systems.mjs';
import { demoFlowsAt, libraryAt, publishedLibraryTag } from './published-library.mjs';
import { LOWEST_FORMAT } from '../extension/lib/schemas.js';
import { homeValues, howItWorksValues } from './how-it-works.mjs';

import { REPO, SITE as DEFAULT_SITE } from './site-config.mjs';

const SITE = (process.env.SITE_URL || DEFAULT_SITE).replace(/\/+$/, '');
const root = fileURLToPath(new URL('..', import.meta.url));
const src = path.join(root, 'site');
// SITE_OUT: another folder under the repo to build into, for a local copy (tools/serve-site.mjs).
const out = path.resolve(root, process.env.SITE_OUT || 'dist/site');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'extension/manifest.json'), 'utf8'));

const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// The vendored files' table on /reviewers, from a SOURCES.tsv (tools/vendor.mjs writes it; every XPI ships it).
const vendorTable = (tsv) => ['<table>', '<thead><tr><th scope="col">File</th><th scope="col">npm release</th><th scope="col">SHA-256</th></tr></thead>', '<tbody>',
  ...tsv.trim().split('\n').slice(1).map((l) => l.split('\t')).map(([file, sha, npm, url]) => `<tr><td><code>${escape(file)}</code></td><td><a href="${escape(url)}">${escape(npm)}</a></td><td class="sha">${sha}</td></tr>`),
  '</tbody>', '</table>'].join('\n');
// The Node and pnpm a build uses: CI's setup action and package.json's packageManager.
function toolchain(actionYml, packageJson) {
  const node = /^\s*node-version:\s*([\d.]+)\s*$/m.exec(actionYml)?.[1];
  const pnpm = /^pnpm@([\d.]+)$/.exec(JSON.parse(packageJson).packageManager || '')?.[1];
  if (!node || !pnpm) throw new Error('No Node version in .github/actions/setup/action.yml or pnpm version in package.json');
  return { NODE: node, PNPM: pnpm };
}
let table;
try {
  table = vendorTable(await fs.readFile(path.join(root, 'extension/vendor/SOURCES.tsv'), 'utf8'));
} catch {
  throw new Error('extension/vendor/SOURCES.tsv is missing: run `pnpm vendor` first');
}

// The tabs on every page: the site's parts. Bigger cases (/advanced) is part of Try it, and Create a flow
// (/create) part of Customise, so their parent tab shows as current. Privacy, How it works and reviewer notes
// are in the footer.
const TABS = [
  { file: 'index.html', href: '/', label: 'Home' },
  { file: 'setup.html', href: '/setup', label: 'Set up' },
  { file: 'try.html', href: '/try', label: 'Try it', also: ['advanced.html'] },
  { file: 'customise.html', href: '/customise', label: 'Customise', also: ['create.html'] },
  { file: 'play.html', href: '/play', label: '▶ Play' },
];
const header = (file) => [
  '<a class="skip" href="#main">Skip to content</a>',
  '<header class="top"><div class="bar">',
  '<a class="brand" href="/"><i class="mark" aria-hidden="true"></i><b>Power Loader</b></a>',
  '<nav aria-label="Sections"><ul class="tabs">',
  // The page itself is "page"; a page within a tab's part (Bigger cases, Create a flow) is "true".
  ...TABS.map((t) => `<li><a href="${t.href}"${t.file === file ? ' aria-current="page"' : t.also?.includes(file) ? ' aria-current="true"' : ''}>${t.label}</a></li>`),
  '</ul></nav></div></header>',
].join('\n');
const footer = [
  '<footer class="foot"><div class="bar">',
  '<p><b>Power Loader</b> is open source (Apache-2.0) and published by Surprisingly Limited, registered in England and Wales, company number 13766094.</p>',
  `<ul><li><a href="${REPO}">Source on GitHub</a></li><li><a href="/privacy">Privacy</a></li><li><a href="/how-it-works">How it works</a></li><li><a href="/reviewers">For reviewers</a></li><li><a href="/demo/">Demo pages</a></li><li><a href="mailto:privacy@surprisingly.ltd">privacy@surprisingly.ltd</a></li></ul>`,
  '</div></footer>',
].join('\n');
// The reading order of the guide pages, for the Next link at the foot of each: someone installing it, then
// trying it, then making it their organisation's own. The last page writes its own ending.
const READING = [
  { file: 'setup.html', href: '/setup', label: 'Set up Power Loader' },
  { file: 'try.html', href: '/try', label: 'Try it on the demo pages' },
  { file: 'advanced.html', href: '/advanced', label: 'Bigger cases' },
  { file: 'customise.html', href: '/customise', label: 'Customise it for your organisation' },
  { file: 'create.html', href: '/create', label: 'Create a flow' },
];
const nextPage = (file) => {
  const i = READING.findIndex((t) => t.file === file), next = READING[i + 1];
  return i >= 0 && next ? `<a class="next-page" href="${next.href}"><small>Next</small>${next.label} →</a>` : '';
};
// The guidance the demo index offers for the DHP flow, so the create page shows the same text.
const demoIndex = await fs.readFile(path.join(root, 'demo/index.html'), 'utf8');
const guidance = /<textarea[^>]*id="flow-guidance"[^>]*>([\s\S]*?)<\/textarea>/.exec(demoIndex)?.[1];
if (!guidance) throw new Error('demo/index.html has no #flow-guidance textarea');

// Signed releases: newest first, each XPI checked against its release's SHA256SUMS and its own manifest.
const KEEP = 10;
const releasesDir = path.join(root, 'dist/releases');
const releases = [];
for (const tag of await fs.readdir(releasesDir).catch(() => [])) {
  const version = tag.replace(/^v/, ''), name = `power-loader-${version}.xpi`, dir = path.join(releasesDir, tag);
  const file = path.join(dir, name);
  const bytes = await fs.readFile(file).catch(() => { throw new Error(`Release ${tag} has no ${name}`) });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const sums = await fs.readFile(path.join(dir, 'SHA256SUMS'), 'utf8').catch(() => { throw new Error(`Release ${tag} has no SHA256SUMS`) });
  const listed = sums.split('\n').map((l) => l.trim().split(/\s+\*?/)).find(([, f]) => f === name)?.[0];
  if (listed !== sha256) throw new Error(`${tag}: ${name} doesn't match SHA256SUMS`);
  const inner = JSON.parse(execFileSync('unzip', ['-p', file, 'manifest.json'], { encoding: 'utf8' }));
  if (inner.version !== version || inner.browser_specific_settings?.gecko?.id !== manifest.browser_specific_settings.gecko.id) {
    throw new Error(`${tag}: ${name} has version ${inner.version} and ID ${inner.browser_specific_settings?.gecko?.id}`);
  }
  releases.push({ version, name, file, sha256 });
}
const semver = (v) => v.split(/[.-]/).map((n) => (/^\d+$/.test(n) ? Number(n) : n));
releases.sort((a, b) => {
  const [x, y] = [semver(a.version), semver(b.version)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0) ? -1 : 1;
  return 0;
});
const published = releases.slice(0, KEEP);

// /reviewers describes the latest published release, not main: reviewers (and AMO's approval notes, which
// link here) check the signed add-on people install, while main may already hold the next version. Its text
// comes from the release's tag; the vendored files and the model revision from inside the signed XPI itself.
// With no published release (a build without tools/fetch-releases.mjs), it describes this checkout.
let reviewers = null;
const latest = published[0];
if (latest) {
  const tag = `v${latest.version}`;
  const atTag = (file) => {
    try { return execFileSync('git', ['-C', root, 'show', `${tag}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch {
      throw new Error(`/reviewers is built from ${tag}, the latest published release, but git has no ${file} at ${tag}: fetch the tags`);
    }
  };
  const inXpi = (file) => execFileSync('unzip', ['-p', latest.file, file], { encoding: 'utf8' });
  const revision = /DEFAULT_MODEL = Object\.freeze\(\{[\s\S]*?revision: '([0-9a-f]{40})'/.exec(inXpi('lib/model-fetch.js'))?.[1];
  if (!revision) throw new Error(`${latest.name}: no DEFAULT_MODEL revision in lib/model-fetch.js`);
  reviewers = {
    template: atTag('site/reviewers.html'),
    values: {
      VERSION: latest.version, VENDOR_TABLE: vendorTable(inXpi('vendor/SOURCES.tsv')), MODEL_REVISION: revision,
      ...toolchain(atTag('.github/actions/setup/action.yml'), atTag('package.json')),
    },
  };
  process.stdout.write(`/reviewers: release ${tag}\n`);
} else {
  process.stdout.write('/reviewers: no published release in dist/releases, so it describes this checkout\n');
}

const values = {
  VERSION: manifest.version,
  ID: manifest.browser_specific_settings.gecko.id,
  VENDOR_TABLE: table,
  ...toolchain(await fs.readFile(path.join(root, '.github/actions/setup/action.yml'), 'utf8'), await fs.readFile(path.join(root, 'package.json'), 'utf8')),
  MODEL_REVISION: DEFAULT_MODEL.revision,
  SITE,
  HOST: new URL(SITE).host,
  REPO,
  DEMO_LIBRARY: `${SITE}/demo/library/`,
  DOWNLOAD: `${SITE}/download/power-loader-latest.xpi`,
  // Until the first signed release, the install link goes to the (empty) releases page instead of a missing file.
  DOWNLOAD_LINK: published.length ? '/download/power-loader-latest.xpi' : `${REPO}/releases`,
  DEMO_GUIDANCE: guidance.trim(),
  FOOTER: footer,
  // /how-it-works: diagrams, validated samples and worked examples (tools/how-it-works.mjs).
  ...howItWorksValues(),
  ...homeValues(),
};

// The films (tools/fetch-releases.mjs puts them in dist/films/; the UX lab makes them). A page marks where one
// goes with <!-- film:<name> --> … {{FILM}} … <!-- /film -->: the player and its transcript go in place of
// {{FILM}}. With the film there, a player with captions on, a poster and a download link, then the transcript
// in a <details>; with only the transcript, the transcript; with neither, the whole marked block goes.
const filmsDir = path.join(root, 'dist/films');
const FILM_NAMES = new Set(['power-loader', 'howto']);
const films = {};
for (const name of FILM_NAMES) {
  const at = (ext) => path.join(filmsDir, `${name}.${ext}`);
  const has = async (ext) => fs.access(at(ext)).then(() => true, () => false);
  const film = { name, transcript: null, video: null };
  if (await has('html')) {
    film.transcript = await fs.readFile(at('html'), 'utf8');
    // It's a fragment of the site's own making, but it arrives as a file: no scripts, styles or handlers.
    if (/<(script|style|iframe|object|embed|form)\b|\son\w+\s*=|javascript:/i.test(film.transcript)) throw new Error(`dist/films/${name}.html has markup the site doesn't take`);
  }
  if (await has('mp4')) {
    for (const ext of ['vtt', 'jpg']) if (!(await has(ext))) throw new Error(`dist/films/${name}.mp4 has no ${name}.${ext} beside it: a film goes on the site with its captions and poster`);
    const info = await fs.readFile(at('json'), 'utf8').then(JSON.parse, () => ({}));
    film.video = { bytes: (await fs.stat(at('mp4'))).size, width: info.width || 1280, height: info.height || 720, ms: info.ms };
  }
  films[name] = film;
}
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const length = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)} min ${s % 60} s`; };
function filmBlock(name) {
  const film = films[name];
  if (!film) throw new Error(`No film called ${name}: the films are ${[...FILM_NAMES].join(', ')}`);
  const parts = [];
  if (film.video) {
    const { bytes, width, height, ms } = film.video;
    parts.push(
      `<div class="film-frame"><video controls preload="metadata" playsinline poster="/films/${name}.jpg" width="${width}" height="${height}">`,
      `<source src="/films/${name}.mp4" type="video/mp4">`,
      `<track kind="captions" src="/films/${name}.vtt" srclang="en-GB" label="English">`,
      `<p>This browser can’t play the film here: <a href="/films/${name}.mp4" download>download it</a> instead.</p>`,
      '</video></div>',
      `<p class="film-links"><a href="/films/${name}.mp4" download>Download the film</a> (MP4, ${mb(bytes)}${ms ? `, ${length(ms)}` : ''}) · <a href="/films/${name}.vtt" download>Download its captions</a> (WebVTT)</p>`,
    );
  }
  if (film.transcript) parts.push('<details class="transcript">', '<summary>Transcript, with what the screen shows</summary>', film.transcript.trim(), '</details>');
  return parts.join('\n');
}
const withFilms = (name, html) => html.replace(/<!-- film:([\w-]+) -->([\s\S]*?)<!-- \/film -->\n?/g, (m, film, inner) => {
  const block = filmBlock(film);
  if (!inner.includes('{{FILM}}')) throw new Error(`site/${name}: the film:${film} block has no {{FILM}}`);
  return block ? inner.replace('{{FILM}}', block) : '';
});

// On a guide page, every link to a demo page opens in a new tab, so the instructions stay open beside it.
// Downloads stay as they are. Checked on the page as written, before the shared header and footer go in.
const GUIDE = new Set(READING.map((t) => t.file));
function demoLinksOpenNewTabs(name, html) {
  if (!GUIDE.has(name)) return;
  for (const [tag] of html.matchAll(/<a\s[^>]*>/g)) {
    const href = /\shref="([^"]*)"/.exec(tag)?.[1] || '';
    if (!href.startsWith('/demo/') || /\sdownload[\s>=]/.test(tag)) continue;
    if (!/\starget="_blank"/.test(tag) || !/\srel="[^"]*\bnoopener\b/.test(tag)) {
      throw new Error(`site/${name}: ${tag} links to a demo page, so it needs target="_blank" rel="noopener"`);
    }
  }
}

await fs.rm(out, { recursive: true, force: true });
await fs.mkdir(out, { recursive: true });
for (const entry of await fs.readdir(src, { withFileTypes: true })) {
  const { name } = entry;
  if (!entry.isFile()) continue;
  const released = name === 'reviewers.html' && reviewers;
  let body = released ? reviewers.template : await fs.readFile(path.join(src, name), 'utf8');
  if (name.endsWith('.html')) {
    demoLinksOpenNewTabs(name, body);
    body = withFilms(name, body);
    const page = { ...values, ...(released ? reviewers.values : {}), HEADER: header(name), NEXT: nextPage(name) };
    body = body.replace(/\{\{(\w+)\}\}/g, (m, k) => {
      if (!(k in page)) throw new Error(`${name}: unknown placeholder ${m}`);
      return page[k];
    });
    // The add-on's own icon is the site's favicon.
    body = body.replace('</head>', '<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n</head>');
  }
  await fs.writeFile(path.join(out, name), body);
  process.stdout.write(`dist/site/${name}\n`);
}

// The demo, as served locally by `pnpm demo`, with every address moved to this site: the library's and its
// flows' (written for localhost:8787) and the pages' links to the guide (written for the live site). SITE is
// the one setting, so a copy built for another address (tools/serve-site.mjs) is the same site throughout.
// demo/scale/ (tools/build-demo-scale.mjs: pages and procedures for testing size, 6.7 MB) stays local, for the probes.
const LOCAL_ONLY = new Set([path.join(root, 'demo/scale')]);
async function copyDemo(from, to) {
  await fs.mkdir(to, { recursive: true });
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    const [inFile, outFile] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (LOCAL_ONLY.has(inFile)) continue;
    if (entry.isDirectory()) await copyDemo(inFile, outFile);
    else if (entry.name.endsWith('.json')) await fs.writeFile(outFile, (await fs.readFile(inFile, 'utf8')).replaceAll('http://localhost:8787', SITE));
    // Pages can't send X-Robots-Tag, so the hosted demo pages say it themselves.
    else if (entry.name.endsWith('.html')) await fs.writeFile(outFile, (await fs.readFile(inFile, 'utf8')).replaceAll(DEFAULT_SITE, SITE).replace(/<head>/i, '<head>\n<meta name="robots" content="noindex">'));
    else await fs.copyFile(inFile, outFile);
  }
}
// The synthetic casework systems (tools/build-demo-systems.mjs) are generated into demo/ first.
await ensureSystems();
const demo = path.join(out, 'demo');
await copyDemo(path.join(root, 'demo'), demo);
// The library as it is at its newest tag, a published release's or its own (tools/published-library.mjs): a
// change on main reaches the site only once it is tagged. With no published release (a build without
// tools/fetch-releases.mjs), it is this checkout's, as /reviewers is.
const libraryTag = published.length ? publishedLibraryTag(root, published.map((r) => `v${r.version}`)) : null;
if (libraryTag) {
  const from = await libraryAt(root, libraryTag);
  await fs.rm(path.join(demo, 'library'), { recursive: true, force: true });
  await copyDemo(from, path.join(demo, 'library'));
  await fs.rm(path.dirname(path.dirname(from)), { recursive: true, force: true });
}
const demoManifest = await writeManifests({ dir: path.join(demo, 'library'), approvedHosts: [new URL(SITE).host] });
if (!/^(localhost|127\.0\.0\.1)$/.test(new URL(SITE).hostname) && (JSON.stringify(demoManifest).includes('localhost') || (await fs.readFile(path.join(demo, 'library/profiles/fill/dhp.json'), 'utf8')).includes('localhost'))) throw new Error('The hosted demo library still names localhost');
// The loader scene: the rig from the Transfer Bay 07 game plus the door, as one small script.
await build({ entryPoints: [path.join(src, 'hero/hero.ts')], bundle: true, minify: true, format: 'esm', target: 'firefox115', outfile: path.join(out, 'hero.js'), logLevel: 'warning', legalComments: 'none' });
process.stdout.write('dist/site/hero.js\n');

// The full Transfer Bay 07 game (site/game, from the loader-animation repo) at /game/, played on the Play tab.
// Vite built it originally; esbuild does the same here: the TypeScript and its CSS import, with Vite's
// import.meta.env values defined, and the sound effects copied beside it.
const gameOut = path.join(out, 'game');
await build({
  entryPoints: [path.join(src, 'game/src/main.ts')], bundle: true, minify: true, format: 'esm', target: 'firefox115',
  outfile: path.join(gameOut, 'game.js'), logLevel: 'warning', legalComments: 'none',
  define: { 'import.meta.env.DEV': 'false', 'import.meta.env.BASE_URL': '"./"' },
});
const gameHtml = (await fs.readFile(path.join(src, 'game/index.html'), 'utf8'))
  .replace('<script type="module" src="./src/main.ts"></script>', '<link rel="stylesheet" href="./game.css">\n<script type="module" src="./game.js"></script>');
if (!gameHtml.includes('./game.js')) throw new Error('site/game/index.html: its script tag changed; update tools/build-site.mjs');
await fs.writeFile(path.join(gameOut, 'index.html'), gameHtml);
await fs.cp(path.join(src, 'game/audio'), path.join(gameOut, 'audio'), { recursive: true });
process.stdout.write('dist/site/game/ (Transfer Bay 07)\n');

// Ready-made flows for the "Try it" page, exported from the hosted demo library. A library in a format older than
// this checkout reads (published before a release that changed the format) has them made by its tag's own code,
// as files the release that reads it imports.
const flowsFrom = { libraryDir: path.join(demo, 'library'), outDir: path.join(out, 'flows'), from: `Power Loader site ${manifest.version}` };
const flowFiles = libraryTag && !(demoManifest.format >= LOWEST_FORMAT) ? await demoFlowsAt(root, libraryTag, flowsFrom) : await buildDemoFlows(flowsFrom);
for (const file of flowFiles) process.stdout.write(`dist/site/flows/${file}\n`);

// The films, beside the pages that show them.
const filmFiles = (await fs.readdir(filmsDir).catch(() => [])).filter((f) => /^[\w-]+\.(mp4|vtt|jpg)$/.test(f) && FILM_NAMES.has(f.replace(/\.\w+$/, '')));
if (filmFiles.length) {
  await fs.mkdir(path.join(out, 'films'), { recursive: true });
  for (const f of filmFiles) await fs.copyFile(path.join(filmsDir, f), path.join(out, 'films', f));
}
process.stdout.write(`dist/site/films/ (${Object.values(films).map((f) => `${f.name}: ${f.video ? 'film and transcript' : f.transcript ? 'transcript only' : 'none'}`).join('; ')})\n`);

// The procedure format's JSON Schema, served at its $id for conversions written in other languages.
await fs.mkdir(path.join(out, 'schemas'), { recursive: true });
for (const v of [1, 2, 3, 4]) {
  await fs.copyFile(path.join(root, `fixtures/procedures/powerloader-procedure-${v}.schema.json`), path.join(out, `schemas/powerloader-procedure-${v}.schema.json`));
  process.stdout.write(`dist/site/schemas/powerloader-procedure-${v}.schema.json\n`);
}

// The add-on's icon (extension/icons/icon.svg) is the favicon and the header mark.
await fs.copyFile(path.join(root, 'extension/icons/icon.svg'), path.join(out, 'favicon.svg'));
process.stdout.write('dist/site/favicon.svg\n');

// GitHub Pages: serve this host, and don't run Jekyll (it would drop files starting with _).
await fs.writeFile(path.join(out, 'CNAME'), `${new URL(SITE).host}\n`);
await fs.writeFile(path.join(out, '.nojekyll'), '');

// Signed XPIs and the update manifest Firefox polls (update_url in the manifest). Served from this
// origin, not from release download links, so policy allowlists need only this host.
await fs.mkdir(path.join(out, 'download'), { recursive: true });
for (const r of published) await fs.copyFile(r.file, path.join(out, 'download', r.name));
if (published.length) await fs.copyFile(published[0].file, path.join(out, 'download/power-loader-latest.xpi'));
const updates = { addons: { [values.ID]: { updates: [...published].reverse().map((r) => ({
  version: r.version, update_link: `${SITE}/download/${r.name}`, update_hash: `sha256:${r.sha256}`,
})) } } };
await fs.writeFile(path.join(out, 'updates.json'), `${JSON.stringify(updates, null, 2)}\n`);
process.stdout.write(`dist/site/updates.json (${published.length ? published.map((r) => r.version).join(', ') : 'no signed releases yet'})\n`);
process.stdout.write(`dist/site/demo/ (library ${libraryTag ? `from ${libraryTag}` : 'from this checkout'}, format ${demoManifest.format}${demoManifest.older ? ` and older ${Object.keys(demoManifest.older).join(', ')}` : ''}, commit ${demoManifest.commit}, approved host ${demoManifest.approvedHosts[0]})\n`);
