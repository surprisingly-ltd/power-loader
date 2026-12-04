/**
 * The six built-in filesystem tools (ls, read_file, write_file, edit_file,
 * glob, grep) over the VirtualFs. Their descriptions come from ./promptText; the
 * JSON schemas and result strings are defined here.
 *
 * Error strings are returned as ordinary results, not thrown, so the model sees
 * them as tool output.
 *
 * The schemas mark defaulted fields as required; pi validates without applying
 * defaults, so each tool fills its defaults in `prepareArguments` before
 * validation.
 */

import { Type } from "@earendil-works/pi-ai";
import { convertedExtensions, globToRegExp, textConverterFor, type VirtualFs } from "../fs/vfs";
import { basename } from "../fs/path";
import { TOOL_DESCRIPTIONS, readFileDescription } from "../promptText";
import {
  defineTool,
  formatContentWithLineNumbers,
  text,
  truncateIfTooLong,
  TOOL_RESULT_CHAR_LIMIT,
} from "./common";
import { READ_FILE_TRUNCATION_MSG } from "../promptText";

const JSON_SCHEMA_2020_12 = "https://json-schema.org/draft/2020-12/schema";

/**
 * Fill schema defaults for omitted args — pi validates but doesn't default.
 * The cast to the schema's static type is safe: pi validates the returned
 * object against the schema before the tool runs.
 */
function withDefaults<T>(defaults: Record<string, unknown>) {
  return (args: unknown): T => {
    const out: Record<string, unknown> = {
      ...(args && typeof args === "object" ? (args as Record<string, unknown>) : {}),
    };
    for (const [key, value] of Object.entries(defaults)) {
      if (out[key] === undefined) out[key] = value;
    }
    return out as T;
  };
}

const MAX_BINARY_READ_SIZE_BYTES = 10 * 1024 * 1024;

const TEXT_EXTS = new Set([
  "txt", "md", "json", "yml", "yaml", "csv", "tsv", "js", "mjs", "cjs", "ts",
  "tsx", "jsx", "py", "html", "htm", "css", "scss", "sass", "xml", "svg", "log",
  "toml", "ini", "cfg", "sh", "bash", "fish", "zsh", "rb", "go", "rs", "java",
  "kt", "swift", "c", "h", "cpp", "hpp", "cs", "php", "pl", "lua", "sql", "env",
]);

function mimeType(path: string): string {
  // The converter's output is what read_file returns, whatever the file's own type.
  if (textConverterFor(path)) return "text/plain";
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (TEXT_EXTS.has(ext)) {
    if (ext === "json") return "application/json";
    if (ext === "html") return "text/html";
    if (ext === "css") return "text/css";
    if (ext === "md") return "text/markdown";
    return "text/plain";
  }
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return `image/${ext === "jpg" ? "jpeg" : ext}`;
  if (ext === "pdf") return "application/pdf";
  return "application/octet-stream";
}

