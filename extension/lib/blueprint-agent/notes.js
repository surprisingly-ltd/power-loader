/* global browser */
// The blueprint assistant's notes (docs/plans/blueprints.md, *Context*): plain Markdown, one file a system
// (/memory/systems/<system id>.md) and /memory/notes.md for anything else, kept on this computer in storage as
// `assistantNotes: { path: text }`, so a backup has them as it has other settings. A note holds addresses as shapes,
// page names, labels and how to reach a page; never a case's values. Every write is checked before it is kept.
import { mutateStorage } from '../storage.js';
import { detect, DEFAULT_PATTERNS } from '../privacy-detect.js';
import { placeholdersIn } from './ledger.js';

export const NOTES_ROOT = '/memory';
export const MAX_NOTE = 20000; // characters a note
export const MAX_NOTES = 200;
const NOTE_PATH = /^\/memory\/(?:notes\.md|systems\/[A-Za-z0-9_-]{1,40}\.md)$/;

/** A note's path for a system's id. */
export const systemNotePath = (id) => `${NOTES_ROOT}/systems/${id}.md`;

/**
 * Why a note can't be written, or null. scan(text) is the on-device privacy model's spans when it is ready (or []):
 * a note with a placeholder, or with anything the privacy check finds, is refused, as is a path other than
 * /memory/notes.md or /memory/systems/<system id>.md, a note over MAX_NOTE characters, and a new note past MAX_NOTES.
 */
export async function noteProblem(path, text, { scan = async () => [], count = 0 } = {}) {
  // count: the notes there are besides this one (a note written again isn't a new one).
  if (!NOTE_PATH.test(path)) return 'Notes go in /memory/notes.md or /memory/systems/<system id>.md, and nowhere else';
  if (text.length > MAX_NOTE) return `A note can be at most ${MAX_NOTE} characters`;
  if (count >= MAX_NOTES) return `There can be at most ${MAX_NOTES} notes`;
  if (placeholdersIn(text).length || /<\/?redacted:|‹\/?redacted:/i.test(text)) return 'A note can’t hold a redacted value (a placeholder): notes are for where things are and what they are called, never a case’s values';
  const found = detect(text, { patterns: DEFAULT_PATTERNS, modelSpans: await scan(text) });
  if (found.length) return `The privacy check found what may be personal data in the note (${[...new Set(found.map((f) => f.category.replace(/_/g, ' ')))].join(', ')}): notes hold where things are and what they are called, never a case’s values. Write it without them`;
  return null;
}

/** All notes on this computer: { path: text }. */
export async function readNotes() {
  const { assistantNotes } = await browser.storage.local.get('assistantNotes');
  return assistantNotes && typeof assistantNotes === 'object' ? assistantNotes : {};
}

/** Keep a note (or, with text null, remove it). Used by the assistant's notes backend and Assistant's notes. */
export function writeNote(path, text) {
  return mutateStorage(({ assistantNotes = {} }) => {
    const next = { ...assistantNotes };
    if (text === null) delete next[path]; else next[path] = text;
    return { patch: { assistantNotes: next } };
  }, ['assistantNotes']);
}

/** How many notes there are besides the one at path: for noteProblem()'s count. */
export const otherNotes = (all, path) => Object.keys(all || {}).filter((p) => p !== path).length;

/** The store the notes backend (lib/blueprint-agent/fs.js) uses, with each write checked. */
export const notesStore = () => ({
  all: readNotes,
  put: (path, text) => writeNote(path, text),
  remove: (path) => writeNote(path, null),
});
