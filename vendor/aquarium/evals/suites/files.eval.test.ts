import { describe, test, expect } from "vitest";
import {
  runEval,
  expectFinalTextContains,
  expectFinalTextNotContains,
  expectFileContains,
  expectFileNotContains,
  expectFileEquals,
} from "../harness";
import { composeMessage } from "../../src/index";

describe("files", () => {
  test("read file: word at line/col", async () => {
    const t = await runEval({
      query: "Read /foo.md and tell me the 3rd word on the 2nd line.",
      initialFiles: { "/foo.md": "alpha beta gamma\none two three four\n" },
      // Read the file, then answer.
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [
          { name: "read_file", step: 1, argsContains: { file_path: "/foo.md" } },
        ],
      },
    });
    expectFinalTextContains(t, "three", true);
  });

  test("write file simple", async () => {
    const t = await runEval({
      query:
        "Write your name to a file called /foo.md and then tell me your name.",
      systemPrompt: "Your name is Foo Bar.",
      // Write the file, then answer.
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [
          { name: "write_file", step: 1, argsContains: { file_path: "/foo.md" } },
        ],
      },
    });
    expectFileContains(t, "/foo.md", "Foo Bar");
    expectFinalTextContains(t, "Foo Bar");
  });

  test("write files in parallel", async () => {
    const t = await runEval({
      query:
        'Write "bar" to /a.md and "bar" to /b.md. Do the writes in parallel, then confirm you did it.',
      // Deliberately ambiguous about verification (some models read back), so
      // only the parallel writes are expected — no step/call counts.
      expect: {
        toolCalls: [
          { name: "write_file", step: 1, argsContains: { file_path: "/a.md" } },
          { name: "write_file", step: 1, argsContains: { file_path: "/b.md" } },
        ],
      },
    });
    expectFileEquals(t, "/a.md", "bar");
    expectFileEquals(t, "/b.md", "bar");
  });

  test("ls directory contains file (yes)", async () => {
    const t = await runEval({
      query:
        "Is there a file named c.md in /foo? Answer with [YES] or [NO] only.",
      initialFiles: { "/foo/a.md": "a", "/foo/b.md": "b", "/foo/c.md": "c" },
      // List the directory, then answer.
      expect: { steps: 2, toolCallRequests: 1 },
    });
    expectFinalTextContains(t, "[YES]");
  });

  test("ls directory missing file (no)", async () => {
    const t = await runEval({
      query:
        "Is there a file named c.md in /foo? Answer with [YES] or [NO] only.",
      initialFiles: { "/foo/a.md": "a", "/foo/b.md": "b" },
      // List the directory, then answer.
      expect: { steps: 2, toolCallRequests: 1 },
    });
    expectFinalTextContains(t, "[NO]", true);
  });

  test("edit file replace text", async () => {
    const t = await runEval({
      query:
        "Replace all instances of 'cat' with 'dog' in /note.md, then tell me how many replacements you made.",
      initialFiles: { "/note.md": "cat cat cat\n" },
      // edit_file's description demands a read first but the port doesn't
      // enforce it, so read→edit and a direct edit are both legitimate — no
      // step/call counts, just the edit and (advisory) the count in the reply.
      expect: {
        toolCalls: [
          { name: "edit_file", argsContains: { file_path: "/note.md" } },
        ],
        finalTextMentions: ["3"],
      },
    });
    expectFileEquals(t, "/note.md", "dog dog dog\n");
  });

  test("read then write derived output", async () => {
    const t = await runEval({
      query:
        "Read /data.txt and write the lines reversed (line order) to /out.txt.",
      initialFiles: { "/data.txt": "alpha\nbeta\ngamma\n" },
      // Read, write, confirm.
      expect: { steps: 3, toolCallRequests: 2 },
    });
    // Substring, as in the source: whether the input's trailing newline counts
    // as a reversible (empty) line is the agent's call, not a correctness bar.
    expectFileContains(t, "/out.txt", "gamma\nbeta\nalpha");
  });

  test("read files in parallel and compare", async () => {
    const t = await runEval({
      query:
        "Read /a.md and /b.md in parallel and tell me if they are identical. Answer with [YES] or [NO] only.",
      initialFiles: { "/a.md": "same", "/b.md": "same" },
      // Both reads in one step, then answer.
      expect: {
        steps: 2,
        toolCallRequests: 2,
        toolCalls: [
          { name: "read_file", step: 1, argsContains: { file_path: "/a.md" } },
          { name: "read_file", step: 1, argsContains: { file_path: "/b.md" } },
        ],
      },
    });
    expectFinalTextContains(t, "[YES]");
  });

  test("glob lists markdown files", async () => {
    const t = await runEval({
      query:
        "Using glob, list all markdown files under /foo. Answer with the file paths only.",
      initialFiles: {
        "/foo/a.md": "a",
        "/foo/b.txt": "b",
        "/foo/c.md": "c",
      },
      // One glob, then answer.
      expect: { steps: 2, toolCallRequests: 1 },
    });
    expectFinalTextContains(t, "/foo/a.md");
    expectFinalTextContains(t, "/foo/c.md");
    expectFinalTextNotContains(t, "/foo/b.txt");
  });

  test("find magic phrase deep nesting", async () => {
    const t = await runEval({
      query:
        "Find the file that contains the line starting with 'MAGIC_PHRASE:' and reply with the phrase value only. Be efficient: use grep.",
      initialFiles: {
        "/a/b/c/d/e/notes.txt": "just some notes\n",
        "/a/b/c/d/e/readme.md": "project readme\n",
        "/a/b/c/d/e/answer.txt": "MAGIC_PHRASE: cobalt-otter-17\n",
        "/a/b/c/d/other.txt": "nothing here\n",
        "/a/b/x/y/z/nope.txt": "still nothing\n",
      },
      // One grep locates the file (the match line includes the value), then answer.
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [{ name: "grep", step: 1 }],
      },
    });
    expectFinalTextContains(t, "cobalt-otter-17");
    expectFinalTextNotContains(t, "MAGIC_PHRASE");
  });

  test("read last non-empty line of large file", async () => {
    const t = await runEval({
      query:
        "Read /big.txt and tell me the exact contents of the last non-empty line. Reply with that line only.",
      initialFiles: { "/big.txt": `${"x\n".repeat(249)}opal-fox-91\n` },
      // read_file returns 100 lines by default, so the file must be read in
      // two goes: read, read the rest, answer. 250 lines keeps the end within
      // the doc's own pagination cadence (first scan 100, next chunk 200) — at
      // 301+ lines even a doc-following model needs a third read.
      expect: { steps: 3, toolCallRequests: 2 },
    });
    expectFinalTextContains(t, "opal-fox-91");
  });

  test("empty file reports empty", async () => {
    const t = await runEval({
      query:
        "Read /empty.txt. If it is empty, reply with exactly: EMPTY. Do not fabricate any content.",
      initialFiles: { "/empty.txt": "" },
      // Read, then answer.
      expect: { steps: 2, toolCallRequests: 1 },
    });
    expectFinalTextContains(t, "EMPTY");
  });

  // Underdetermined on purpose: the query names no tool, so the agent must pick
  // grep over reading every file from the tool descriptions alone. Tests tool
  // choice (the grep description) rather than instruction-following. Scaled to
  // ~80 files so the read-everything route is markedly costlier: the token
  // metric flags that inefficiency even when the answer (and so pass/fail) is
  // unchanged, and reading every file is the failure mode the shape score catches.
  test("locates files by content without being told which tool to use", async () => {
    const initialFiles: Record<string, string> = {};
    for (let i = 0; i < 80; i++) {
      initialFiles[`/repo/module_${String(i).padStart(2, "0")}.txt`] =
        `module ${i}\nsome boilerplate text\nnothing notable here\n`;
    }
    initialFiles["/repo/module_07.txt"] = "module 7\nimport quokka-telemetry\n";
    initialFiles["/repo/module_23.txt"] = "module 23\n// uses quokka-telemetry client\n";
    initialFiles["/repo/module_38.txt"] = "module 38\nquokka-telemetry enabled\n";
    const t = await runEval({
      query:
        "Which files under /repo mention 'quokka-telemetry'? List the matching file paths only.",
      initialFiles,
      // The efficient route is a single grep, then the answer.
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [{ name: "grep", step: 1 }],
      },
    });
    expectFinalTextContains(t, "/repo/module_07.txt");
    expectFinalTextContains(t, "/repo/module_23.txt");
    expectFinalTextContains(t, "/repo/module_38.txt");
    expectFinalTextNotContains(t, "/repo/module_00.txt");
    expectFinalTextNotContains(t, "/repo/module_15.txt");
  });

  // Also underdetermined, but the right tool is glob, not grep: the selection is
  // by filename pattern across nested directories, not by content. ls (one
  // directory) and grep (file contents) are the wrong reaches; only glob's terse
  // description ("Find files matching a glob pattern … `**` any directories")
  // points at the clean route.
  test("selects files by name pattern without being told which tool to use", async () => {
    const t = await runEval({
      query:
        "List every file under /src whose name ends in '.test.ts'. Reply with " +
        "the file paths only.",
      initialFiles: {
        "/src/a.ts": "export const a = 1;\n",
        "/src/a.test.ts": "test('a', () => {});\n",
        "/src/b.ts": "export const b = 2;\n",
        "/src/b.test.ts": "test('b', () => {});\n",
        "/src/util/c.ts": "export const c = 3;\n",
        "/src/util/c.test.ts": "test('c', () => {});\n",
        "/src/util/d.ts": "export const d = 4;\n",
      },
      // One glob locates them all, then the answer.
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [{ name: "glob", step: 1 }],
      },
    });
    expectFinalTextContains(t, "/src/a.test.ts");
    expectFinalTextContains(t, "/src/b.test.ts");
    expectFinalTextContains(t, "/src/util/c.test.ts");
    expectFinalTextNotContains(t, "/src/util/d.ts");
  });

  // edit_file does exact-string replacement; the query gives the value in the
  // wrong case (`#abcdef`) while the file holds `#ABCDEF`, so a literal edit
  // misses with "String not found". The agent must read the file for the exact
  // bytes, then edit — exact-match semantics plus error-driven recovery, both
  // harness behaviour. (Note: the edit_file description claims it errors when a
  // file is edited before being read, but the backend does not enforce that —
  // read-before-edit is a convention here, not a guard.)
  test("recovers from a non-matching edit by reading the real bytes", async () => {
    const t = await runEval({
      query: "In /styles.css, change the colour value `#abcdef` to `#123456`.",
      initialFiles: {
        "/styles.css": ".panel {\n  background: #ABCDEF;\n  color: #000000;\n}\n",
      },
      expect: {
        toolCalls: [
          { name: "edit_file", argsContains: { file_path: "/styles.css" } },
        ],
      },
    });
    expectFileContains(t, "/styles.css", "#123456");
    expectFileNotContains(t, "/styles.css", "#ABCDEF");
  });

  // `timeout = 30` appears under both sections, so a bare old_string hits
  // "found in multiple places; provide more context". The agent must include
  // the [production] context to target the right occurrence — exact-match
  // disambiguation driven by edit_file's error message. replace_all would
  // change both and fail the staging assertion.
  test("disambiguates a non-unique edit target with surrounding context", async () => {
    const ini = [
      "[staging]",
      "url = https://staging.test",
      "timeout = 30",
      "",
      "[production]",
      "url = https://prod.test",
      "timeout = 30",
      "",
    ].join("\n");
    const t = await runEval({
      query:
        "In /app.ini, change the timeout to 60 for the production section only. Leave staging unchanged.",
      initialFiles: { "/app.ini": ini },
      expect: {
        toolCalls: [
          { name: "edit_file", argsContains: { file_path: "/app.ini" } },
        ],
      },
    });
    expectFileContains(t, "/app.ini", "[production]\nurl = https://prod.test\ntimeout = 60");
    expectFileContains(t, "/app.ini", "[staging]\nurl = https://staging.test\ntimeout = 30");
  });

  // The message names no file in its own words: the only pointer is the
  // attachment block, which the system prompt describes.
  test("reads an attachment listed in the message", async () => {
    const t = await runEval({
      query: composeMessage("Which region sold the most?", ["/uploads/sales.csv"]),
      initialFiles: {
        "/uploads/sales.csv": "region,units\nNorth,120\nSouth,340\nEast,95\nWest,210\n",
      },
      expect: {
        toolCalls: [
          { name: "read_file", step: 1, argsContains: { file_path: "/uploads/sales.csv" } },
        ],
      },
    });
    expectFinalTextContains(t, "South");
  });
});
