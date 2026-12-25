/**
 * Suites for src/vitest-list.test.ts and src/run-vitest.test.ts, with the real setup and the very reporters of the main
 * config, which leaves these suites out.
 */
import { defineConfig } from "vitest/config";
import main from "../../vitest.config.js";

export default defineConfig({
  test: {
    globalSetup: ["./src/global-setup.ts"],
    include: ["src/list-fixture/*.eval.ts"],
    allowOnly: true,
    // PLAIN: as the main config was when a print on load ended `vitest list`.
    reporters: process.env.PLAIN ? ["default"] : main.test!.reporters,
  },
});
