import { describe, it, expect } from "vitest";
import {
  buildCapabilitiesSection,
  buildParentSystemPrompt,
  buildSubagentSystemPrompt,
} from "./prompts";
import { SUBAGENT_INTRO } from "./promptText";

describe("system prompt date line", () => {
  // Midday UTC keeps the calendar day stable across realistic runner timezones;
  // the weekday/day are matched by shape so the test doesn't depend on the zone.
  const now = new Date("2026-06-20T12:00:00Z");
  const DATE_LINE = /Today's date is \w+, \d{1,2} \w+ 2026\./;

  it("states the current date (date only) in the parent prompt", () => {
    const prompt = buildParentSystemPrompt("You are a test agent.", [], now);
    expect(prompt).toMatch(DATE_LINE);
    expect(prompt).not.toMatch(/\d{1,2}:\d{2}/); // no time component
  });

  it("states the current date in the subagent prompt too", () => {
    const prompt = buildSubagentSystemPrompt(SUBAGENT_INTRO, [], now);
    expect(prompt).toMatch(DATE_LINE);
  });
});

describe("subagent role block", () => {
  const now = new Date("2026-06-20T12:00:00Z");

  it("opens with the host-supplied role block in place of the stock intro", () => {
    const role = "You are a codebase-exploration subagent.";
    const prompt = buildSubagentSystemPrompt(role, [], now);
    expect(prompt.startsWith(role)).toBe(true);
    expect(prompt).not.toContain(SUBAGENT_INTRO);
  });
});

describe("built-in tool toggles in the system prompt", () => {
  const now = new Date("2026-06-20T12:00:00Z");
  const all = { js: true, files: true, todos: true, task: true };

  it("describes every built-in section when all are enabled", () => {
    const prompt = buildParentSystemPrompt("Role.", [], now, all);
    expect(prompt).toContain("## Planning with `write_todos`");
    expect(prompt).toContain("## Delegating with `task`");
    expect(prompt).toContain("Read and explore files with `read_file`");
    expect(prompt).toContain("Run JavaScript in a sandboxed Web Worker with `js`");
  });

  it("omits the planning section when write_todos is disabled", () => {
    const prompt = buildParentSystemPrompt("Role.", [], now, {
      ...all,
      todos: false,
    });
    expect(prompt).not.toContain("## Planning with `write_todos`");
    expect(prompt).toContain("## Delegating with `task`");
  });

  it("omits the delegation section when task is disabled", () => {
    const prompt = buildParentSystemPrompt("Role.", [], now, {
      ...all,
      task: false,
    });
    expect(prompt).not.toContain("## Delegating with `task`");
    expect(prompt).toContain("## Planning with `write_todos`");
  });

  it("drops the file and js capability bullets when those tools are off", () => {
    const prompt = buildParentSystemPrompt("Role.", [], now, {
      js: false,
      files: false,
      todos: true,
      task: true,
    });
    expect(prompt).not.toContain("Read and explore files with `read_file`");
    expect(prompt).not.toContain("Run JavaScript in a sandboxed Web Worker");
    // The skills bullet and filesystem layout remain.
    expect(prompt).toContain("Load skill instructions on demand");
    expect(prompt).toContain("Filesystem layout:");
  });

  it("defaults to every section when no toggles are passed", () => {
    const withDefaults = buildParentSystemPrompt("Role.", [], now);
    const explicit = buildParentSystemPrompt("Role.", [], now, all);
    expect(withDefaults).toBe(explicit);
  });

  // Guards the eval baseline: with everything enabled the decomposed parts must
  // re-join into the exact section the model saw before toggles existed.
  it("rebuilds the canonical capabilities section verbatim when all enabled", () => {
    const canonical = `## Capabilities and filesystem

You work in a virtual filesystem. Every path is absolute from the root and starts with \`/\`.

- Read and explore files with \`read_file\`, \`ls\`, \`glob\` and \`grep\`; create and change them with \`write_file\` and \`edit_file\`.
- Run JavaScript in a sandboxed Web Worker with \`js\`: top-level \`await\`, Node-style modules (\`fs/promises\`, \`path\`, \`os\`, \`buffer\`). Use it for any code execution, file transformation, parsing or scripting. There is no network access.
- Load skill instructions on demand from \`/skills/<name>/SKILL.md\`.

Filesystem layout:
- \`/uploads\` — files the user has attached or dropped into the conversation. A message lists its attachments' paths at the end, under "[Attached files, on the virtual filesystem]"; read them before answering questions about them.
- \`/skills/<name>/\` — skill instructions and helper modules.
- \`/chats/<datetime>.json\` — other conversations in this project; read these when the user refers to a past conversation.

Write to any path you like for your own working files — directories are created on write. Read a file before editing it, and follow the existing style and conventions of whatever you change.`;
    expect(buildCapabilitiesSection(all)).toBe(canonical);
  });
});
