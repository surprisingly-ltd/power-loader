/**
 * Chat persistence: one JSON file per chat at `/chats/<id>.json` in the VFS.
 *
 * It lives in the harness, not the host, because the system prompt tells the
 * model that `/chats/<datetime>.json` holds the project's other conversations
 * and to read them when the user refers back. The id format and the file's
 * shape are part of that promise, so they are kept where it is made.
 *
 * The whole message list is saved, tool messages included, because the
 * transcript is also the history the next turn replays.
 */

import { basename } from "./fs/path";
import { getVfs } from "./fs/vfs";
import { CHATS_DIR, type PersistedMessage } from "./types";

export interface PersistedChat {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: PersistedMessage[];
}

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: number;
}

const chatPath = (id: string) => `${CHATS_DIR}/${id}.json`;

/** `YYYY-MM-DD-HHMMSS-<rand>`: the `<datetime>` the prompt promises, and a
 *  filename that sorts by time. */
export function generateChatId(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${date}-${time}-${crypto.randomUUID().slice(0, 8)}`;
}

/** The agent can write to `/chats` too, so any JSON file there may not be a
 *  chat. The id must match the filename, or `loadChat(id)` wouldn't find it. */
async function readChat(id: string): Promise<PersistedChat | null> {
  let chat: Partial<PersistedChat> | null;
  try {
    chat = JSON.parse(await getVfs().readText(chatPath(id)));
  } catch {
    return null;
  }
  const valid =
    chat?.id === id &&
    typeof chat.title === "string" &&
    typeof chat.updatedAt === "number" &&
    Array.isArray(chat.messages);
  return valid ? (chat as PersistedChat) : null;
}

/** Newest first. Each file is parsed in full, which is fine at the scale of one
 *  person's chats; a file that isn't a chat is skipped rather than breaking the
 *  list. */
export async function listChats(): Promise<ChatSummary[]> {
  const entries = await getVfs().list(CHATS_DIR);
  const chats = await Promise.all(
    entries
      .filter((entry) => !entry.is_dir && entry.path.endsWith(".json"))
      .map((entry) => readChat(basename(entry.path).slice(0, -".json".length))),
  );
  return chats
    .filter((chat) => chat !== null)
    .map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export const loadChat = readChat;

export async function saveChat(chat: PersistedChat): Promise<void> {
  const vfs = getVfs();
  if (!(await vfs.exists(CHATS_DIR))) await vfs.mkdir(CHATS_DIR);
  await vfs.writeText(chatPath(chat.id), JSON.stringify(chat, null, 2));
}

export async function deleteChat(id: string): Promise<void> {
  const vfs = getVfs();
  if (await vfs.exists(chatPath(id))) await vfs.delete(chatPath(id));
}
