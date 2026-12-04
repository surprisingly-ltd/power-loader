import { afterEach, describe, expect, it } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { MemoryFsBackend } from "../fs/backends/memory";
import { VirtualFs, setTextConverters } from "../fs/vfs";
import { createFileTools } from "./files";

async function call(vfs: VirtualFs, name: string, args: Record<string, unknown>): Promise<string> {
  const tool = createFileTools(vfs, { lsDescription: "" }).find((t) => t.name === name) as AgentTool;
  const result = await tool.execute("id", tool.prepareArguments ? tool.prepareArguments(args) : args);
  const block = result.content[0]!;
  return block.type === "text" ? block.text : `[${block.type}]`;
}

describe("read_file of a file with a text converter", () => {
  afterEach(() => setTextConverters({}));

  it("names the converted formats in its description", () => {
    const vfs = new VirtualFs(new MemoryFsBackend());
    const description = () =>
      createFileTools(vfs, { lsDescription: "" }).find((t) => t.name === "read_file")!.description;
    expect(description()).not.toMatch(/as their text/);
    const toText = async () => "text";
    setTextConverters({ xlsx: toText, pdf: toText, docx: toText });
    expect(description()).toMatch(/Reads DOCX, PDF and XLSX files as their text\.$/);
  });

  it("returns its converted text, even for a type it would otherwise refuse or pass as an image", async () => {
    setTextConverters({ pdf: async () => "page one\npage two", png: async () => "scanned text" });
    const vfs = new VirtualFs(new MemoryFsBackend());
    await vfs.writeBytes("/uploads/a.pdf", new Uint8Array([1, 2, 3]));
    await vfs.writeBytes("/uploads/b.png", new Uint8Array([4, 5, 6]));
    const pdf = await call(vfs, "read_file", { file_path: "/uploads/a.pdf", offset: 1, limit: 1 });
    expect(pdf).toContain("page two");
    expect(pdf).not.toContain("page one");
    expect(await call(vfs, "read_file", { file_path: "/uploads/b.png" })).toContain("scanned text");
  });
});

describe("read_file", () => {
  it("says a directory is one, rather than calling it a binary file", async () => {
    const vfs = new VirtualFs(new MemoryFsBackend());
    await vfs.writeText("/notes/a.md", "hello");
    expect(await call(vfs, "read_file", { file_path: "/notes" })).toBe(
      "Error: '/notes' is a directory. Use ls to see what's in it.",
    );
    expect(await call(vfs, "read_file", { file_path: "/notes/a.md" })).toContain("hello");
  });
});

describe("grep's glob filter", () => {
  it("matches a slash-free pattern against the file name, and `**/` against zero or more directories", async () => {
    const vfs = new VirtualFs(new MemoryFsBackend());
    await vfs.writeText("/src/a.ts", "needle");
    await vfs.writeText("/src/x/b.ts", "needle");
    await vfs.writeText("/src/c.md", "needle");
    const byName = await call(vfs, "grep", { pattern: "needle", glob: "*.ts" });
    expect(byName).toContain("/src/a.ts");
    expect(byName).toContain("/src/x/b.ts");
    expect(byName).not.toContain("/src/c.md");
    const byPath = await call(vfs, "grep", { pattern: "needle", glob: "/src/**/*.ts" });
    expect(byPath).toContain("/src/a.ts");
    expect(byPath).toContain("/src/x/b.ts");
  });
});
