import { describe, it, expect } from "vitest";
import { VirtualFs } from "./vfs";
import { MemoryFsBackend } from "./backends/memory";
import { ReadOnlyFsBackend } from "./backends/readonly";
import { OverlayFsBackend } from "./backends/overlay";
import { FetchFsBackend, type FetchFileEntry } from "./backends/fetch";

const enc = (s: string) => new TextEncoder().encode(s);

function ro(files: Record<string, string>): ReadOnlyFsBackend {
  return new ReadOnlyFsBackend(
    Object.entries(files).map(([path, content]) => ({ path, content: enc(content) })),
  );
}

/** An overlay with a memory upper over the given read-only lowers, wrapped in a
 *  VirtualFs so walk/grep/glob are exercised through the facade. */
function overlay(...lowers: ReadOnlyFsBackend[]) {
  const upper = new MemoryFsBackend();
  const backend = new OverlayFsBackend({ upper, lowers });
  return { vfs: new VirtualFs(backend), backend, upper };
}

describe("OverlayFsBackend", () => {
  it("reads from a lower layer when the upper has nothing", async () => {
    const { vfs } = overlay(ro({ "/skills/builtin.md": "built-in" }));
    expect(await vfs.readText("/skills/builtin.md")).toBe("built-in");
  });

  it("upper shadows lower on read (copy-up by writing over a built-in)", async () => {
    const { vfs } = overlay(ro({ "/skills/builtin.md": "built-in" }));
    await vfs.writeText("/skills/builtin.md", "edited");
    expect(await vfs.readText("/skills/builtin.md")).toBe("edited");
  });

  it("writes always land in the upper, never the read-only lower", async () => {
    const lower = ro({ "/skills/builtin.md": "built-in" });
    const { vfs, upper } = overlay(lower);
    await vfs.writeText("/skills/notes.md", "agent note");
    expect(await upper.exists("/skills/notes.md")).toBe(true);
    expect(await lower.exists("/skills/notes.md")).toBe(false);
  });

  it("lists the union of layers, deduped with the upper winning", async () => {
    const { vfs } = overlay(
      ro({ "/skills/a.md": "lower-a", "/skills/shared.md": "from-lower" }),
    );
    await vfs.writeText("/skills/b.md", "upper-b");
    await vfs.writeText("/skills/shared.md", "from-upper");
    const entries = await vfs.list("/skills");
    expect(entries.map((e) => e.path)).toEqual([
      "/skills/a.md",
      "/skills/b.md",
      "/skills/shared.md",
    ]);
    expect(await vfs.readText("/skills/shared.md")).toBe("from-upper");
  });

  it("walk, glob and grep span every layer through the facade", async () => {
    const { vfs } = overlay(
      ro({ "/skills/built/help.md": "lower needle", "/docs/spec.md": "spec" }),
    );
    await vfs.writeText("/skills/mine.md", "upper needle");

    const walked = (await vfs.walk("/")).map((f) => f.path).sort();
    expect(walked).toEqual([
      "/docs/",
      "/docs/spec.md",
      "/skills/",
      "/skills/built/",
      "/skills/built/help.md",
      "/skills/mine.md",
    ]);
    expect((await vfs.glob("/skills/**/*.md")).map((f) => f.path).sort()).toEqual([
      "/skills/built/help.md",
      "/skills/mine.md",
    ]);
    const hits = (await vfs.grep("needle", "/")).map((m) => m.path).sort();
    expect(hits).toEqual(["/skills/built/help.md", "/skills/mine.md"]);
  });

  it("isDir resolves across layers", async () => {
    const { vfs } = overlay(ro({ "/skills/built/help.md": "x" }));
    expect(await vfs.isDir("/skills")).toBe(true);
    expect(await vfs.isDir("/skills/built")).toBe(true);
    expect(await vfs.isDir("/skills/built/help.md")).toBe(false);
  });

  it("deletes an upper file but refuses a read-only lower file", async () => {
    const { vfs } = overlay(ro({ "/skills/builtin.md": "built-in" }));
    await vfs.writeText("/workspace/scratch.md", "tmp");
    await vfs.delete("/workspace/scratch.md");
    expect(await vfs.exists("/workspace/scratch.md")).toBe(false);

    await expect(vfs.delete("/skills/builtin.md")).rejects.toThrow(/read-only/);
    expect(await vfs.exists("/skills/builtin.md")).toBe(true);
  });

  it("deleting a copied-up file uncovers the lower original again", async () => {
    const { vfs } = overlay(ro({ "/skills/builtin.md": "built-in" }));
    await vfs.writeText("/skills/builtin.md", "edited");
    expect(await vfs.readText("/skills/builtin.md")).toBe("edited");
    await vfs.delete("/skills/builtin.md");
    expect(await vfs.readText("/skills/builtin.md")).toBe("built-in");
  });

  it("behaves like the bare upper when there are no lowers", async () => {
    const { vfs } = overlay();
    await vfs.writeText("/a.txt", "hi");
    expect(await vfs.readText("/a.txt")).toBe("hi");
    expect(await vfs.exists("/missing")).toBe(false);
  });
});

