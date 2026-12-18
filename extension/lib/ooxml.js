// What a Word document (.docx) and an Excel workbook (.xlsx) share: each is a zip of XML parts. Read here, with
// the XML text helpers and the base64 a flow keeps a template in; lib/docx.js and lib/xlsx.js fill them in, and
// lib/zip.js writes them again. Pure apart from DecompressionStream, which Firefox and Node both have.

export const VAR = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ------------------------------------------------------------------ zip

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

async function inflate(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const NOT_ONE = 'This isn’t a Word document (.docx) or an Excel workbook (.xlsx)';

/** The files in a .zip, in their order: [{ name, data: Uint8Array }]. Throws, in plain words, on one it can't read. */
export async function readZip(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) if (u32(b, i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error(NOT_ONE);
  const count = u16(b, end + 10);
  let at = u32(b, end + 16);
  if (count === 0xffff || at === 0xffffffff) throw new Error('This file is too large to read');
  const dec = new TextDecoder();
  const out = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > b.length || u32(b, at) !== 0x02014b50) throw new Error('This file is damaged');
    const flags = u16(b, at + 8);
    const method = u16(b, at + 10);
    const size = u32(b, at + 20);
    const nameLen = u16(b, at + 28);
    const local = u32(b, at + 42);
    const name = dec.decode(b.subarray(at + 46, at + 46 + nameLen));
    if (flags & 1) throw new Error('This file is protected with a password: save a copy without one');
    if (size === 0xffffffff || local === 0xffffffff) throw new Error('This file is too large to read');
    if (u32(b, local) !== 0x04034b50) throw new Error('This file is damaged');
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    const raw = b.subarray(start, start + size);
    if (method === 0) out.push({ name, data: raw.slice() });
    else if (method === 8) out.push({ name, data: await inflate(raw) });
    else throw new Error('This file is compressed in a way Power Loader can’t read');
    at += 46 + nameLen + u16(b, at + 30) + u16(b, at + 32);
  }
  return out;
}

// ------------------------------------------------------------------ which kind of file

const CT = '[Content_Types].xml';
// A template's main part, and the document's it becomes: a .dotx or .xltx is filled in as a .docx or .xlsx.
const AS_DOCUMENT = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
};

/**
 * Which kind of file this is: 'docx' (a Word document or template) or 'xlsx' (an Excel workbook or template).
 * Throws, in plain words, on anything else, and on one with macros, which Power Loader won't pass on.
 */
export function packageKind(files) {
  const has = (n) => files.some((f) => f.name === n);
  const types = files.find((f) => f.name === CT);
  const ct = types ? new TextDecoder().decode(types.data) : '';
  if (/macroEnabled/i.test(ct) || files.some((f) => /vbaProject\.bin$/i.test(f.name))) {
    throw new Error('This file has macros (.docm or .xlsm). Save a copy as a Word document (.docx) or Excel workbook (.xlsx) and use that');
  }
  if (has('word/document.xml')) return 'docx';
  if (has('xl/workbook.xml')) return 'xlsx';
  throw new Error(NOT_ONE);
}

/** The files with a template's main part made a document's, so a filled .dotx or .xltx opens as a .docx or .xlsx. */
export function asDocument(files) {
  return files.map((f) => {
    if (f.name !== CT) return f;
    let xml = new TextDecoder().decode(f.data);
    for (const [from, to] of Object.entries(AS_DOCUMENT)) xml = xml.split(from).join(to);
    return { name: f.name, data: new TextEncoder().encode(xml) };
  });
}

// ------------------------------------------------------------------ base64, for a template kept with a flow

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(text) {
  const s = atob(String(text || ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export const isBase64 = (s) => typeof s === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(s) && s.length % 4 === 0;

// ------------------------------------------------------------------ XML text

export const unescape = (s) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }[e.toLowerCase()];
  if (named) return named;
  const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
  try { return String.fromCodePoint(code); } catch { return m; }
});
export const escapeXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Characters XML can't hold (a value from a page could have them) go; a tab is a space; a new line stays.
export const xmlSafe = (v) => String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/\t/g, ' ');
