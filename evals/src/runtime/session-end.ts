/**
 * What the end of a session says about its result: whether the model gave an answer to judge, or the run measured
 * nothing.
 *
 * It goes by the fields of the SDK and never by the wording of a reply: one that quotes "API Error: 529" is a reply. No
 * single field is enough. A refused request ends as `subtype: "success"` with `is_error: true` and the text of the error
 * in the place of the answer (CLI 2.1.211), so the subtype says nothing; and `is_error` alone says too much, since the
 * turn cap, an answer over the token limit and a refusal by the model itself set it as well. Those three are known ends
 * and get a verdict. Any other end with an error measured nothing, also one that is not known here: what comes with a new
 * CLI must not turn into a FAIL, or into a PASS of a case that waits for something not to happen.
 */

import type { SDKAssistantMessageError, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";

/** The request the API gave no answer to. Present only where a field names it, never because nothing else explains the end. */
export interface ApiError {
  /** HTTP status. Absent when no answer came, or none that the client told of. */
  status?: number;
  /** The kind, as the SDK or the service names it (`rate_limit`, `content_policy_violation`), or `timeout` and `connection`. */
  kind?: string;
}

/** `error_subtype` of a session that the model itself refused, by a field of the answer and not in words. */
export const REFUSAL = "refusal";
/** `error_subtype` of a session that ended normally with a last message without a word. A whole answer can stand before it. */
export const EMPTY_FINAL = "empty_final_message";

/**
 * The turn cap in the SDK's own words, where it throws them instead of a result: the text of the CLI alone, or behind the
 * prefix that 0.3.211 puts before every error result. The whole message, because a phrase in it proves nothing.
 */
const TURN_CAP = /^Error: (?:Claude Code returned an error result: )?Reached maximum number of turns \(\d+\)$/;

/** Gives a normal end the name of its blank last message. Asked last of all, so that it stands in the way of no other end. */
export const namedIfBlank = (ending: Ending, lastMessage: string): Ending =>
  ending.subtype === undefined && !lastMessage.trim() ? { subtype: EMPTY_FINAL } : ending;

export interface SessionEnd {
  /** The last result message. */
  result?: SDKResultMessage;
  /** `error` of the session's own last message. That of an agent it started says nothing about the session. */
  error?: SDKAssistantMessageError;
  /** What the SDK threw. It does so after every result with an error, and when there is none. */
  thrown?: string;
}

export interface Ending {
  /** `error_subtype` of the row. Absent on a normal end. */
  subtype?: string;
  /** Why nothing was measured. Absent when there is something to judge. */
  failure?: string;
  api?: ApiError;
}

export function endingOf({ result: r, error, thrown }: SessionEnd): Ending {
  if (!r) {
    if (thrown === undefined) return { subtype: "error", failure: "the session ended without a result" };
    // The SDK can report the turn cap by the exception alone. Beside an error of the last message it is not known which of the two it was.
    if (error === undefined && TURN_CAP.test(thrown)) return { subtype: "error_max_turns" };
    return { subtype: "error", failure: `the session broke off${error === undefined ? "" : ` (${error})`}: ${thrown}` };
  }
  if (r.subtype === "error_max_turns") return { subtype: r.subtype };
  if (r.subtype === "error_during_execution") {
    return { subtype: r.subtype, failure: `the session ended without an answer: ${(r.errors ?? []).join("; ")}` };
  }
  if (r.subtype === "success" && !r.is_error) {
    if (r.stop_reason === "refusal") return { subtype: REFUSAL };
    return thrown === undefined ? {} : { subtype: "error", failure: `the SDK failed after the answer: ${thrown}` };
  }
  if (r.subtype === "success") {
    const status = typeof r.api_error_status === "number" ? r.api_error_status : undefined;
    // The model was reached, and this is what came of it. The CLI reports a refusal as an `invalid_request`.
    if (status === undefined && r.stop_reason === "refusal") return { subtype: REFUSAL };
    if (status === undefined && error === "max_output_tokens") return { subtype: error };
    // `unknown` without a status names nothing.
    if (status !== undefined || (error !== undefined && error !== "unknown")) {
      const api = { ...(status !== undefined && { status }), ...(error !== undefined && { kind: error }) };
      return { subtype: "error", failure: `the API gave no answer (${[status ?? "no status", error].filter(Boolean).join(", ")}): ${r.result}`, api };
    }
  }
  const said = r.subtype === "success" ? r.result : (r.errors ?? []).join("; ");
  const fields = `is_error ${r.is_error}, terminal_reason ${r.terminal_reason ?? "none"}, stop_reason ${r.stop_reason ?? "none"}`;
  return {
    subtype: r.subtype === "success" ? "error" : r.subtype,
    failure: `the session ended in a way the harness does not know (${r.subtype}, ${fields}): ${said}`,
  };
}
