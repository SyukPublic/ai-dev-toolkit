/** The judge's failure handling, with the session replaced by canned replies. Free, no model. */

import { beforeEach, describe, expect, test, vi } from "vitest";

const runContent = vi.hoisted(() => vi.fn());
vi.mock("../runtime/dispatch.js", () => ({ runContent }));

import { JudgeError, llmJudge } from "./llm-judge.js";

const reply = (text: string) => ({ text });
const pass = JSON.stringify({ results: [{ practice: "names the cause", passed: true, evidence: "q" }] });
// What the judge really sent: the whole verdict, without the last brace.
const unclosed = pass.slice(0, -1);

describe("llmJudge", () => {
  // Braces on purpose: vitest calls a function returned from beforeEach as its teardown.
  beforeEach(() => {
    runContent.mockReset();
  });

  test("asks once more when the reply cannot be read", async () => {
    runContent.mockResolvedValueOnce(reply(unclosed)).mockResolvedValueOnce(reply(pass));
    expect(await llmJudge("output", ["names the cause"])).toMatchObject({ score: 1, calls: 2 });
    expect(runContent).toHaveBeenCalledTimes(2);
  });

  test("gives up with a JudgeError that quotes the reply", async () => {
    runContent.mockResolvedValue(reply(unclosed));
    const error = await llmJudge("output", ["names the cause"]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JudgeError);
    expect((error as Error).message).toContain("names the cause");
    expect(error).toMatchObject({ calls: 2 });
    expect(runContent).toHaveBeenCalledTimes(2);
  });

  test("readable JSON without results[] is no verdict either", async () => {
    runContent.mockResolvedValue(reply('{"findings":[]}'));
    await expect(llmJudge("output", ["names the cause"])).rejects.toBeInstanceOf(JudgeError);
  });

  test("never asks again because it does not like the verdict", async () => {
    runContent.mockResolvedValue(reply(pass.replace("true", "false")));
    expect(await llmJudge("output", ["names the cause"])).toMatchObject({ score: 0, calls: 1 });
    expect(runContent).toHaveBeenCalledTimes(1);
  });

  test("a failed session is passed on, not retried as an unreadable reply", async () => {
    runContent.mockRejectedValue(new Error("529 Overloaded"));
    await expect(llmJudge("output", ["names the cause"])).rejects.toMatchObject({ message: "529 Overloaded", calls: 1 });
    expect(runContent).toHaveBeenCalledTimes(1);
    runContent.mockResolvedValueOnce(reply(unclosed));
    await expect(llmJudge("output", ["names the cause"])).rejects.toMatchObject({ message: "529 Overloaded", calls: 2 });
  });
});
