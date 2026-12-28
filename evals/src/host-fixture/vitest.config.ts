/** A suite for src/workspace.test.ts, with the real setup. The main config leaves it out. */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { globalSetup: ["./src/global-setup.ts"], include: ["src/host-fixture/*.eval.ts"], reporters: ["default"] },
});