function message(err: unknown): string {
  return (err as Error).message;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function createFileTools(
  vfs: VirtualFs,
  options: { lsDescription: string },
): import("@earendil-works/pi-agent-core").AgentTool[] {
  const ls = defineTool({
    name: "ls",
    label: "ls",
    description: options.lsDescription,
    parameters: Type.Object(
      {
        path: Type.String({
          default: "/",
          description: "Directory path to list (default: /)",
        }),
      },
      { additionalProperties: false, $schema: JSON_SCHEMA_2020_12 },
    ),
    prepareArguments: withDefaults({ path: "/" }),
    execute: async (_id, params: { path: string }) => {
      const path = params.path || "/";
      let infos;
      try {
        infos = await vfs.list(path);
      } catch (err) {
        return text(`Error listing files: ${message(err)}`);
      }
      if (infos.length === 0) return text(`No files found in ${path}`);
      const lines = infos.map((info) =>
        info.is_dir
          ? `${info.path} (directory)`
          : `${info.path}${info.size ? ` (${info.size} bytes)` : ""}`,
      );
      return text(truncateIfTooLong(lines).join("\n"));
    },
  });

  const readFile = defineTool({
    name: "read_file",
    label: "read_file",
    description: readFileDescription(convertedExtensions()),
    parameters: Type.Object(
      {
        file_path: Type.String({
          description: "Absolute path to the file to read",
        }),
        offset: Type.Number({
          default: 0,
          description: "Line offset to start reading from (0-indexed)",
        }),
        limit: Type.Number({
          default: 100,
          description: "Maximum number of lines to read",
        }),
      },
      { additionalProperties: false, $schema: JSON_SCHEMA_2020_12 },
    ),
    prepareArguments: withDefaults({ offset: 0, limit: 100 }),
    execute: async (
      _id,
      params: { file_path: string; offset: number; limit: number },
    ) => {
      const { file_path, offset, limit } = params;
      try {
        // Before the type, which comes from the name: a directory has no
        // extension, so it would otherwise read as a binary file.
        if (await vfs.isDir(file_path)) {
          return text(`Error: '${file_path}' is a directory. Use ls to see what's in it.`);
        }
        const mt = mimeType(file_path);
        if (mt.startsWith("text/") || mt === "application/json") {
          const lines = (await vfs.readText(file_path)).split("\n");
          let formatted = formatContentWithLineNumbers(
            lines.slice(offset, offset + limit).join("\n"),
            offset + 1,
          );
          if (formatted.length >= TOOL_RESULT_CHAR_LIMIT) {
            const truncationMsg = READ_FILE_TRUNCATION_MSG.replace("{file_path}", file_path);
            formatted = formatted.substring(0, TOOL_RESULT_CHAR_LIMIT - truncationMsg.length) + truncationMsg;
          }
          return text(formatted);
        }
        // Images go to the model as an image block. Other binary types would
        // become `{type:"file"}` blocks, which the Chat API rejects, so point
        // the model at the JS sandbox, which can read the raw bytes.
        if (!mt.startsWith("image/")) {
          return text(
            `Error: '${file_path}' is a binary file (${mt}). read_file can't return its contents to the model. ` +
              `Use the \`js\` tool to extract what you need: read the bytes with \`fs.readFile\` and parse them ` +
              `(a relevant skill may document libraries for formats such as PDF/DOCX/XLSX).`,
          );
        }
        const base64 = bytesToBase64(await vfs.readBytes(file_path));
        const sizeBytes = Math.ceil((base64.length * 3) / 4);
        if (sizeBytes > MAX_BINARY_READ_SIZE_BYTES) {
          return text(
            `Error: file too large to read (${Math.round(sizeBytes / (1024 * 1024))}MB exceeds ${MAX_BINARY_READ_SIZE_BYTES / (1024 * 1024)}MB limit for binary files)`,
          );
        }
        return {
          content: [{ type: "image", mimeType: mt, data: base64 }],
          details: undefined,
        };
      } catch (err) {
        return text(`Error: ${message(err)}`);
      }
    },
  });

  const writeFile = defineTool({
    name: "write_file",
    label: "write_file",
    description: TOOL_DESCRIPTIONS.write_file,
    parameters: Type.Object(
      {
        file_path: Type.String({
          description: "Absolute path to the file to write",
        }),
        content: Type.String({
          default: "",
          description: "Content to write to the file",
        }),
      },
      { additionalProperties: false, $schema: JSON_SCHEMA_2020_12 },
    ),
    prepareArguments: withDefaults({ content: "" }),
    execute: async (_id, params: { file_path: string; content: string }) => {
      try {
        await vfs.writeText(params.file_path, params.content);
      } catch (err) {
        return text(message(err));
      }
      return text(`Successfully wrote to '${params.file_path}'`);
    },
  });

  const editFile = defineTool({
    name: "edit_file",
    label: "edit_file",
    description: TOOL_DESCRIPTIONS.edit_file,
    parameters: Type.Object(
      {
        file_path: Type.String({
          description: "Absolute path to the file to edit",
        }),
        old_string: Type.String({
          description: "String to be replaced (must match exactly)",
        }),
        new_string: Type.String({
          description: "String to replace with",
        }),
        replace_all: Type.Boolean({
          default: false,
          description: "Whether to replace all occurrences",
        }),
      },
      { additionalProperties: false, $schema: JSON_SCHEMA_2020_12 },
    ),
    prepareArguments: withDefaults({ replace_all: false }),
    execute: async (
      _id,
      params: {
        file_path: string;
        old_string: string;
        new_string: string;
        replace_all: boolean;
      },
    ) => {
      const { file_path, old_string, new_string, replace_all } = params;
      let occurrences: number;
      try {
        const parts = (await vfs.readText(file_path)).split(old_string);
        occurrences = parts.length - 1;
        if (occurrences === 0) {
          return text(`String not found in '${file_path}': ${old_string.slice(0, 60)}`);
        }
        if (occurrences > 1 && !replace_all) {
          return text(
            `String '${old_string.slice(0, 60)}' found in multiple places; use replaceAll or provide more context.`,
          );
        }
        await vfs.writeText(file_path, parts.join(new_string));
      } catch (err) {
        return text(message(err));
      }
      return text(
        `Successfully replaced ${occurrences} occurrence(s) in '${file_path}'`,
      );
    },
  });

  const glob = defineTool({
    name: "glob",
    label: "glob",
    description: TOOL_DESCRIPTIONS.glob,
    parameters: Type.Object(
      {
        pattern: Type.String({
          description:
            "Glob pattern matched against each file's full absolute path. Prefix with '**/' to match inside subdirectories (e.g. '**/*.ts') or name the directory (e.g. '/foo/*.md'); a bare '*.py' matches only root-level files.",
        }),
      },
      { additionalProperties: false, $schema: JSON_SCHEMA_2020_12 },
    ),
    execute: async (_id, params: { pattern: string }) => {
      let infos;
      try {
        infos = await vfs.glob(params.pattern);
      } catch (err) {
        return text(`Error finding files: ${message(err)}`);
      }
      if (infos.length === 0) {
        return text(`No files found matching pattern '${params.pattern}'`);
      }
      return text(truncateIfTooLong(infos.map((info) => info.path)).join("\n"));
    },
  });

  const grep = defineTool({
    name: "grep",
    label: "grep",
    description: TOOL_DESCRIPTIONS.grep,
    parameters: Type.Object(
      {
        pattern: Type.String({
          description: "Regex pattern to search for",
        }),
        path: Type.String({
          default: "/",
          description: "Base path to search from (default: /)",
        }),
        glob: Type.Union([Type.String(), Type.Null()], {
          default: null,
          description: "Optional glob pattern to filter files (e.g., '*.py')",
        }),
      },
      { additionalProperties: false, $schema: JSON_SCHEMA_2020_12 },
    ),
    prepareArguments: withDefaults({ path: "/", glob: null }),
    execute: async (
      _id,
      params: { pattern: string; path: string; glob: string | null },
    ) => {
      let matches;
      try {
        matches = await vfs.grep(params.pattern, params.path || "/");
      } catch (err) {
        return text(message(err));
      }
      if (params.glob) {
        // A pattern without a slash names files, as `*.py` does in grep's own
        // --include.
        const re = globToRegExp(params.glob);
        const byName = !params.glob.includes("/");
        matches = matches.filter((m) => re.test(byName ? basename(m.path) : m.path));
      }
      if (matches.length === 0) {
        return text(`No matches found for pattern '${params.pattern}'`);
      }
      const lines: string[] = [];
      let currentFile: string | null = null;
      for (const match of matches) {
        if (match.path !== currentFile) {
          currentFile = match.path;
          lines.push(`\n${currentFile}:`);
        }
        lines.push(`  ${match.line}: ${match.text}`);
      }
      return text(truncateIfTooLong(lines).join("\n"));
    },
  });

  return [ls, readFile, writeFile, editFile, glob, grep];
}
