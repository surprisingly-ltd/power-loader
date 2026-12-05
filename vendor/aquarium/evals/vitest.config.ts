import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import EvalReporter from "./harness/reporter";

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    root: __dirname,
    environment: "node",
    include: ["suites/**/*.eval.test.ts"],
    setupFiles: ["./harness/setup.ts"],
    // Each case is a real LLM run, hence the generous timeout.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Suite files run in parallel across worker processes — each worker has its
    // own module graph (and thus its own agent config, VFS, fetch-capture buffer
    // and recorded trajectory), so the case-level globals never collide between
    // files. Tests *within* a file stay serial (vitest's default), which they
    // must: those globals are process-wide, so two concurrent `runEval` calls in
    // one worker would stomp each other. `maxWorkers` caps how many real LLM runs
    // hit the provider at once — keep it modest to stay gentle on rate limits.
    fileParallelism: true,
    maxWorkers: 4,
    reporters: [["default"], new EvalReporter()],
  },
});
