/**
 * Direct OpenAI-compatible runtime for the CONTENT tier (skillTask). Talks to OpenRouter (or any
 * OpenAI-compatible gateway) with a plain chat.completions call — DeepSeek and other non-Anthropic
 * models work natively here, no Anthropic Skin and no translating proxy.
 *
 * This mirrors reviewer-core/src/llm/openrouter.ts (same OpenAI-SDK-against-OpenRouter pattern) but
 * returns free text instead of structured JSON, which is what the skill-quality judge scores.
 *
 * It has NO tools, subagents, or skills — so it only fits content-only cases. agentTask and
 * workflowTask stay on the Claude Agent SDK (run-claude.ts), which is the only runtime that
 * produces the subagent/skill/file-read trace those tiers assert on.
 */

import OpenAI from "openai";
import { EVAL_MODEL } from "../config.js";
import type { Result, RunOptions } from "./run-claude.js";
import { EMPTY_FINAL, REFUSAL, namedIfBlank, type ApiError, type Ending } from "./session-end.js";

const BASE_URL = (process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/$/, "");

/** What OpenRouter adds to the types of the OpenAI client. */
interface ServiceError {
  code?: number | string;
  message?: string;
  metadata?: { error_type?: string };
}
type Completion = OpenAI.Chat.Completions.ChatCompletion & { error?: ServiceError };
type Choice = Completion["choices"][number] & { error?: ServiceError; native_finish_reason?: string | null };

/**
 * An error of the service, as an HTTP status or inside a 200. `metadata.error_type` says who declined: `refusal` is the
 * model, reported as an error in place of an answer; `content_policy_violation` is a filter outside the model. A refusal
 * comes as 403, or inside a 200 with no code at all. Any other code that is there, of whatever type, contradicts it, and
 * it is not known what happened. A code is compared as it is and never converted: "403abc" is not 403.
 */
function failed(status: unknown, error: ServiceError | undefined, message: string, otherwise?: string): Ending {
  const kind = error?.metadata?.error_type ?? otherwise;
  if (kind === REFUSAL && (status === undefined || status === 403 || status === "403")) return { subtype: REFUSAL };
  const api: ApiError = { ...(typeof status === "number" && { status }), ...(kind !== undefined && { kind }) };
  return { subtype: "error", failure: `the API gave no answer (${[status === undefined ? "no status" : JSON.stringify(status), kind].filter(Boolean).join(", ")}): ${message}`, api };
}

/** What the client threw instead of an answer. Only its own errors are proof that the service was the cause. */
function endingOfError(err: unknown): Ending {
  const message = err instanceof Error ? err.message : String(err);
  if (!(err instanceof OpenAI.APIError)) return { subtype: "error", failure: `the request broke off: ${message}` };
  const lost = err instanceof OpenAI.APIConnectionTimeoutError ? "timeout" : err instanceof OpenAI.APIConnectionError ? "connection" : undefined;
  return failed(err.status, err.error as ServiceError | undefined, message, lost);
}

/** What an HTTP 200 holds: an answer, or one of the ways not to give one. */
function endingOfAnswer(res: Completion): Ending {
  const choice = res.choices?.[0] as Choice | undefined;
  const broken = choice?.error ?? res.error;
  if (broken || (choice?.finish_reason as string) === "error") {
    return failed(broken?.code, broken, broken?.message ?? "the service names no reason", "provider_error");
  }
  if (!choice) return { subtype: "error", failure: "the service returned no choices, and no reason" };
  // `message.refusal` is written by the model; it comes with `finish_reason: "content_filter"`, which by itself does not say
  // who held the answer back.
  if (choice.message?.refusal?.trim()) return { subtype: REFUSAL };
  const native = choice.native_finish_reason;
  if (choice.finish_reason === "content_filter") {
    return { subtype: "error", failure: `a content filter held the answer back (${native ?? "no word of the provider"})`, api: { kind: "content_filter" } };
  }
  // The raw word of one provider, which no contract explains: it proves no refusal, and an ordinary end does not go with it.
  if (native === REFUSAL) {
    return { subtype: "error", failure: `the signs of the end contradict each other (finish_reason ${choice.finish_reason}, native_finish_reason ${native})` };
  }
  // After every sign that names a cause. A broken answer names none, not even a cut one: the limit is that of a message.
  const message: unknown = choice.message;
  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return { subtype: "error", failure: "the service returned a choice without a message" };
  }
  return choice.finish_reason === "length" ? { subtype: "max_output_tokens" } : {};
}

