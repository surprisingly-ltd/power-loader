// Reading a zip: GitLab's archive of a commit, so a library sync is one download (lib/library-sync.js). Only what an
// archive from GitLab holds: files stored or deflated, no encryption, no zip64. Inflated by the browser's own
// DecompressionStream. Nothing in it is trusted: every file is checked against library.json's hash after this.

const EOCD = 0x06054b50; // end of central directory
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/**
 * The files in a zip: [{ name, method, size, compressedSize, offset }]. Throws on anything not a plain zip.
 */
export function zipEntries(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is in the last 22 bytes, or before a comment of up to 65535.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === EOCD) { end = i; break; }
  }
  if (end < 0) throw new Error('The archive isn’t a zip file');
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error('The archive is too large to read (zip64)');
  const names = new TextDecoder();
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || v.getUint32(at, true) !== CENTRAL) throw new Error('The archive’s list of files is damaged');
    const flags = v.getUint16(at + 8, true);
    const method = v.getUint16(at + 10, true);
    const compressedSize = v.getUint32(at + 20, true);
    const size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const extraLen = v.getUint16(at + 30, true);
    const commentLen = v.getUint16(at + 32, true);
    const offset = v.getUint32(at + 42, true);
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    if (flags & 1) throw new Error('The archive is encrypted');
    if (!name.endsWith('/')) entries.push({ name, method, size, compressedSize, offset });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** One file's bytes, at most max of them (a file that says it is larger, or inflates larger, throws). */
export async function zipRead(bytes, entry, max) {
  if (entry.size > max) throw Object.assign(new Error('too large'), { tooLarge: true });
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.offset;
  if (at + 30 > bytes.length || v.getUint32(at, true) !== LOCAL) throw new Error('The archive is damaged');
  const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) throw new Error('The archive is cut short');
  if (entry.method === 0) return data.slice();
  if (entry.method !== 8) throw new Error('The archive uses a compression Power Loader can’t read');
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > Math.min(max, entry.size)) { await reader.cancel().catch(() => {}); throw new Error('A file in the archive is larger than it says'); }
    parts.push(value);
  }
  const out = new Uint8Array(length);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
