/**
 * Minimal `Buffer` shim built on Uint8Array. Covers what agent-generated code
 * is likely to reach for: from(), alloc(), concat(), isBuffer(), toString().
 * Extends Uint8Array so `instanceof Uint8Array` and array indexing both work.
 */

type Encoding =
  | "utf-8"
  | "utf8"
  | "ascii"
  | "base64"
  | "hex"
  | "binary"
  | "latin1";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function base64ToBytes(str: string): Uint8Array {
  const binary = atob(str);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i]!.toString(16).padStart(2, "0");
  }
  return s;
}

function hexToBytes(str: string): Uint8Array {
  const clean = str.length % 2 ? "0" + str : str;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// @ts-expect-error static `from` shadows Uint8Array.from with Node Buffer semantics
export class Buffer extends Uint8Array {
  static from(
    value: string | ArrayBuffer | ArrayLike<number> | Uint8Array,
    encoding: Encoding = "utf8",
  ): Buffer {
    if (typeof value === "string") {
      const enc = encoding.toLowerCase() as Encoding;
      if (enc === "base64") return new Buffer(base64ToBytes(value));
      if (enc === "hex") return new Buffer(hexToBytes(value));
      if (enc === "ascii" || enc === "binary" || enc === "latin1") {
        const bytes = new Uint8Array(value.length);
        for (let i = 0; i < value.length; i++) bytes[i] = value.charCodeAt(i) & 0xff;
        return new Buffer(bytes);
      }
      const bytes = new TextEncoder().encode(value);
      return new Buffer(bytes);
    }
    if (value instanceof Uint8Array) {
      const out = new Buffer(value.length);
      out.set(value);
      return out;
    }
    if (value instanceof ArrayBuffer) {
      return new Buffer(new Uint8Array(value));
    }
    return new Buffer(Uint8Array.from(value));
  }

  static alloc(size: number, fill: number | string = 0, encoding: Encoding = "utf8"): Buffer {
    const buf = new Buffer(size);
    if (typeof fill === "number") {
      buf.fill(fill);
    } else {
      const seed = Buffer.from(fill, encoding);
      if (seed.length > 0) {
        for (let i = 0; i < size; i++) buf[i] = seed[i % seed.length]!;
      }
    }
    return buf;
  }

  static allocUnsafe(size: number): Buffer {
    return new Buffer(size);
  }

  static concat(list: Uint8Array[], totalLength?: number): Buffer {
    const total = totalLength ?? list.reduce((n, b) => n + b.length, 0);
    const out = new Buffer(total);
    let off = 0;
    for (const b of list) {
      if (off + b.length > total) {
        out.set(b.subarray(0, total - off), off);
        break;
      }
      out.set(b, off);
      off += b.length;
    }
    return out;
  }

  static isBuffer(value: unknown): boolean {
    return value instanceof Buffer;
  }

  static byteLength(value: string, encoding: Encoding = "utf8"): number {
    return Buffer.from(value, encoding).length;
  }

  toString(encoding: Encoding = "utf8", start = 0, end = this.length): string {
    const slice = this.subarray(start, end);
    const enc = encoding.toLowerCase() as Encoding;
    if (enc === "base64") return bytesToBase64(slice);
    if (enc === "hex") return bytesToHex(slice);
    if (enc === "ascii" || enc === "binary" || enc === "latin1") {
      let s = "";
      for (let i = 0; i < slice.length; i++) s += String.fromCharCode(slice[i]!);
      return s;
    }
    return new TextDecoder().decode(slice);
  }
}

export default Buffer;