/** Run one content-only turn against an OpenAI-compatible endpoint and shape it as a Result. */
export async function runOpenRouter(prompt: string, opts: RunOptions = {}): Promise<Result> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("EVAL_BACKEND=openrouter but OPENROUTER_API_KEY is not set");

  // Match run-claude's no-tools contract so the injected artifact behaves the same in both runtimes.
  const directive =
    "\n\nYou have NO tools available in this session. Do not attempt any tool calls. " +
    "Answer directly and completely from the information given in the prompt.";
  const system = (opts.systemPrompt ?? "") + directive;

  const client = new OpenAI({ apiKey: key, baseURL: BASE_URL, timeout: 90_000, maxRetries: 2 });

  const model = opts.model ?? EVAL_MODEL;
  const started = Date.now();
  let text = "";
  // Of all attempts made here, as far as the service reports them. What the client's own retries cost, nobody says.
  let inputTokens = 0;
  let outputTokens = 0;
  let ending: Ending = {};
  // Reasoning models (e.g. google/gemini-2.5-flash) intermittently return HTTP 200 with an EMPTY
  // content field (0 completion tokens), or occasionally no choices at all — a provider-side hiccup
  // the OpenAI client's maxRetries does NOT cover (it only retries transport/HTTP errors, not a
  // 200-with-empty-body). Retry a few times so a transient blank doesn't score the case 0/6. Kept
  // at temperature 0 for reproducibility — OpenRouter's backend routing varies between attempts, so
  // a retry commonly lands on a healthy replica even without sampling. A blank that survives every
  // attempt is returned as it is and has its name: a FAIL without a judge, and nobody is blamed.
  const MAX_EMPTY_RETRIES = 3;
  for (let attempt = 1; attempt <= MAX_EMPTY_RETRIES; attempt++) {
    let res: Completion;
    try {
      res = await client.chat.completions.create({
        model,
        temperature: 0,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
      });
    } catch (err) {
      ending = endingOfError(err);
      text = err instanceof Error ? err.message : String(err);
      break;
    }
    const message = res.choices?.[0]?.message;
    text = message?.content ?? "";
    inputTokens += res.usage?.prompt_tokens ?? 0;
    outputTokens += res.usage?.completion_tokens ?? 0;
    ending = endingOfAnswer(res);
    if (ending.subtype === REFUSAL) text ||= message?.refusal ?? ""; // an answer of the model, and not a blank to ask again about
    if (text.trim() || ending.subtype === REFUSAL || attempt === MAX_EMPTY_RETRIES) break;
    await new Promise((resolve) => setTimeout(resolve, 500 * attempt)); // brief backoff, then retry
  }
  const silent = !text.trim();
  // Only now: put in before, the reason would look like an answer and end the loop.
  text ||= ending.failure ?? "";
  ending = namedIfBlank(ending, text);

  return {
    text,
    toolsUsed: [],
    subagents: [],
    skillsAttempted: [],
    skillsLoaded: [],
    skillsFailed: [],
    skillFilesRead: [],
    filesRead: [],
    numTurns: 1,
    // An answer cut at the token limit is an answer here, as it always was; it only gets its name.
    isError: ending.subtype !== undefined && ending.subtype !== "max_output_tokens" && ending.subtype !== EMPTY_FINAL,
    errorSubtype: ending.subtype,
    silent,
    measurementError: ending.failure,
    apiError: ending.api,
    model,
    metrics: { durationMs: Date.now() - started, inputTokens, outputTokens, toolCallCount: 0 },
  };
}
