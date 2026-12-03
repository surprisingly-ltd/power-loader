// Downloads the signed XPI and SHA256SUMS of every published (not draft) GitHub release into
// dist/releases/<tag>/, newest 10 only, for tools/build-site.mjs to serve at /download/ and list in
// /updates.json. Needs the gh CLI with GH_TOKEN (contents: read). Pre-releases are skipped: they never
// reach installed copies. Only version tags (v1.2.3) are releases of the add-on.
//
// Also the films: the assets of the release tagged `films` (the film, its captions, poster, transcript and
// size for each, made by the UX lab's lab/film/web.mjs) into dist/films/, which tools/build-site.mjs serves at
// /films/. They aren't committed, because they're large and made again more than once. The `films` release
// is a pre-release, so it is never the repository's "latest". With no such release yet, the site is built
// without films and says nothing of them.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO } from './site-config.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = path.join(root, 'dist/releases');
const slug = new URL(REPO).pathname.slice(1);
// GitHub's API sometimes answers 5xx for a moment: try each call a few times before failing the deploy.
function gh(...args) {
  for (let attempt = 1; ; attempt++) {
    try { return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch (error) {
      if (attempt >= 4) throw error;
      process.stderr.write(`gh ${args[0]} ${args[1]} failed (attempt ${attempt}): ${String(error.stderr).trim()}; retrying\n`);
      execFileSync('sleep', [String(5 * attempt)]);
    }
  }
}
const all = JSON.parse(gh('release', 'list', '-R', slug, '--limit', '100', '--json', 'tagName,isDraft,isPrerelease'));
const releases = all.filter((r) => !r.isDraft && !r.isPrerelease && /^v\d/.test(r.tagName)).slice(0, 10);
await fs.rm(out, { recursive: true, force: true });
for (const { tagName } of releases) {
  const dir = path.join(out, tagName);
  await fs.mkdir(dir, { recursive: true });
  gh('release', 'download', tagName, '-R', slug, '-D', dir, '-p', `power-loader-${tagName.replace(/^v/, '')}.xpi`, '-p', 'SHA256SUMS');
  process.stdout.write(`dist/releases/${tagName}\n`);
}
if (!releases.length) process.stdout.write('No published releases yet\n');

// The films, from the one release tagged `films`: only the files the site uses, by name.
const FILMS = /^(power-loader|howto)\.(mp4|vtt|jpg|html|json)$/;
const films = path.join(root, 'dist/films');
if (all.some((r) => r.tagName === 'films' && !r.isDraft)) {
  await fs.rm(films, { recursive: true, force: true });
  const assets = JSON.parse(gh('release', 'view', 'films', '-R', slug, '--json', 'assets')).assets.map((a) => a.name).filter((n) => FILMS.test(n));
  if (assets.length) {
    await fs.mkdir(films, { recursive: true });
    gh('release', 'download', 'films', '-R', slug, '-D', films, ...assets.flatMap((n) => ['-p', n]));
  }
  process.stdout.write(`dist/films: ${assets.length ? assets.join(', ') : 'the films release has no film files'}\n`);
} else {
  // Films made on this computer (lab/film/web.mjs) are left in place, to try the site with them.
  process.stdout.write('No films release yet: dist/films is left as it is\n');
}
