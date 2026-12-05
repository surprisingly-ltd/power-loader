/**
 * File attachments, delivered through the VFS.
 *
 * An attached file is written to `/uploads/` and the message carries only its
 * path, so the agent reads it on demand with its file tools (or passes the path
 * to a tool) instead of the bytes riding along in every later turn's history.
 * `read_file` on an image returns an image block, so vision needs nothing extra.
 *
 * The paths travel as a plain-text block at the end of the user's message,
 * which the system prompt describes. That keeps the transcript one string per
 * message, which is what the model, the persisted chat and the agent reading
 * `/chats` all see; `splitMessage` undoes it for display.
 */

import { ATTACHMENTS_HEADER } from "../promptText";
import { getVfs } from "./vfs";

const UPLOADS = "/uploads";

/** Write a File / Blob to /uploads/<unique>, picking a non-colliding name
 *  based on the input filename. Returns the absolute VFS path. */
export async function uploadExternalFile(
  file: File | { name: string; arrayBuffer(): Promise<ArrayBuffer> },
): Promise<string> {
  const vfs = getVfs();
  if (!(await vfs.exists(UPLOADS))) await vfs.mkdir(UPLOADS);
  const dot = file.name.lastIndexOf(".");
  const base = dot > 0 ? file.name.slice(0, dot) : file.name;
  const ext = dot > 0 ? file.name.slice(dot) : "";
  let path = `${UPLOADS}/${file.name}`;
  let i = 1;
  while (await vfs.exists(path)) {
    path = `${UPLOADS}/${base}-${i}${ext}`;
    i++;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  await vfs.writeBytes(path, bytes);
  return path;
}

/** The user's text with the attachments' paths listed after it. */
export function composeMessage(text: string, paths: string[]): string {
  const typed = text.trim();
  if (paths.length === 0) return typed;
  const block = [ATTACHMENTS_HEADER, ...paths.map((p) => `- ${p}`)].join("\n");
  return typed ? `${typed}\n\n${block}` : block;
}

/** The inverse of {@link composeMessage}: what the user typed, and the paths. */
export function splitMessage(content: string): { text: string; paths: string[] } {
  const at = content.indexOf(ATTACHMENTS_HEADER);
  if (at === -1) return { text: content, paths: [] };
  const paths = content
    .slice(at + ATTACHMENTS_HEADER.length)
    .split("\n")
    .flatMap((line) => {
      const path = /^- (\/.+)$/.exec(line)?.[1];
      return path ? [path] : [];
    });
  return { text: content.slice(0, at).trim(), paths };
}
