/** Suites for src/ledgers.test.ts, with the real setup and the real reporters. The main config leaves them out. */
import { defineConfig } from "vitest/config";
import ActivationReporter from "../activation-reporter.js";
import TrendReporter from "../trend-reporter.js";

export default defineConfig({
  test: {
    globalSetup: ["./src/global-setup.ts"],
    include: ["src/ledger-fixture/*.eval.ts"],
    reporters: ["default", new TrendReporter(), new ActivationReporter()],
  },
});
