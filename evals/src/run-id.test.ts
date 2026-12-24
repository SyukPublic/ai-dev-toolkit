/**
 * The first test here is the load-bearing one: it runs INSIDE a vitest worker and asserts the worker
 * can see the id that `global-setup.ts` stamped in the main process. That is the assumption the whole
 * shared-run-id design rests on (default pool is `forks` on vitest 2.x, so workers inherit
 * `process.env` at spawn), and if it ever stops holding, `record.ts` silently falls back to a
 * per-worker id and `run_id` quietly becomes ungroupable again — exactly the bug this replaced.
 */

import { describe, expect, it } from "vitest";
import { runStart } from "./records/listing-evidence.js";
import {
  HANDED_ID_ENV,
  INVOCATION_ID_ENV,
  RUN_ID_ENV,
  currentInvocationId,
  currentRunId,
  newRunId,
  stampIds,
} from "./run-id.js";

describe("run id propagation", () => {
  it("is visible inside a test worker, stamped by globalSetup in the main process", () => {
    expect(process.env[RUN_ID_ENV]).toBeTruthy();
    expect(process.env[INVOCATION_ID_ENV]).toMatch(/^\d{8}T\d{6}-[0-9a-f]{16}$/);
  });

  it("currentRunId returns the environment value verbatim, so every writer agrees", () => {
    expect(currentRunId()).toBe(process.env[RUN_ID_ENV]);
    expect(currentInvocationId()).toBe(process.env[INVOCATION_ID_ENV]);
  });
});

describe("stampIds", () => {
  const stamped = (env: NodeJS.ProcessEnv) => {
    stampIds(env);
    return { run: env[RUN_ID_ENV], invocation: env[INVOCATION_ID_ENV], handed: env[HANDED_ID_ENV] };
  };

  it("gives a run its own id, and calls it by that id unless the caller has a name for it", () => {
    const plain = stamped({});
    expect(plain.run).toBe(plain.invocation);
    expect(stamped({ [RUN_ID_ENV]: "" }).run).toBeTruthy(); // set and empty is not a name
    const named = [stamped({ [RUN_ID_ENV]: "mine" }), stamped({ [RUN_ID_ENV]: "mine" })];
    expect(named.map((n) => n.run)).toEqual(["mine", "mine"]);
    expect(named[0].invocation).not.toBe(named[1].invocation);
  });

  it("takes the id it was handed, once, and never the one of the vitest it was started from", () => {
    expect(stamped({ [HANDED_ID_ENV]: "x", [INVOCATION_ID_ENV]: "outer" })).toEqual({ run: "x", invocation: "x", handed: undefined });
    expect(stamped({ [INVOCATION_ID_ENV]: "outer" }).invocation).not.toBe("outer");
  });
});

describe("newRunId", () => {
  it("is the second it was made in and 64 random bits, so the same second gives two ids", () => {
    const at = new Date("2026-08-04T19:00:28.123Z");
    expect(newRunId(at)).toMatch(/^20260804T190028-[0-9a-f]{16}$/);
    expect(newRunId(at)).not.toBe(newRunId(at));
    expect(runStart(newRunId(at))).toBe(Date.parse("2026-08-04T19:00:28Z"));
  });

  it("is lexicographically sortable, to the second", () => {
    const earlier = newRunId(new Date("2026-08-04T09:00:00Z"));
    const later = newRunId(new Date("2026-08-04T19:00:00Z"));
    expect([later, earlier].sort()).toEqual([earlier, later]);
  });
});
