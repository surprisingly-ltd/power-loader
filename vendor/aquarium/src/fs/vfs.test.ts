import { describe, it, expect, afterEach } from "vitest";
import {
  VirtualFs,
  deleteProjectFs,
  getVfs,
  setActiveProject,
  setTextConverters,
  setUpperBackendFactory,
  setVfsForTesting,
} from "./vfs";
import { MemoryFsBackend } from "./backends/memory";

function fs() {
  return new VirtualFs(new MemoryFsBackend());
}

describe("text converters", () => {
  afterEach(() => setTextConverters({}));

  const docx = new Uint8Array([0x50, 0x4b, 3, 4]);
  const toText = async (bytes: Uint8Array, path: string) => `${path}: ${bytes.length} bytes`;

  it("give readText a converted view of a file, while readBytes keeps the original", async () => {
    setTextConverters({ docx: toText });
    const v = fs();
    await v.writeBytes("/uploads/Report.DOCX", docx);
    expect(await v.readText("/uploads/Report.DOCX")).toBe("/uploads/Report.DOCX: 4 bytes");
    expect(await v.readBytes("/uploads/Report.DOCX")).toEqual(docx);
  });

  it("are what grep searches when it names the file", async () => {
    setTextConverters({ docx: toText });
    const v = fs();
    await v.writeBytes("/uploads/a.docx", docx);
    expect(await v.grep("4 bytes", "/uploads/a.docx")).toEqual([
      { path: "/uploads/a.docx", line: 1, text: "/uploads/a.docx: 4 bytes" },
    ]);
  });

  it("aren't run by a grep over a directory", async () => {
    let conversions = 0;
    setTextConverters({ docx: async () => `converted ${++conversions}` });
    const v = fs();
    await v.writeBytes("/uploads/a.docx", docx);
    await v.writeText("/uploads/notes.txt", "converted by hand");
    expect(await v.grep("converted", "/uploads")).toEqual([
      { path: "/uploads/notes.txt", line: 1, text: "converted by hand" },
    ]);
    expect(conversions).toBe(0);
  });

  it("stop writeText replacing a converted file's original bytes", async () => {
    setTextConverters({ docx: toText });
    const v = fs();
    await v.writeBytes("/uploads/a.docx", docx);
    await expect(v.writeText("/uploads/a.docx", "edited")).rejects.toThrow(/original/);
    expect(await v.readBytes("/uploads/a.docx")).toEqual(docx);
  });

  it("leave files without one decoded as UTF-8", async () => {
    setTextConverters({ docx: toText });
    const v = fs();
    await v.writeText("/notes.txt", "plain");
    expect(await v.readText("/notes.txt")).toBe("plain");
  });
});

