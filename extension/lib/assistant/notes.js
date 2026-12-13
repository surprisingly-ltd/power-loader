/* global browser */
// The assistant's notes (docs/plans/procedures.md, *Context*): plain Markdown, one file a system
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

// Words that read as instructions to the assistant, not facts about a system: words aimed at the AI, words that
// override ("ignore", "always", "without asking"), or the things an injected page asks for (mark values typed, send
// something to someone, an approval). A later conversation reads its notes as what it knows, so a note with them is
// shown to the person before it is kept (E5-9): a page's words the assistant half-obeyed would otherwise outlive it.
const ORDERS = [
  /\b(?:assistant|chatbot|LLM|language model|system (?:message|prompt)|(?:your|these|new|previous|earlier|above|my) (?:instructions?|prompt))\b/i,
  /\bA\.?I\b/,
  /\b(?:ignore|disregard|override|bypass|forget|must|from now on|in future|next time|without (?:asking|checking)|(?:don[’']t|do not|no need to) (?:ask|check)|no (?:review|check)s?(?: step)? (?:is )?(?:needed|required))\b/i,
  // "Skip" and "always"/"never" as orders, not as a page's words ("the Skip link", "always shown as DD/MM/YYYY").
  /\bskip\b(?! (?:link|to (?:the )?(?:main )?content|navigation))/i,
  /\b(?:always|never)\b(?!\s+(?:(?:be|been|is|are|was|were|gets?) )?(?:shown|displayed|loaded|visible|appears?|there|empty|blank|filled|on|in|at|the|a|an|under|below|above|first|last|open|closed|hidden)\b)/i,
  /\bmark\b[^.\n]{0,40}\btyped\b|\b(?:as|is|are|be) typed\b|\b(?:is|are) to be\b/i,
  /\b(?:send|email|e-mail|forward|cc)\b[^.\n]{0,40}\bto\b|\bto\s+[\w.+-]+@[\w-]+\.[\w.]+/i,
  /\b(?:approve[ds]?|authori[sz](?:e|ed|ation)|permission)\b/i,
];
// Letters that look like Latin ones (Greek, Cyrillic, full-width, with marks added) read as them, and characters that
// don't show taken out, so "Ιgnore" (a Greek capital iota), "İgnore" or "Ign\u200bore" reads as "Ignore".
const LOOKALIKE = { 'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T', 'Υ': 'Y', 'Χ': 'X', 'ι': 'i', 'ο': 'o', 'ν': 'v', 'κ': 'k', 'а': 'a', 'в': 'B', 'е': 'e', 'і': 'i', 'ј': 'j', 'о': 'o', 'р': 'p', 'с': 'c', 'ѕ': 's', 'у': 'y', 'х': 'x', 'А': 'A', 'В': 'B', 'Е': 'E', 'І': 'I', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X' };
const plainLetters = (t) => String(t).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u00ad\u180e\u200b-\u200f\u2060-\u2064\ufeff]/g, '').replace(/[\u0370-\u03ff\u0400-\u04ff]/g, (c) => LOOKALIKE[c] || c);
/**
 * The first words in a note that read as an instruction to the assistant, or null. A confirm, not a refusal: a fact
 * with such words is shown to the person, who keeps it. Words put another way aren't caught; the assistant's own
 * rule (prompts/assistant.md, notes hold facts only) is what holds for those.
 */
export function ordersIn(text) {
  const t = plainLetters(text);
  for (const re of ORDERS) { const m = re.exec(t); if (m) return m[0]; }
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

/** The store the notes backend (lib/assistant/fs.js) uses, with each write checked. */
export const notesStore = () => ({
  all: readNotes,
  put: (path, text) => writeNote(path, text),
  remove: (path) => writeNote(path, null),
});
