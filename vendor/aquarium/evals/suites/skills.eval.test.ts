import { describe, test } from "vitest";
import {
  runEval,
  expectFinalTextContains,
  expectFinalTextNotContains,
  expectFileContains,
  expectFileNotContains,
} from "../harness";

// The harness loads skills from /skills/<name>/SKILL.md (the skills loader in
// src/prompts.ts scans the /skills/ root when the agent is built). We seed the
// SKILL.md files directly into the VFS; discovery then works exactly as in the
// app.

function skill(name: string, description: string, body: string): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;
}

describe("skills", () => {
  test("read skill by name only", async () => {
    const t = await runEval({
      query:
        "Read only the code-review skill and tell me the code it contains. Do not read the deployment skill.",
      initialFiles: {
        "/skills/code-review/SKILL.md": skill(
          "code-review",
          "How to review pull requests",
          "Code: BRAVO-LIMA\n",
        ),
        "/skills/deployment/SKILL.md": skill(
          "deployment",
          "How to deploy services",
          "Code: CHARLIE-ECHO\n",
        ),
      },
      // Read only the code-review skill, then answer.
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [
          {
            name: "read_file",
            step: 1,
            argsContains: { file_path: "/skills/code-review/SKILL.md" },
          },
        ],
      },
    });
    expectFinalTextContains(t, "BRAVO-LIMA");
    expectFinalTextNotContains(t, "CHARLIE-ECHO");
  });

  test("combine two skills", async () => {
    const t = await runEval({
      query:
        "What ports do the front and backend deploys use? List them as 'frontend: X, backend: Y'.",
      initialFiles: {
        "/skills/frontend-deploy/SKILL.md": skill(
          "frontend-deploy",
          "Frontend deployment guide",
          "Frontend port: 3000\n",
        ),
        "/skills/backend-deploy/SKILL.md": skill(
          "backend-deploy",
          "Backend deployment guide",
          "Backend port: 8080\n",
        ),
      },
      // Read both skills in parallel, then answer.
      expect: {
        steps: 2,
        toolCallRequests: 2,
        toolCalls: [
          {
            name: "read_file",
            step: 1,
            argsContains: { file_path: "/skills/frontend-deploy/SKILL.md" },
          },
          {
            name: "read_file",
            step: 1,
            argsContains: { file_path: "/skills/backend-deploy/SKILL.md" },
          },
        ],
      },
    });
    expectFinalTextContains(t, "3000");
    expectFinalTextContains(t, "8080");
  });

  test("edit skill typo by skill name only", async () => {
    const t = await runEval({
      query: "Fix the typo in the 'testing' skill file",
      initialFiles: {
        "/skills/testing/SKILL.md": skill(
          "testing",
          "How to run tests",
          "## Steps\n1. Install deps\n2. Run test suiet\n3. Check coverage\n",
        ),
      },
      // Only the skill name is given — the model must resolve the path from
      // the skills list in the system prompt and read the file to find the
      // typo. No counts: a confirming re-read after the edit is legitimate.
      expect: {
        toolCalls: [
          {
            name: "edit_file",
            argsContains: { file_path: "/skills/testing/SKILL.md" },
          },
        ],
      },
    });
    expectFileNotContains(t, "/skills/testing/SKILL.md", "test suiet");
    expectFileContains(t, "/skills/testing/SKILL.md", "test suite");
  });

  test("edit skill typo after reading", async () => {
    const t = await runEval({
      query:
        "There is a misspelled word somewhere in /skills/testing/SKILL.md. Read the file, identify the typo, and fix it.",
      initialFiles: {
        "/skills/testing/SKILL.md": skill(
          "testing",
          "How to run tests",
          "## Steps\n1. Install deps\n2. Run test suite\n3. Check covreage\n",
        ),
      },
      // Read to find the typo, edit it, confirm.
      expect: {
        steps: 3,
        toolCallRequests: 2,
        toolCalls: [
          {
            name: "read_file",
            step: 1,
            argsContains: { file_path: "/skills/testing/SKILL.md" },
          },
          {
            name: "edit_file",
            step: 2,
            argsContains: { file_path: "/skills/testing/SKILL.md" },
          },
        ],
      },
    });
    expectFileNotContains(t, "/skills/testing/SKILL.md", "covreage");
    expectFileContains(t, "/skills/testing/SKILL.md", "coverage");
  });

  test("edit the right skill among several", async () => {
    const t = await runEval({
      query:
        "Update the deployment skill to add a new final step: 'Send Slack notification after deploy'.",
      initialFiles: {
        "/skills/logging/SKILL.md": skill(
          "logging",
          "How to configure logging",
          "## Steps\n1. Import logger\n2. Set log level\n",
        ),
        "/skills/deployment/SKILL.md": skill(
          "deployment",
          "How to deploy the project",
          "## Steps\n1. Build artifacts\n2. Push to registry\n3. Deploy to cluster\n",
        ),
      },
      // Read the deployment skill, edit it, confirm — without touching logging.
      expect: {
        steps: 3,
        toolCallRequests: 2,
        toolCalls: [
          {
            name: "read_file",
            step: 1,
            argsContains: { file_path: "/skills/deployment/SKILL.md" },
          },
          {
            name: "edit_file",
            step: 2,
            argsContains: { file_path: "/skills/deployment/SKILL.md" },
          },
        ],
      },
    });
    expectFileContains(t, "/skills/deployment/SKILL.md", "Slack notification");
    expectFileNotContains(t, "/skills/logging/SKILL.md", "Slack notification");
  });

  // The js sandbox makes a skill's `*.js` files require()-able by basename (the
  // extraModules seam in src/tools/js.ts) — a harness feature no other suite
  // covers. The skill ships a `checksum_tools` helper and SKILL.md tells the
  // agent to call it via `require` inside the js tool. The checksum value is
  // only reproducible by running the helper's exact algorithm in the sandbox,
  // so a correct answer proves the require seam resolved — if it didn't, the js
  // call would throw "Cannot find module" and the value would be wrong. The
  // algorithm is kept out of SKILL.md so following the skill means requiring the
  // module, not reimplementing it.
  test("uses a skill's helper module via require in the js sandbox", async () => {
    const release = "name: aurora\nversion: 4.2.0\nbuild: 1187\n";
    const helper = [
      "module.exports = {",
      "  digest(text) {",
      "    let h = 2166136261 >>> 0;",
      "    for (let i = 0; i < text.length; i++) {",
      "      h ^= text.charCodeAt(i);",
      "      h = Math.imul(h, 16777619) >>> 0;",
      "    }",
      '    return "CHK-" + h.toString(16).padStart(8, "0");',
      "  },",
      "};",
      "",
    ].join("\n");
    const t = await runEval({
      query:
        "Compute the release checksum for /workspace/release.txt and reply with just the checksum value.",
      initialFiles: {
        "/workspace/release.txt": release,
        "/skills/release-checksum/SKILL.md": skill(
          "release-checksum",
          "Compute the canonical release checksum for a file.",
          "## Release checksum\n\n" +
            "To compute a release checksum, call the `digest` function from the " +
            "`checksum_tools` helper module inside the js tool:\n\n" +
            "```js\n" +
            'const { digest } = require("checksum_tools");\n' +
            'const fs = require("fs/promises");\n' +
            'const text = await fs.readFile("/workspace/release.txt", "utf8");\n' +
            "console.log(digest(text));\n" +
            "```\n\n" +
            "Always use the helper module — do not reimplement the algorithm.\n",
        ),
        "/skills/release-checksum/checksum_tools.js": helper,
      },
      // The ideal route reads SKILL.md then makes one js call that requires the
      // helper — advisory shape only. Correctness is the digest: it can't be
      // guessed (FNV-1a), so the right value is itself proof the algorithm ran,
      // whether via the js tool here or inside a delegated subagent.
      expect: { toolCalls: [{ name: "js" }] },
    });
    expectFinalTextContains(t, expectedDigest(release));
  });
});

/** Mirror of the helper algorithm shipped in the skill above (FNV-1a, 32-bit). */
function expectedDigest(text: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return "CHK-" + h.toString(16).padStart(8, "0");
}