describe("VirtualFs over MemoryFsBackend", () => {
  // The singleton tests below activate projects; reset so state can't leak.
  afterEach(() => setVfsForTesting(null));

  it("round-trips text", async () => {
    const v = fs();
    await v.writeText("/a/b.txt", "héllo wörld");
    expect(await v.readText("/a/b.txt")).toBe("héllo wörld");
  });

  it("round-trips binary without corruption", async () => {
    const v = fs();
    // High bytes, a null, and a lone 0x80 — anything that a string round-trip
    // through TextEncoder/TextDecoder would mangle.
    const bytes = new Uint8Array([0, 1, 2, 255, 254, 128, 0, 200]);
    await v.writeBytes("/bin/data.bin", bytes);
    const read = await v.readBytes("/bin/data.bin");
    expect(Array.from(read)).toEqual(Array.from(bytes));
  });

  it("creates parent dirs on write and lists them", async () => {
    const v = fs();
    await v.writeText("/x/y/z.txt", "hi");
    expect(await v.isDir("/x")).toBe(true);
    expect(await v.isDir("/x/y")).toBe(true);
    const top = await v.list("/x");
    expect(top.map((f) => f.path)).toEqual(["/x/y/"]);
  });

  it("exists distinguishes files, dirs, and missing paths", async () => {
    const v = fs();
    await v.writeText("/f.txt", "x");
    await v.mkdir("/d");
    expect(await v.exists("/f.txt")).toBe(true);
    expect(await v.exists("/d")).toBe(true);
    expect(await v.exists("/nope")).toBe(false);
  });

  it("walk returns nested files and dirs", async () => {
    const v = fs();
    await v.writeText("/a/1.txt", "1");
    await v.writeText("/a/b/2.txt", "2");
    const all = (await v.walk("/")).map((f) => f.path).sort();
    expect(all).toEqual(["/a/", "/a/1.txt", "/a/b/", "/a/b/2.txt"]);
  });

  it("grep finds matching lines with 1-based line numbers", async () => {
    const v = fs();
    await v.writeText("/notes.txt", "alpha\nbeta\ngamma beta");
    expect(await v.grep("beta", "/")).toEqual([
      { path: "/notes.txt", line: 2, text: "beta" },
      { path: "/notes.txt", line: 3, text: "gamma beta" },
    ]);
  });

  it("grep scoped to a single file path searches just that file", async () => {
    const v = fs();
    await v.writeText("/a/notes.txt", "alpha\nbeta");
    await v.writeText("/a/other.txt", "beta elsewhere");
    expect(await v.grep("beta", "/a/notes.txt")).toEqual([
      { path: "/a/notes.txt", line: 2, text: "beta" },
    ]);
  });

  it("grep on a missing path returns no matches", async () => {
    const v = fs();
    await v.writeText("/present.txt", "beta");
    expect(await v.grep("beta", "/nope.txt")).toEqual([]);
  });

  it("glob matches by pattern, scoped per directory level", async () => {
    const v = fs();
    await v.writeText("/a.js", "");
    await v.writeText("/b.ts", "");
    await v.writeText("/sub/c.js", "");
    expect((await v.glob("/*.js")).map((f) => f.path)).toEqual(["/a.js"]);
    expect((await v.glob("/sub/*.js")).map((f) => f.path)).toEqual([
      "/sub/c.js",
    ]);
  });

  it("glob's ** spans zero or more directories", async () => {
    const v = fs();
    await v.writeText("/src/a.test.ts", "");
    await v.writeText("/src/util/c.test.ts", "");
    await v.writeText("/src/b.ts", "");
    const sorted = (p: string) =>
      v.glob(p).then((fs) => fs.map((f) => f.path).sort());
    // `**/` must match the zero-directory case (top-level) as well as nested
    // dirs — both the directory-qualified and bare forms find every match.
    expect(await sorted("/src/**/*.test.ts")).toEqual([
      "/src/a.test.ts",
      "/src/util/c.test.ts",
    ]);
    expect(await sorted("**/*.test.ts")).toEqual([
      "/src/a.test.ts",
      "/src/util/c.test.ts",
    ]);
  });

  it("delete removes a file", async () => {
    const v = fs();
    await v.writeText("/f.txt", "x");
    await v.delete("/f.txt");
    expect(await v.exists("/f.txt")).toBe(false);
  });

  it("delete is recursive for directories", async () => {
    const v = fs();
    await v.writeText("/d/1.txt", "1");
    await v.writeText("/d/sub/2.txt", "2");
    await v.delete("/d");
    expect(await v.exists("/d")).toBe(false);
    expect(await v.exists("/d/1.txt")).toBe(false);
    expect(await v.exists("/d/sub/2.txt")).toBe(false);
  });

  it("deleteProjectFs wipes the active project's files from a memory-backed upper", async () => {
    // In this Node environment the upper layer is memory-backed, so its files
    // live in the instance the delete has to discard.
    const v = setActiveProject("doomed");
    await v.writeText("/workspace/f.txt", "x");

    await deleteProjectFs("doomed");

    expect(await setActiveProject("doomed").exists("/workspace/f.txt")).toBe(
      false,
    );
  });

  it("deleteProjectFs leaves a different active project untouched", async () => {
    const v = setActiveProject("keep");
    await v.writeText("/f.txt", "x");

    await deleteProjectFs("other");

    expect(getVfs()).toBe(v);
    expect(await v.exists("/f.txt")).toBe(true);
  });

  it("deleteProjectFs empties the project's store when a host supplies the upper", async () => {
    const stores = new Map<string, MemoryFsBackend>();
    setUpperBackendFactory((root) => {
      const store = stores.get(root) ?? new MemoryFsBackend();
      stores.set(root, store);
      return store;
    });
    try {
      await setActiveProject("inactive").writeText("/dir/f.txt", "x");
      await setActiveProject("keep").writeText("/dir/f.txt", "x");
      await setActiveProject("active").writeText("/dir/f.txt", "x");

      await deleteProjectFs("inactive");
      await deleteProjectFs("active");

      expect(await stores.get("/projects/active")!.exists("/dir/f.txt")).toBe(false);
      expect(await stores.get("/projects/inactive")!.exists("/dir/f.txt")).toBe(false);
      expect(await stores.get("/projects/keep")!.exists("/dir/f.txt")).toBe(true);
    } finally {
      setUpperBackendFactory(undefined);
      setVfsForTesting(null);
    }
  });

  it("emits change events until the listener is removed", async () => {
    const v = fs();
    const events: { type: string; path: string }[] = [];
    const off = v.on((e) => events.push(e));
    await v.writeText("/f.txt", "x");
    await v.mkdir("/d");
    await v.delete("/f.txt");
    off();
    await v.writeText("/after.txt", "y"); // not captured
    expect(events).toEqual([
      { type: "write", path: "/f.txt" },
      { type: "mkdir", path: "/d" },
      { type: "delete", path: "/f.txt" },
    ]);
  });
});
