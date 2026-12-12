// Parse into an inactive document with no browsing context. No captured nodes
// are ever inserted into a live extension document.
export function parseSnapshot(html, documentSource = globalThis.document) {
  if (typeof html !== 'string' || html.length > 3000000) throw new Error('Page snapshot is too large (maximum 3 million characters)');
  if (!documentSource?.implementation) throw new Error('Snapshot evaluation needs an extension document');
  const Parser = documentSource.defaultView?.DOMParser || globalThis.DOMParser;
  const doc = new Parser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script:not([type="application/ld+json"]), iframe, object, embed').forEach((n) => n.remove());
  // innerHTML reconstructs defaults; explicitly restore select state for parity.
  for (const select of doc.querySelectorAll('select')) {
    const selected = [...select.options].filter((o) => o.hasAttribute('selected'));
    if (selected.length) for (const option of select.options) option.selected = selected.includes(option);
  }
  return doc;
}

// "/clients/C-1042/notes?x=1" → "/clients/{id}/notes". Hosts, queries and fragments are dropped: they can hold identifiers.
export function pathShape(value) {
  const v = String(value || '').trim();
  if (!v || v.startsWith('#') || /^(mailto|tel|javascript|data|blob):/i.test(v)) return '';
  let path = v;
  try { path = new URL(v, 'https://x.invalid/').pathname; } catch { return ''; }
  return path.split('/').map((seg) => (/\d/.test(seg) || seg.length > 24 ? '{id}' : seg)).join('/');
}

// A name the site's software made (lib/locators.js generatedName): a hashed class, a counter id, a record's number.
const made = (name, kind) => !!globalThis.PowerLoaderLocators?.generatedName(name, kind, { strict: true });

/**
 * The page's HTML for a template request, at most maxChars long. keep: labels of the values asked for; an element
 * whose text has one is never left out of a long run (see shortenRuns()).
 */
export function cleanHtml(doc, maxChars, { keep: asked = [] } = {}) {
  const clone = doc.cloneNode(true);
  clone.querySelectorAll('style,noscript,svg,iframe,link,meta,template,canvas,object,embed,video,audio,source,picture,base,script:not([type="application/ld+json"])').forEach((n) => n.remove());
  clone.querySelectorAll('input[type=password],input[type=hidden],input[type=file]').forEach((n) => { n.removeAttribute('value'); });
  // A name given by reference (aria-labelledby) is written out as the element's aria-label: the ids it refers
  // to are often generated, and are taken out below, but getByRole and getByLabel find it by the name itself.
  for (const el of clone.querySelectorAll('[aria-labelledby]')) {
    if (el.hasAttribute('aria-label')) continue;
    const name = el.getAttribute('aria-labelledby').split(/\s+/).map((id) => clone.getElementById(id)?.textContent || '').join(' ').replace(/\s+/g, ' ').trim();
    if (name) el.setAttribute('aria-label', name);
  }
  const keep = new Set('id class name for href src type value checked selected role aria-label aria-level aria-multiline contenteditable title alt headers colspan scope itemprop itemtype rel lang'.split(' '));
  for (const el of clone.querySelectorAll('*')) {
    for (const attr of [...el.attributes]) {
      if (/token|secret|password|csrf|nonce/i.test(attr.name) || (!keep.has(attr.name) && !attr.name.startsWith('data-'))) el.removeAttribute(attr.name);
      // Generated names are left out, so a template is never made from them: they change when the site does.
      else if ((attr.name === 'id' || attr.name === 'for') && made(attr.value, 'id')) el.removeAttribute(attr.name);
      else if (attr.name === 'class') {
        const kept = attr.value.split(/\s+/).filter((c) => c && !made(c, 'class'));
        if (kept.length) el.setAttribute('class', kept.join(' ')); else el.removeAttribute('class');
      } else if (attr.name === 'name' && made(attr.value, 'value')) el.removeAttribute('name');
      // Links and sources keep only their path shape; data-* keep their names, not their values, but a test id
      // a person chose (data-testid="subject") is kept for getByTestId.
      else if (attr.name === 'href' || attr.name === 'src') el.setAttribute(attr.name, pathShape(attr.value));
      else if (attr.name === 'data-testid' && attr.value.length <= 60 && !made(attr.value, 'value')) continue;
      else if (attr.name.startsWith('data-')) el.setAttribute(attr.name, '');
      else if (attr.value.length > 120) el.setAttribute(attr.name, attr.value.slice(0, 120) + '…');
    }
  }
  const walker = clone.createTreeWalker(clone, 4 | 128); // text and comments
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.nodeType === 8) node.remove();
    else if (node.parentElement?.localName !== 'script' && node.textContent.length > 400) node.textContent = node.textContent.slice(0, 400) + '…';
  }
  const html = serialiseOf(clone);
  if (html.length <= maxChars) return { html, truncated: false };
  // Too long: the longest runs of like elements (a ledger's rows, years of notes) shortened to their first and last
  // few, one at a time until the page fits, so what is after them (the totals at the bottom) is sent too. Shortened
  // on a copy, so a page that still doesn't fit is cut as it was, and said to be cut.
  const words = [...new Set(asked.map((k) => String(k || '').replace(/\s+/g, ' ').trim().toLowerCase()).filter((k) => k.length >= 3))];
  const tries = words.length ? [words, []] : [[]];
  for (const guard of tries) {
    // The last try shortens the page itself: what was sent before it is kept in `html`.
    const copy = guard === tries.at(-1) ? clone : clone.cloneNode(true);
    const said = new Map(); // each comment put in → how many elements it stands for
    let fits = false;
    for (const [first, last] of [[20, 5], [5, 2]]) {
      fits = shortenRuns(copy, { first, last, said, guard, over: () => serialiseOf(copy).length - maxChars, fits: () => serialiseOf(copy).length <= maxChars });
      if (fits) break;
    }
    if (fits) return { html: serialiseOf(copy), truncated: false };
  }
  return { html: html.slice(0, maxChars), truncated: true };
}

