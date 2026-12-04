import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Unit tests only. The eval suite lives under `evals/` with its own config
    // (`evals/vitest.config.ts`); it makes real LLM calls and must stay out of
    // `pnpm test`, which is offline.
    include: ["src/**/*.test.ts"],
  },
});
