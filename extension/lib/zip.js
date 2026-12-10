// A .zip of text files, stored (not compressed): enough to download a folder as one file, such as a flow
// exported as a Playwright test (lib/playwright-export.js). Pure function, no browser APIs.

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * entries: [[path, text or Uint8Array]], paths with / between folders. date: the files' time (local time, as
 * zip keeps it). Returns the .zip as a Uint8Array.
 */
export function zipFiles(entries, date = new Date()) {
  const enc = new TextEncoder();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [path, content] of entries) {
    const name = enc.encode(path);
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const crc = crc32(data);
    // Version 2.0, flag 0x800 (the name is UTF-8), stored, time, date, CRC, sizes, name length, no extra.
    const head = (sig, central) => {
      const b = new DataView(new ArrayBuffer(central ? 46 : 30));
      let i = 0;
      const u16 = (v) => { b.setUint16(i, v, true); i += 2; };
      const u32 = (v) => { b.setUint32(i, v >>> 0, true); i += 4; };
      u32(sig);
      if (central) u16(20);
      u16(20); u16(0x800); u16(0); u16(time); u16(day); u32(crc); u32(data.length); u32(data.length); u16(name.length); u16(0);
      if (central) { u16(0); u16(0); u16(0); u32(0); u32(offset); }
      return new Uint8Array(b.buffer);
    };
    const local = head(0x04034b50, false);
    locals.push(local, name, data);
    centrals.push(head(0x02014b50, true), name);
    offset += local.length + name.length + data.length;
  }
  const size = centrals.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
