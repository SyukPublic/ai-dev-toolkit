/**
 * A local stand-in for the Messages API, so that a test can run the REAL CLI without a model: it answers each
 * request from a script and keeps what the CLI sent. That is what a session is really shown, down to the text of
 * the skill list. It proves nothing about what a model would do with it.
 *
 * One server serves several sessions at once; a session is recognised by its prompt, and an agent by its task, also
 * where the CLI puts the folder of the skill that started it in front, or goes on after the prompt because an answer was empty.
 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

type Stop = "refusal" | "max_tokens" | "model_context_window_exceeded";
export type Turn = (
  /** `stop`: the reason the model stopped, in place of `end_turn`. */
  | { text: string; stop?: Stop }
  | { tools: { name: string; input: Record<string, unknown> }[] }
  /** One message of several blocks, in this order, or of none. */
  | { blocks: ({ text: string } | { thinking: string } | { name: string; input: Record<string, unknown> })[]; stop?: Stop }
  /** Refused with this HTTP status, and with this text where the CLI goes by it ("prompt is too long"). */
  | { status: number; error?: string }
  /** Never answered. */
  | { hang: true }
  /** The connection is closed without an answer. */
  | { reset: true }
  /**
   * Begins to answer with this text, then the connection breaks. The CLI asks again without a stream, which is the next
   * turn; `empty`: such a request gets an answer with nothing in it.
   */
  | { cut: string; empty?: true }
) & {
  afterMs?: number;
  /** Answers under the name of another model than the one asked for. */
  model?: string;
};

/** What the CLI sent, as far as the tests look at it. */
export interface Request {
  model: string;
  system?: unknown;
  messages: { role: string; content: unknown }[];
  tools?: { name: string }[];
  output_config?: { effort?: string };
}

export interface StubApi {
  url: string;
  requests(prompt: string): Request[];
  /** Connections that wait for an answer now. */
  waiting(): number;
  /** Every string the CLI sent for this prompt: system prompt, reminders, messages, tool results. */
  sent(prompt: string): string[];
  /** The entries of the skill list as the CLI sent them, or undefined when it sent none. */
  skillList(prompt: string): string | undefined;
  /** The names of the tools the CLI offered. */
  tools(prompt: string): string[];
  close(): Promise<void>;
}

export const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/**
 * `scripts`: prompt → the turns the "model" takes. After the last one, and for an unknown prompt, it says "ok", or what
 * `otherwise` makes of the request.
 */
export async function startStubApi(scripts: Record<string, Turn[]>, otherwise: (request: Request) => Turn = () => ({ text: "ok" })): Promise<StubApi> {
  const requests = new Map<string, Request[]>();
  const waiting = new Set<object>();
  /** Of all prompts together: a call of an agent and one that this agent makes must not have the same id. */
  let answers = 0;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      if (!/\/v1\/messages(\?|$)/.test(req.url ?? "")) {
        res.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
        return;
      }
      const body = JSON.parse(raw);
      const texts = strings(body.messages);
      const isTask = (text: string, p: string) =>
        text === p || text === `${p}\n` || (text.startsWith("Base directory for this skill: ") && text.trimEnd().endsWith(`\n\n${p}`));
      const prompt = Object.keys(scripts).find((p) => texts.some((t) => isTask(t, p))) ?? "?";
      const seen = requests.get(prompt) ?? [];
      requests.set(prompt, [...seen, body]);
      const turn: Turn = scripts[prompt]?.[seen.length] ?? otherwise(body);
      waiting.add(res);
      res.on("close", () => waiting.delete(res));
      if ("hang" in turn) return;
      if ("reset" in turn) return void res.socket?.destroy();
      if ("status" in turn) {
        const error = { type: "invalid_request_error", message: turn.error ?? "refused by the stub" };
        res.writeHead(turn.status, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error }));
        return;
      }
      if (turn.afterMs) await sleep(turn.afterMs);
      const answer = answers++;
      const blocks = "cut" in turn ? (body.stream ? [{ text: turn.cut }] : []) : "text" in turn ? [turn] : "tools" in turn ? turn.tools : turn.blocks;
      const content = blocks.map((b, i) =>
        "text" in b
          ? { type: "text", text: b.text }
          : "thinking" in b
            ? { type: "thinking", thinking: b.thinking, signature: "stub" }
            : { type: "tool_use", id: `toolu_${answer}_${i}`, ...b },
      );
      const stop_reason = content.some((b) => b.type === "tool_use") ? "tool_use" : (("stop" in turn && turn.stop) || "end_turn");
      const usage = { input_tokens: 1, output_tokens: 1 };
      const message = { id: `msg_${seen.length}`, type: "message", role: "assistant", model: turn.model ?? body.model, stop_sequence: null, usage };
      if (!body.stream && "cut" in turn && !turn.empty) {
        res.writeHead(200, { "content-type": "application/json" }).write('{"id":');
        return void setTimeout(() => res.socket?.destroy(), 100);
      }
      if (!body.stream) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...message, content, stop_reason }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("message_start", { message: { ...message, content: [], stop_reason: null } });
      content.forEach((block, index) => {
        const [empty, ...deltas] =
          "text" in block
            ? [{ type: "text", text: "" }, { type: "text_delta", text: block.text }]
            : "thinking" in block
              ? [
                  { type: "thinking", thinking: "", signature: "" },
                  { type: "thinking_delta", thinking: block.thinking },
                  { type: "signature_delta", signature: block.signature },
                ]
              : [{ ...block, input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(block.input) }];
        send("content_block_start", { index, content_block: empty });
        for (const delta of deltas) send("content_block_delta", { index, delta });
        if ("cut" in turn) return;
        send("content_block_stop", { index });
      });
      if ("cut" in turn) return void setTimeout(() => res.socket?.destroy(), 100);
      send("message_delta", { delta: { stop_reason, stop_sequence: null }, usage });
      send("message_stop", {});
      res.end();
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const sent = (prompt: string) => (requests.get(prompt) ?? []).flatMap(strings);
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests: (prompt) => requests.get(prompt) ?? [],
    waiting: () => waiting.size,
    sent,
    skillList: (prompt) =>
      sent(prompt)
        .find((s) => s.includes("The following skills are available"))
        ?.replace(/^[\s\S]*?The following skills are available[^\n]*\n+/, "")
        .replace(/\s*<\/system-reminder>[\s\S]*$/, ""),
    tools: (prompt) => [...new Set((requests.get(prompt) ?? []).flatMap((r) => (r.tools ?? []).map((t) => t.name)))],
    close: () =>
      new Promise((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
