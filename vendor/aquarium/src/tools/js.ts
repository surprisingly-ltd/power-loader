/**
 * JavaScript execution tool — runs code in a SES-hardened Web Worker against
 * the agent's VirtualFs. Files written from JS show up immediately
 * in the file tree and to the agent's other filesystem tools.
 *
 * Top-level await is supported; the code is wrapped in an async IIFE inside
 * the sandbox so `await` works at the top of the script.
 */

import { Type } from "@earendil-works/pi-ai";
import { JsRunner, type JsExecutor } from "../js/runner";
import { convertedExtensions, getVfs } from "../fs/vfs";
import { getSpawnJsWorker, getJsExecutor, getJsTimeoutMs } from "../config";
import { sandboxCallIdPrefix, sandboxToolNames } from "../js/sandboxTools";
import { TOOL_DESCRIPTIONS, jsDescription } from "../promptText";
import { defineTool, text } from "./common";

let runner: JsExecutor | null = null;

function getRunner(): JsExecutor {
  if (!runner) {
    const factory = getJsExecutor();
    runner = factory ? factory() : new JsRunner({ spawn: getSpawnJsWorker() });
  }
  return runner;
}

export function resetJs(): void {
  runner?.terminate();
  runner = null;
}

/**
 * Read every `*.js` file under `/skills/<app>/` and return a map keyed by
 * basename-without-extension. These are made require()-able inside the JS
 * sandbox so skills can ship CommonJS-style helper modules and reference
 * them as e.g. `const wf = require("workflow_tools")`.
 */
async function loadSkillModules(): Promise<Record<string, string>> {
  const vfs = getVfs();
  const out: Record<string, string> = {};
  let files;
  try {
    files = await vfs.walk("/skills");
  } catch {
    return out;
  }
  for (const f of files) {
    if (f.is_dir) continue;
    if (!f.path.endsWith(".js")) continue;
    const name = f.path
      .slice(f.path.lastIndexOf("/") + 1)
      .replace(/\.js$/, "");
    if (name in out) continue;
    try {
      out[name] = await vfs.readText(f.path);
    } catch {
      // skip unreadable
    }
  }
  return out;
}

export const jsTool = defineTool({
  name: "js",
  label: "js",
  description: TOOL_DESCRIPTIONS.js,
  parameters: Type.Object(
    {
      code: Type.String({
        description:
          "JavaScript source. Use console.log for output. Top-level await works.",
      }),
      cwd: Type.Optional(
        Type.String({
          description: "Working directory (absolute). Defaults to /workspace.",
        }),
      ),
    },
    {
      additionalProperties: false,
      $schema: "https://json-schema.org/draft/2020-12/schema",
    },
  ),
  execute: async (id, input: { code: string; cwd?: string }, signal) => {
    const r = getRunner();
    const cwd = input.cwd ?? "/workspace";
    const vfs = getVfs();
    try {
      await vfs.mkdir("/workspace");
    } catch {
      // exists
    }
    const extraModules = await loadSkillModules();
    // The run's tool calls are cancelled once nothing can consume their
    // results: on abort, and for any still unawaited when the run returns
    // (a timeout included). Here rather than in each executor, so a host's
    // own executor gets it too.
    const runEnded = new AbortController();
    let res;
    try {
      res = await r.execute(input.code, {
        vfs,
        cwd,
        abortSignal: signal
          ? AbortSignal.any([signal, runEnded.signal])
          : runEnded.signal,
        extraModules,
        toolNames: sandboxToolNames(),
        // Children of this call: the artefacts of a `tools.*` call belong under
        // the `js` entry in the host's transcript, not under a call id nothing
        // recorded.
        callIdPrefix: sandboxCallIdPrefix(id),
        timeoutMs: getJsTimeoutMs(),
      });
    } finally {
      runEnded.abort();
    }

    const parts: string[] = [];
    if (res.stdout) parts.push(res.stdout.replace(/\n$/, ""));
    if (res.stderr) parts.push(`[stderr]\n${res.stderr.replace(/\n$/, "")}`);
    if (res.error) parts.push(`[error] ${res.error}`);
    return text(parts.join("\n") || "(no output)");
  },
});

/**
 * The `js` tool as the model is offered it: its description names the modules
 * the host bundled into its worker, and where code finds converted text.
 */
export function createJsTool(sandboxModules: Record<string, string> = {}): typeof jsTool {
  return { ...jsTool, description: jsDescription(convertedExtensions(), sandboxModules) };
}
