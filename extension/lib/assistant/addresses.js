// Web addresses in words: what the assistant shows the person (a page to open, a question, its messages) never
// sends them to a site that isn't one of their systems, as words on a page or in a procedure may ask it to ("sign in
// again at login.elsewhere.example/reset"). Found in any of the ways an address is written: with a scheme (http,
// https, the hxxp of a pasted warning, ftp), from // with none, a bare domain, localhost or an IP address, and
// ws, wss and file, and javascript: or data: (never a site of the person's). The words around one (a full stop, ’s, a
// bracket) aren't part of it.

import { DESCRIBED } from '../procedures.js';

// A bare name.name is a domain when it ends in a top-level domain that is common or often misused, or when a path
// or a port follows it and its end isn't a file's ("notes.txt/", "flow.md").
const KNOWN = new Set(`com org net uk gov io co info biz edu ac nhs me app dev eu us ie de fr nl es it ca au nz in jp kr cn hk
  tw sg ru su ua by kz ir tr pl cz at be ch se no fi dk pt gr br mx ar cl za example test invalid local localhost xyz online
  site top zip mov tk ml ga cf gq pw cc ws live shop store club work click link page cloud tech space website fun icu vip
  win bid loan stream download review country kim men date racing party science trade webcam today email services
  support help ai gg ly to sh`.split(/\s+/));
const FILE = new Set('txt md json js mjs cjs ts css html htm pdf csv tsv png jpg jpeg gif svg webp xml yml yaml doc docx xls xlsx ppt pptx log py rb java ini cfg conf'.split(' '));
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const FORMS = [
  `(?:h[tx]{2}ps?|ftp|wss?|file):\\/\\/[^\\s<>"'\`]{0,2000}`,
  `(?<![\\w:/])\\/\\/${LABEL}(?:\\.${LABEL}){1,8}(?::\\d{1,5})?(?:\\/[^\\s<>"'\`]{0,2000})?`,
  `\\b(?:javascript|vbscript):[^\\s<>"'\`]{1,2000}`,
  `\\bdata:[a-z]{1,20}\\/[\\w.+-]{1,60}[;,][^\\s<>"'\`]{0,2000}`,
  `(?<![\\w@./-])(?:localhost|\\d{1,3}(?:\\.\\d{1,3}){3}|(?:${LABEL}\\.){1,8}[a-z]{2,24})(?::\\d{1,5})?(?:\\/[^\\s<>"'\`]{0,2000})?(?![\\w@-])`,
];
const ADDRESS = new RegExp(FORMS.join('|'), 'gi');
const TRAILING = /(?:[’']s|[.,;:!?)\]}'"’”])+$/i;
// Dots written so they aren't (evil[.]com, evil(.)com, evil。com) are dots; characters that can't be seen (a zero-width
// space) are none. Each character of what is read keeps where it was in the words.
const DOTS = /\[\.\]|\(\.\)|[。．｡]/y;
const UNSEEN = /[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/;
function plainOf(text) {
  let t = '';
  const from = [];
  const to = [];
  for (let i = 0; i < text.length;) {
    DOTS.lastIndex = i;
    const m = DOTS.exec(text);
    if (m) { t += '.'; from.push(i); to.push(i + m[0].length); i += m[0].length; continue; }
    if (!UNSEEN.test(text[i])) { t += text[i]; from.push(i); to.push(i + 1); }
    i += 1;
  }
  return { t, from, to };
}

/** Each address in text: { start, end, text, host } (host: the site's name, lowercase; '' for javascript:, data: and file:). */
export function addressesIn(text) {
  const out = [];
  const { t: plain, from, to } = plainOf(String(text ?? ''));
  for (const m of plain.matchAll(ADDRESS)) {
    const t = m[0].replace(TRAILING, '');
    if (!t) continue;
    let host = null;
    if (/^(javascript|vbscript|data):/i.test(t)) host = '';
    else {
      const bare = !/^[a-z]+:\/\//i.test(t) && !t.startsWith('//');
      const name = t.replace(/^h[tx]{2}(ps?):/i, 'http$1:').replace(/^\/\//, 'http://');
      try { host = new URL(bare ? `http://${name}` : name).hostname.toLowerCase(); } catch { continue; }
      if (bare && !/^(localhost|[\d.]+)$/.test(host)) {
        const tld = host.split('.').pop();
        if (!KNOWN.has(tld) && (FILE.has(tld) || !/^[^/]+[/:]/.test(t))) continue;
      }
    }
    const start = from[m.index];
    const end = to[m.index + t.length - 1];
    out.push({ start, end, text: String(text).slice(start, end), host });
  }
  return out;
}

const hostOf = (address) => { try { return new URL(address).hostname.toLowerCase(); } catch { return null; } };
const stepsOf = (steps) => (Array.isArray(steps) ? steps.flatMap((s) => [s, ...stepsOf(s?.steps), ...(Array.isArray(s?.answers) ? s.answers.flatMap((a) => stepsOf(a?.steps)) : [])]) : []);

/**
 * The hosts of a flow's sites, which an address the assistant shows may name: the flow's pages, the addresses of
 * its systems the person set or confirmed (systems, confirmed), its own procedure's step urls when the organisation
 * wrote it (a library's or a file's, never steps the assistant wrote), hosts in the organisation's words (its
 * procedure and library files, orgText) and in the person's own (told). Never what the assistant wrote itself,
 * its steps or its notes: words on a page could have led it to write any address there.
 */
export function knownHosts(flow, { systems = {}, confirmed = [], orgText = [], told = [] } = {}) {
  const hosts = new Set();
  const add = (a) => { const h = hostOf(a); if (h) hosts.add(h); };
  for (const p of flow?.pages || []) if (p?.url) add(p.url);
  for (const a of [...Object.values(systems || {}), ...confirmed]) if (typeof a === 'string') add(a);
  if (flow?.procedure?.from !== DESCRIBED) for (const s of stepsOf(flow?.procedure?.doc?.steps)) if (typeof s?.url === 'string') add(s.url);
  for (const t of [...orgText, ...told]) for (const a of addressesIn(t)) if (a.host) hosts.add(a.host);
  return hosts;
}

/** The addresses in text that aren't one of the hosts. */
export const foreignIn = (text, hosts) => addressesIn(text).filter((a) => !hosts.has(a.host));
