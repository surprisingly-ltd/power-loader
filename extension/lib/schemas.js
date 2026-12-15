// What this version of Power Loader reads, and the library formats.
//
// Every file names its type and that type's version in `schema` ("powerloader-profile/2"). A version of Power
// Loader reads every version of a type up to the newest it knows, and refuses one it doesn't know rather than
// guess. A library format is a set of those: the newest version of each type a library in that format may hold.
// A library publishes its newest format at its root and keeps older formats beside it (library.json `older`),
// so a version of Power Loader that doesn't read the newest one still finds a library it can read
// (lib/library-sync.js). A new version of a type that older versions can't read makes a new format.

// Format n: the newest version of each type it may hold. Never change a format once it is released: add one.
export const FORMATS = Object.freeze({
  1: Object.freeze({
    'powerloader-access': 1, 'powerloader-fields': 1, 'powerloader-flow': 1, 'powerloader-form': 1, 'powerloader-privacy': 1,
    'powerloader-procedure': 1, 'powerloader-profile': 1, 'powerloader-steps': 1, 'powerloader-timelines': 1,
  }),
  // Templates in Playwright-shaped locators (lib/locators.js).
  2: Object.freeze({
    'powerloader-access': 1, 'powerloader-fields': 1, 'powerloader-flow': 1, 'powerloader-form': 1, 'powerloader-privacy': 1,
    'powerloader-procedure': 1, 'powerloader-profile': 2, 'powerloader-steps': 1, 'powerloader-timelines': 1,
  }),
  // Procedure 2, flow 2, form 1 and profile 3 (form 2 waits for a later format: format 3 never changes once released).
  // Profile 3 is /2 and: a fill item may say how its value goes in its box
  // (part, round, map), a field may be read from parts ($parts, $join), a link pattern may write a value another way
  // ({key|filter}) or leave a part to the person ({*}), and a form's fill item may name its page. Procedure 2: decisions
  // worked out from values, worked-out values, the wait; a step's url. Flow 2 is /1 with such links, or the same logic
  // in a flow (docs/plans/worked-out-logic.md). Only the versions this build reads are listed.
  3: Object.freeze({
    'powerloader-access': 1, 'powerloader-fields': 1, 'powerloader-flow': 2, 'powerloader-form': 1, 'powerloader-privacy': 1,
    'powerloader-procedure': 2, 'powerloader-profile': 3, 'powerloader-steps': 1, 'powerloader-timelines': 1,
  }),
  // Procedure 3: a procedure may be a graph, an answer or a step going on to a later step (next) and a step ending
  // the route (end) (docs/plans/graph-procedures.md); flow 3 and steps 2, a flow drafted from one, whose pages say
  // where the case goes on to (go, next, end). Released on an organisation's build: never change it.
  4: Object.freeze({
    'powerloader-access': 1, 'powerloader-fields': 1, 'powerloader-flow': 3, 'powerloader-form': 1, 'powerloader-privacy': 1,
    'powerloader-procedure': 3, 'powerloader-profile': 3, 'powerloader-steps': 2, 'powerloader-timelines': 1,
  }),
  // One model (docs/plans/one-model.md): flow 5 and steps 4, every flow one model, its pages saying where the case
  // goes on to, with the flow's named patterns (a regex that writes a value another way, lib/value-rules.js);
  // profile 4 is profile 3 and its own copy of the patterns it uses (its address's re:name, a fill item's pattern).
  // Documents written in markdown (lib/markdown-docx.js): procedure 4 is procedure 3 and the kind document, and flow 5
  // and steps 4 hold a document step's words. Flow 4 and steps 3 (patterns and documents, before the one model) were never
  // released.
  5: Object.freeze({
    'powerloader-access': 1, 'powerloader-fields': 1, 'powerloader-flow': 5, 'powerloader-form': 1, 'powerloader-privacy': 1,
    'powerloader-procedure': 4, 'powerloader-profile': 4, 'powerloader-steps': 4, 'powerloader-timelines': 1,
  }),
});

// The newest format this version reads.
export const LIBRARY_FORMAT = Math.max(...Object.keys(FORMATS).map(Number));
// The oldest format this version reads: a library publishing nothing this new needs updating. Each format before it
// had a flow in two models, a tree or a graph; a library keeps them in older/<n>/ for the versions that read them.
export const LOWEST_FORMAT = 5;
// The oldest version of a type this version reads, where it isn't 1: a flow and its steps in one model.
const LOWEST = Object.freeze({ 'powerloader-flow': 5, 'powerloader-steps': 4 });

const SCHEMA_RE = /^(powerloader-[a-z-]+)\/(\d+)$/;

export function parseSchema(schema) {
  const m = SCHEMA_RE.exec(typeof schema === 'string' ? schema : '');
  return m ? { type: m[1], version: Number(m[2]) } : null;
}

// Types that are never library contents, each checked by its own reader.
const OWN_READER = new Set(['powerloader-library', 'powerloader-backup', 'powerloader-activity', 'powerloader-policy']);

/**
 * Does this version read the schema? A type it has never heard of is refused too: a later format may add a type
 * whose rules matter (who may see what), and leaving it out would read the library differently from how it was
 * written. The types with their own reader (OWN_READER) are left to it.
 */
export function readsSchema(schema) {
  const s = parseSchema(schema);
  if (!s) return false;
  if (OWN_READER.has(s.type)) return true;
  const newest = FORMATS[LIBRARY_FORMAT][s.type];
  return newest !== undefined && s.version <= newest && s.version >= (LOWEST[s.type] ?? 1);
}

/** Is the schema a version of its type older than any this version reads (a flow in two models)? */
export function olderThanRead(schema) {
  const s = parseSchema(schema);
  return !!s && LOWEST[s.type] !== undefined && s.version < LOWEST[s.type];
}

/** Every `schema` named in a document, at any depth (a flow holds its templates, steps and timelines). */
export function schemasIn(doc, out = new Set()) {
  if (Array.isArray(doc)) for (const v of doc) schemasIn(v, out);
  else if (doc && typeof doc === 'object') {
    for (const [k, v] of Object.entries(doc)) {
      if (k === 'schema' && typeof v === 'string') out.add(v);
      else schemasIn(v, out);
    }
  }
  return out;
}

/** The schemas in a document that this version can't read. A `schema` that isn't a Power Loader one is its reader's to judge. */
export function unreadableSchemas(doc) {
  return [...schemasIn(doc)].filter((s) => parseSchema(s) && !readsSchema(s));
}

export const newerMessage = (schemas) => (schemas.every(olderThanRead)
  ? `It uses ${schemas.join(', ')}, from an older version of Power Loader, which this version doesn’t read. It needs updating: whoever looks after it publishes it again from this version.`
  : `It uses ${schemas.join(', ')}, which this version of Power Loader can’t read. Update Power Loader (Firefox: Add-ons, Check for updates).`);

/**
 * The lowest format that holds every schema given, or null when no format this version knows does (a type's
 * version is newer than any it knows). Types no format lists (the library's own manifest) don't count.
 */
export function formatOf(schemas) {
  const listed = [...schemas].map(parseSchema).filter((s) => s && FORMATS[LIBRARY_FORMAT][s.type] !== undefined);
  for (const n of Object.keys(FORMATS).map(Number).sort((a, b) => a - b)) {
    if (listed.every((s) => s.version <= FORMATS[n][s.type])) return n;
  }
  return null;
}