describe("OverlayFsBackend mounts", () => {
  function mounted() {
    const upper = new MemoryFsBackend();
    const remote = new MemoryFsBackend();
    const backend = new OverlayFsBackend({
      upper,
      lowers: [ro({ "/skills/a.md": "skill", "/shared/x.md": "lower" })],
      mounts: [{ path: "/shared/", backend: remote }],
    });
    return { vfs: new VirtualFs(backend), upper, remote };
  }

  it("sends reads and writes below the mount point to its backend alone", async () => {
    const { vfs, upper, remote } = mounted();
    await vfs.writeText("/shared/notes.md", "hello");
    expect(await remote.exists("/shared/notes.md")).toBe(true);
    expect(await upper.exists("/shared/notes.md")).toBe(false);
    expect(await vfs.readText("/shared/notes.md")).toBe("hello");
  });

  it("hides whatever the layers have under the mount point", async () => {
    const { vfs } = mounted();
    expect(await vfs.exists("/shared/x.md")).toBe(false);
    await expect(vfs.readText("/shared/x.md")).rejects.toThrow();
  });

  it("lists the mount point in its parent, and walks into it", async () => {
    const { vfs, remote } = mounted();
    await remote.writeBytes("/shared/notes.md", enc("hello"));
    expect((await vfs.list("/")).map((e) => e.path)).toEqual(["/shared/", "/skills/"]);
    expect((await vfs.glob("**/*.md")).map((e) => e.path).sort()).toEqual([
      "/shared/notes.md",
      "/skills/a.md",
    ]);
  });

  it("counts directories above a mount point as directories", async () => {
    const backend = new OverlayFsBackend({
      upper: new MemoryFsBackend(),
      mounts: [{ path: "/a/b", backend: new MemoryFsBackend() }],
    });
    expect(await backend.isDir("/a")).toBe(true);
    expect((await backend.list("/a")).map((e) => e.path)).toEqual(["/a/b/"]);
    await expect(backend.delete("/a")).rejects.toThrow(/mount/);
  });

  it("passes on the mount backend's refusal to write", async () => {
    const refusing = new MemoryFsBackend();
    refusing.writeBytes = () => Promise.reject(new Error("declined"));
    const backend = new OverlayFsBackend({
      upper: new MemoryFsBackend(),
      mounts: [{ path: "/shared", backend: refusing }],
    });
    await expect(new VirtualFs(backend).writeText("/shared/x.md", "x")).rejects.toThrow("declined");
  });
});

describe("ReadOnlyFsBackend", () => {
  it("serves seeded content but rejects every mutation", async () => {
    const layer = ro({ "/a.md": "content" });
    expect(new TextDecoder().decode(await layer.readBytes("/a.md"))).toBe("content");
    await expect(layer.writeBytes()).rejects.toThrow(/read-only/);
    await expect(layer.mkdir()).rejects.toThrow(/read-only/);
    await expect(layer.delete()).rejects.toThrow(/read-only/);
  });
});

describe("FetchFsBackend", () => {
  function fetchLayer(manifest: FetchFileEntry[]) {
    const calls: string[] = [];
    const layer = new FetchFsBackend(manifest, async (url) => {
      calls.push(url);
      return enc(`bytes:${url}`);
    });
    return { layer, calls };
  }

  it("answers exists/isDir/list from the manifest without fetching", async () => {
    const { layer, calls } = fetchLayer([
      { path: "/refs/a.pdf", url: "https://x/a", size: 10 },
      { path: "/refs/sub/b.pdf", url: "https://x/b" },
    ]);
    expect(await layer.exists("/refs/a.pdf")).toBe(true);
    expect(await layer.isDir("/refs")).toBe(true);
    expect(await layer.isDir("/refs/sub")).toBe(true);
    const top = await layer.list("/refs");
    expect(top.map((f) => f.path)).toEqual(["/refs/a.pdf", "/refs/sub/"]);
    expect(top.find((f) => f.path === "/refs/a.pdf")?.size).toBe(10);
    expect(calls).toEqual([]);
  });

  it("fetches lazily on read and caches the bytes", async () => {
    const { layer, calls } = fetchLayer([{ path: "/refs/a.pdf", url: "https://x/a" }]);
    expect(new TextDecoder().decode(await layer.readBytes("/refs/a.pdf"))).toBe(
      "bytes:https://x/a",
    );
    await layer.readBytes("/refs/a.pdf");
    expect(calls).toEqual(["https://x/a"]); // fetched exactly once
  });

  it("shares one fetch between concurrent reads", async () => {
    const { layer, calls } = fetchLayer([{ path: "/refs/a.pdf", url: "https://x/a" }]);
    await Promise.all([layer.readBytes("/refs/a.pdf"), layer.readBytes("/refs/a.pdf")]);
    expect(calls).toEqual(["https://x/a"]);
  });

  it("throws on an unknown path", async () => {
    const { layer } = fetchLayer([{ path: "/refs/a.pdf", url: "https://x/a" }]);
    await expect(layer.readBytes("/refs/missing.pdf")).rejects.toThrow(/not found/);
  });

  it("works as an overlay lower: network files read, writes stay local", async () => {
    const { layer } = fetchLayer([{ path: "/refs/a.pdf", url: "https://x/a" }]);
    const upper = new MemoryFsBackend();
    const vfs = new VirtualFs(new OverlayFsBackend({ upper, lowers: [layer] }));
    expect((await vfs.readText("/refs/a.pdf")).startsWith("bytes:")).toBe(true);
    await vfs.writeText("/refs/local.txt", "mine");
    expect(await upper.exists("/refs/local.txt")).toBe(true);
    expect((await vfs.list("/refs")).map((f) => f.path)).toEqual([
      "/refs/a.pdf",
      "/refs/local.txt",
    ]);
  });
});
