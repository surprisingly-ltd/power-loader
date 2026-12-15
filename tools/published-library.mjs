// The public demo library is published from a tag, never straight from main: the newest of the published
// releases' tags (v1.5.0) and the library's own tags (library-2026-12-10), which publish the library without a new
// version of the add-on. So a change to the library reaches the site only once a release that reads it is out, or
// when a maintainer tags the library on its own (docs/releasing.md).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const LIBRARY_TAG = /^library-[0-9A-Za-z][0-9A-Za-z._-]*$/;

const git = (root, args, opts = {}) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });

/**
 * The tag to publish the library from: of the release tags given (published releases only) and every library-*
 * tag, the one whose commit is newest. Null when there is none.
 */
export function publishedLibraryTag(root, releaseTags) {
  const libraryTags = git(root, ['tag', '--list', 'library-*']).split('\n').filter((t) => LIBRARY_TAG.test(t));
  const dated = [];
  for (const tag of [...releaseTags, ...libraryTags]) {
    let when;
    try { when = Number(git(root, ['log', '-1', '--format=%ct', `${tag}^{commit}`]).trim()); } catch {
      throw new Error(`The library is published from ${tag}, but git has no such tag here: fetch the tags`);
    }
    dated.push({ tag, when });
  }
  // Newest commit first; on the same second, a library tag (made for the library) before a release's.
  dated.sort((a, b) => b.when - a.when || Number(LIBRARY_TAG.test(b.tag)) - Number(LIBRARY_TAG.test(a.tag)));
  return dated[0]?.tag ?? null;
}

/** Extract `demo/library` as it is at a tag into a new temporary folder. Resolves the folder holding the library. */
export async function libraryAt(root, tag) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pl-library-'));
  const tar = git(root, ['archive', '--format=tar', tag, 'demo/library'], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', tmp], { input: tar });
  return path.join(tmp, 'demo/library');
}

/**
 * The ready-made flows for the "Try it" page, made by the code at a tag from the library at that tag: for a library
 * in a format older than this checkout reads (LOWEST_FORMAT in extension/lib/schemas.js), which the release that
 * reads it must be able to import. Run in a child process, so the tag's modules and this checkout's don't meet.
 * Resolves the files written.
 */
export async function demoFlowsAt(root, tag, { libraryDir, outDir, from }) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pl-flows-'));
  try {
    const tar = git(root, ['archive', '--format=tar', tag, 'extension', 'tools'], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
    execFileSync('tar', ['-x', '-C', tmp], { input: tar });
    await fs.writeFile(path.join(tmp, 'package.json'), '{ "type": "module" }\n');
    await fs.symlink(path.join(root, 'node_modules'), path.join(tmp, 'node_modules'), 'dir').catch(() => {});
    const script = `const { buildDemoFlows } = await import(${JSON.stringify(path.join(tmp, 'tools/build-demo-flows.mjs'))});
process.stdout.write(JSON.stringify(await buildDemoFlows(${JSON.stringify({ libraryDir, outDir, from })})));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: tmp, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
