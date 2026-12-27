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

  test("a judge that the API refused gave no verdict, whatever its text looks like, and is asked as often as before", async () => {
    const measurementError = "the API gave no answer (529, server_error)";
    runContent.mockResolvedValue({ ...reply(`${pass} API Error: 529`), measurementError });
    const error = await llmJudge("output", ["names the cause"]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JudgeError);
    expect(error).toMatchObject({ message: `the judge gave no answer: ${measurementError}`, calls: 2 });
    // One that broke off without a word used to come as an exception, and was not asked again.
    runContent.mockReset().mockResolvedValue({ ...reply(""), measurementError: "the session broke off" });
    await expect(llmJudge("output", ["names the cause"])).rejects.toMatchObject({ message: "the judge gave no answer: the session broke off", calls: 1 });
  });

  // `errorSubtype: "refusal"` is a field of the answer. What the judge had written before it may well be a whole verdict.
  test.each([["PASS", pass], ["FAIL", pass.replace("true", "false")], ["no JSON", "I can't help with that."], ["nothing", ""]])(
    "a judge that refused gave no verdict, with %s in its text",
    async (_, text) => {
      runContent.mockResolvedValue({ ...reply(text), isError: true, errorSubtype: "refusal" });
      const error = await llmJudge("output", ["names the cause"]).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(JudgeError);
      expect(error).toMatchObject({ message: `the judge refused: ${text || "without a word"}`, calls: 2 });
      expect(runContent).toHaveBeenCalledTimes(2);
    },
  );

  test("after a refusal the verdict is that of the second attempt, whatever the first one looked like", async () => {
    for (const passed of [true, false]) {
      const verdict = (yes: boolean) => pass.replace("true", String(yes));
      runContent.mockReset().mockResolvedValueOnce({ ...reply(verdict(!passed)), errorSubtype: "refusal" }).mockResolvedValueOnce(reply(verdict(passed)));
      expect(await llmJudge("output", ["names the cause"])).toMatchObject({ score: passed ? 1 : 0, calls: 2 });
    }
  });

  // The CLI's sentence on the limit used to stand in the text and in the message; now the end is named instead.
  test.each([["max_output_tokens", ""], ["max_output_tokens", unclosed], ["empty_final_message", ""]])("a judge that ended at %s without a verdict is asked again, and the error names the end", async (errorSubtype, text) => {
    runContent.mockResolvedValue({ ...reply(text), errorSubtype });
    const error = await llmJudge("output", ["names the cause"]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JudgeError);
    expect(error).toMatchObject({ message: expect.stringMatching(new RegExp(`^judge returned .*\\(${errorSubtype}\\)$`)), calls: 2 });
    runContent.mockReset().mockResolvedValue({ ...reply(pass), errorSubtype }); // a whole verdict before the cut is one, as ever
    expect(await llmJudge("output", ["names the cause"])).toMatchObject({ score: 1, calls: 1 });
  });

  test("a failed session is passed on, not retried as an unreadable reply", async () => {
    runContent.mockRejectedValue(new Error("529 Overloaded"));
    await expect(llmJudge("output", ["names the cause"])).rejects.toMatchObject({ message: "529 Overloaded", calls: 1 });
    expect(runContent).toHaveBeenCalledTimes(1);
    runContent.mockResolvedValueOnce(reply(unclosed));
    await expect(llmJudge("output", ["names the cause"])).rejects.toMatchObject({ message: "529 Overloaded", calls: 2 });
  });
});
