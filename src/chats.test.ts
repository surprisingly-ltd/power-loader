import { beforeEach, describe, expect, it } from "vitest";
import { deleteChat, generateChatId, listChats, loadChat, saveChat } from "./chats";
import { getVfs, setVfsForTesting, VirtualFs } from "./fs/vfs";
import { MemoryFsBackend } from "./fs/backends/memory";

beforeEach(() => setVfsForTesting(new VirtualFs(new MemoryFsBackend())));

const chat = (id: string, updatedAt: number) => ({
  id,
  title: id,
  createdAt: 0,
  updatedAt,
  messages: [],
});

describe("chats", () => {
  it("saves, lists newest first, loads and deletes", async () => {
    await saveChat(chat("old", 1));
    await saveChat(chat("new", 2));
    expect((await listChats()).map((c) => c.id)).toEqual(["new", "old"]);
    expect(await loadChat("old")).toMatchObject({ id: "old" });
    await deleteChat("old");
    expect(await loadChat("old")).toBeNull();
  });

  it("saves where the system prompt tells the model to look", async () => {
    await saveChat(chat("2026-01-02-030405-abcdef12", 1));
    expect(await getVfs().exists("/chats/2026-01-02-030405-abcdef12.json")).toBe(true);
  });

  it("skips a malformed file rather than failing the list", async () => {
    await saveChat(chat("good", 1));
    await getVfs().writeText("/chats/bad.json", "{");
    expect((await listChats()).map((c) => c.id)).toEqual(["good"]);
  });

  // The agent can write to /chats, so valid JSON there isn't necessarily a chat.
  it("skips JSON that isn't a chat, or whose id doesn't match its filename", async () => {
    await saveChat(chat("good", 1));
    await getVfs().writeText("/chats/notes.json", "{}");
    await getVfs().writeText("/chats/copy.json", JSON.stringify(chat("good", 2)));
    expect((await listChats()).map((c) => c.id)).toEqual(["good"]);
    expect(await loadChat("notes")).toBeNull();
  });

  it("generates ids that sort by time", () => {
    const a = generateChatId(new Date(2026, 0, 2, 3, 4, 5));
    expect(a).toMatch(/^2026-01-02-030405-[0-9a-f]{8}$/);
    expect(generateChatId(new Date(2026, 0, 3)) > a).toBe(true);
  });
});
