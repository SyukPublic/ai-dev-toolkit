/**
 * A local stand-in for the Messages API, so that a test can run the REAL CLI without a model: it answers each
 * request from a script and keeps what the CLI sent. That is what a session is really shown, down to the text of
 * the skill list. It proves nothing about what a model would do with it.
 *
 * One server serves several sessions at once; a session is recognised by its prompt.
 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type Turn = { text: string } | { tools: { name: string; input: Record<string, unknown> }[] };

export interface StubApi {
  url: string;
  /** Every string the CLI sent for this prompt: system prompt, reminders, messages, tool results. */
  sent(prompt: string): string[];
  /** The entries of the skill list as the CLI sent them, or undefined when it sent none. */
  skillList(prompt: string): string | undefined;
  /** The names of the tools the CLI offered. */
  tools(prompt: string): string[];
  close(): Promise<void>;
}

const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/** `scripts`: prompt → the turns the "model" takes. After the last one, and for an unknown prompt, it says "ok". */
export async function startStubApi(scripts: Record<string, Turn[]>): Promise<StubApi> {
  const requests = new Map<string, { tools?: { name: string }[] }[]>();
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      if (!/\/v1\/messages(\?|$)/.test(req.url ?? "")) {
        res.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
        return;
      }
      const body = JSON.parse(raw);
      const texts = strings(body.messages);
      const prompt = Object.keys(scripts).find((p) => texts.includes(p)) ?? "?";
      const seen = requests.get(prompt) ?? [];
      requests.set(prompt, [...seen, body]);
      const turn = scripts[prompt]?.[seen.length] ?? { text: "ok" };
      const content =
        "text" in turn
          ? [{ type: "text", text: turn.text }]
          : turn.tools.map((t, i) => ({ type: "tool_use", id: `toolu_${seen.length}_${i}`, ...t }));
      const stop_reason = "text" in turn ? "end_turn" : "tool_use";
      const usage = { input_tokens: 1, output_tokens: 1 };
      const message = { id: `msg_${seen.length}`, type: "message", role: "assistant", model: body.model, stop_sequence: null, usage };
      if (!body.stream) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...message, content, stop_reason }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("message_start", { message: { ...message, content: [], stop_reason: null } });
      content.forEach((block, index) => {
        const isText = block.type === "text";
        send("content_block_start", { index, content_block: isText ? { type: "text", text: "" } : { ...block, input: {} } });
        send("content_block_delta", {
          index,
          delta: isText
            ? { type: "text_delta", text: (block as { text: string }).text }
            : { type: "input_json_delta", partial_json: JSON.stringify((block as { input: object }).input) },
        });
        send("content_block_stop", { index });
      });
      send("message_delta", { delta: { stop_reason, stop_sequence: null }, usage });
      send("message_stop", {});
      res.end();
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const sent = (prompt: string) => (requests.get(prompt) ?? []).flatMap(strings);
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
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