const squeeze = (html) => html.replace(/>\s+</g, '> <').replace(/[ \t\r\f\v]+/g, ' ');
const serialiseOf = (doc) => squeeze(doc.documentElement.outerHTML);
const sizeOf = (el) => squeeze(el.outerHTML).length;

// What makes elements alike: their tag, class and the tags of their children ("tr|total|td,td,td").
const likeness = (el) => {
  let kids = '';
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) kids += `${c.localName},`;
  return `${el.localName}|${el.getAttribute('class') || ''}|${kids}`;
};
// An element's child elements, walked by sibling: faster than .children on a big page.
const kidsOf = (el) => { const out = []; for (let c = el.firstElementChild; c; c = c.nextElementSibling) out.push(c); return out; };

/**
 * Shortens runs of more than first + last + 1 like sibling elements (likeness()), the longest run first, by as many
 * as the page is over by, never their first and last ones, and stops once the page fits. In place of the rest a comment says how many are left out, so the
 * model can tell the page goes on. Never a row's cells, so a table's columns stay as they are. guard: words (lower
 * case) of what is asked for: an element with one in its text stays where it is. said: the comments an earlier,
 * gentler pass put in, with their counts, taken into the new one when what they stand between goes. over(): roughly
 * how far over the page is still; fits(): whether it fits now. Returns fits().
 */
function shortenRuns(doc, { first, last, said, guard, over, fits }) {
  const runs = [];
  for (const parent of [doc.documentElement, ...doc.documentElement.querySelectorAll('*')]) {
    if (parent.localName === 'tr' || !parent.firstElementChild?.nextElementSibling) continue;
    const kids = kidsOf(parent);
    if (kids.length <= first + last + 1) continue;
    const likes = kids.map(likeness);
    for (let i = 0; i < kids.length;) {
      const like = likes[i];
      let j = i + 1;
      while (j < kids.length && likes[j] === like) j++;
      if (j - i > first + last + 1) {
        const members = kids.slice(i, j);
        runs.push({ members, size: members.reduce((n, el) => n + el.outerHTML.length, 0) }); // as written: only to order them
      }
      i = j;
    }
  }
  runs.sort((a, b) => b.size - a.size);
  const kept = (el) => guard.length && guard.some((w) => el.textContent.toLowerCase().includes(w));
  // How far over the page still is, counted down by what each cut leaves out (comments added back), and measured
  // again only when that count says it fits: measuring is serialising the whole page. A few measures at most, so a
  // page of thousands of runs never takes long; past them, the page is cut as it was.
  let left = over();
  let measures = 0;
  for (const { members } of runs) {
    if (!members[0].isConnected) continue; // left out already, inside a longer run's elements
    // Left out from the end of the run back (its last few kept), only as many as the page is over by, its first
    // ones kept; again while the page is still over and the run has more to give, then the next run.
    for (;;) {
      const less = cut(doc, members, first, last, kept, said, left);
      if (less === null) break;
      left -= less;
      if (left > 0) continue; // more of this run, while it has more to give
      if (++measures > MAX_MEASURES) return false;
      left = over();
      if (left <= 0) return true;
    }
  }
  return fits();
}
const MAX_MEASURES = 6;

// Leaves out of a run, from the end back, elements adding up to `left` characters; a comment in place of each stretch
// left out. Returns how many characters fewer the page is, or null when nothing could go.
function cut(doc, members, first, last, kept, said, left) {
  const out = new Set();
  let less = 0;
  for (let k = members.length - last - 1; k >= first && less < left; k--) {
    if (!members[k].isConnected || kept(members[k])) continue;
    out.add(k);
    less += sizeOf(members[k]) + 1;
  }
  if (!out.size) return null;
  const tag = members[0].localName;
  for (let i = first; i < members.length - last;) {
    if (!out.has(i)) { i++; continue; }
    let j = i;
    while (out.has(j) || (j < members.length - last && !members[j].isConnected)) j++;
    // members[i..j) go: everything between, the comments of an earlier cut counted in.
    const to = members[j];
    let n = 0;
    for (let node = members[i]; node && node !== to;) {
      const next = node.nextSibling;
      if (node.nodeType === 1) { n += 1; node.remove(); } else if (said.has(node)) { n += said.get(node); said.delete(node); node.remove(); }
      node = next;
    }
    const note = doc.createComment(` ${n} more ${tag} elements like these, left out `);
    to.before(note);
    // The comment replaces any an earlier cut put here, already counted in what went.
    less -= note.data.length + 8;
    said.set(note, n);
    i = j;
  }
  return less;
}

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
export function formForPrompt(form) {
  const control = (c) => pick(c, ['selector', 'label', 'tag', 'type', 'options', 'required', 'name', 'section', 'reveals']);
  return {
    controls: (form.controls || []).map(control),
    groups: (form.groups || []).map((g) => ({ ...pick(g, ['rows', 'rowCount', 'heading']), controls: (g.controls || []).map(control) })),
    buttons: (form.buttons || []).map((b) => pick(b, ['selector', 'text'])),
  };
}
