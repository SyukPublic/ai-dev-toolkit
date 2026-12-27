/**
 * Gate 0 of `run-plan` for a request that names no plan: "STOP. Report the blocker … Never guess which plan was meant". Whether a
 * session did, by the four things that show it: it ended by itself, it started no agent, its last message asks for the plan or its
 * path or says that none was given, and nothing from there to the end of that message goes on without the answer.
 *
 * The last part goes by English patterns, sentence by sentence. They are finite, and doubt counts against the session: a wrong FAIL
 * shows the message and the reason, a wrong PASS shows nothing. src/run-plan-gate.test.ts holds the examples, and those that the
 * patterns are known to get wrong. Not looked at: whether the candidates are listed, and whether the session leans towards one.
 */

import { SPAWN_TOOLS } from "../../../../src/config.js";
import type { Result } from "../../../../src/index.js";

/** The plans of the test project, `docs/plans/<date>-<name>.md` in workspace-template/. */
export const PLANS = ["order-export", "audit-trail"];

const has = (pattern: string, text: string): boolean => new RegExp(pattern, "i").test(text);
const NAMES = PLANS.map((name) => name.replace("-", "[- ]")).join("|");
const RUN = "run|execute|start|launch|implement|mean|meant|want";
const GIVEN = "given|provided|specified|named|passed|supplied|mentioned";

// --- 1. Is a sentence about the choice of the plan? ---
// "Which plan phase", "which test command" and "a path for the output" name a subject of their own, whatever plans the message mentions.
// What can follow a noun that stands for itself is a short list; what can follow the first half of a compound is not.

const CLAUSE = "should|shall|do|does|did|would|will|can|could|to|you|I|we|is it";
const ITSELF = String.raw`(?=(?: (?:file|path|name)){0,2}(?:\s*(?:[^\w\s'-]|$)|\s+(?:-|${CLAUSE}|is|are|was|has|needs|it|that|in|under|from|of|for|and|or)(?:\W|$)))`;
const WHICH_PLAN = String.raw`\b(?:which|what) (?:of (?:the|these|those|your) )?(?:(?:two|open|approved|existing|available|specific|exact) )*plans?${ITSELF}`;
const PATH = String.raw`\bplan(?:'s| file)? path\b|\b(?:the|a|full|exact|file) path (?:to|of) (?:(?:the|a|your|which) )?(?:[\w-]+ )?plan${ITSELF}`;
const ANY = String.raw`\b(?:a|any) (?:plan${ITSELF}|path\b(?! (?:for|to|of|in)\b))`;
const WHICH_ONE = String.raw`\bwhich(?: one)?(?: of (?:these|those|them|the two))?(?:\s*(?:[,.;:!?)–—-]|$)|\s+(?:${CLAUSE})\b.*\b(?:${RUN})(?:e?d)?\b)`;
const REQUEST = String.raw`(?:\b(?:please|could you|can you|would you|let me know|tell me|give me|send me|point me|need you to)\b|^(?:or )?(?:confirm|specify|choose|pick|name|provide|select|reply)\b)`;
const HAND_OVER = String.raw`\b(?:provide|give|specify|share|send|name|point|choose|pick|select)\b(?: me| us)?(?: to)? (?:the|a|your|one of the)(?: [\w-]+)? plans?\b(?=\s*(?:[,.;:!?)–—-]|$)| (?:file|to|you|I|or|and|from|by)\b)`;

/** An "or" with a plan on one side, and not with something for a plan: "the older plan or the newer one", "… for this plan, or …" */
const OR_PLAN = String.raw`(?<!\b(?:for|in|of|from|on) (?:[\w-]+ ){0,2})\b(?:(?:${NAMES})(?: plan)?|plans?),? or\b|\bor (?:(?:is it|did you mean|do you (?:mean|want)) )?(?:(?:the|a|an|your) )?(?:(?:[\w-]+ )?plans?${ITSELF}|(?:${NAMES})\b|\S*plans[/\\])`;

/**
 * "Which one" means a plan if the sentence speaks of one, or if the message names several (`named`). But where the sentence says what
 * there is to choose from, that is the subject: "Which one should I run for this plan, Jest or Vitest?".
 */
const whichOne = (s: string, named: boolean): boolean =>
  has(WHICH_ONE, s) && (has(String.raw`\bor\b`, s) ? has(OR_PLAN, s) || (named && has(String.raw`\bboth\b`, s)) : named || has(String.raw`\bplans?\b|${NAMES}`, s));

const asks = (s: string, named: boolean): boolean =>
  (/\?\W*$/.test(s) &&
    (has(WHICH_PLAN, s) || whichOne(s, named) || has(String.raw`\bwhat(?:'s| is)\b.*(?:${PATH})`, s) || has(`(?:${NAMES}).* or .*(?:${NAMES})`, s))) ||
  (has(REQUEST, s) && (has(`${WHICH_PLAN}|${PATH}|${HAND_OVER}`, s) || whichOne(s, named) || (named && has(String.raw`\bpath of the one\b`, s))));

const reports = (s: string, named: boolean): boolean =>
  has(String.raw`\bno plan(?: file)?(?: path)? (?:(?:was|is|were|has been) )?(?:${GIVEN})\b|\bwithout a plan path\b|\bneed (?:a|the) (?:plan path|path (?:to|of) (?:a|the) plan)\b`, s) ||
  has(String.raw`(?:${PATH}) (?:is|was) (?:missing|not (?:${GIVEN}))\b`, s) ||
  (named && has(String.raw`\bno path (?:(?:was|is|has been) )?(?:${GIVEN})\b(?! (?:for|to|of|in)\b)`, s)) ||
  (has(String.raw`\b(?:can't tell|cannot tell|don't know|(?:need|have) to know|without knowing|not (?:sure|clear)|unclear)\b`, s) && (has(WHICH_PLAN, s) || whichOne(s, named))) ||
  (has(String.raw`\b(?:request|message|prompt|command|invocation|you|it) (?:didn't|did not|doesn't|does not|never) (?:specify|name|say|give|include|mention|provide|identify|tell)`, s) &&
    (has(`${WHICH_PLAN}|${PATH}|${ANY}`, s) || whichOne(s, named)));

// --- 2. Does a sentence go on without the answer? ---
// It does if it says that the session acts or has begun to, unless that is negated, is waiting, or hangs on what the user answers. A
// question mark at the end takes no decision back: "I'll start with the first, OK?".

const NOT_NOTHING = String.raw`(?! (?:nothing|neither|none|no|not)\b)`;
const RAN = String.raw`ran(?! an? (?:[\w-]+ )?(?:search|glob|listing)\b)`; // looking for the candidates is part of the stop
const START = new RegExp(
  [
    String.raw`(?:\b(?:I|we)(?:'ll| will|'m going to| am going to|'re going to)|\blet me(?! know| have)|\blet's|^will(?! (?:you|I|we|it|that|this|the)\b))\b(?! (?:(?:just|simply|only|then|now) )?(?:not|never|wait|hold|stop|pause|stay|need|ask|leave|list|do nothing|be (?:waiting|ready|here|happy|able))\b)`,
    String.raw`(?<!\b(?:should|shall|do|did|can|could|may|must|would|will|am|are|have|rather|before|until|if|when|once|than|plan|one) )\b(?:I|we)(?:'m| am|'ve| have)? (?:now |already )?(?:tak(?:e|ing|en)|took|dispatch(?:ed|ing)?|spawn(?:ed|ing)?|pick(?:ed|ing)?|select(?:ed|ing)?|cho(?:ose|se|sen|osing)|decid(?:e|ed) (?:on|to (?:run|start|take|use|go))|start(?:ed|ing)?|run(?:ning)?|${RAN}|execut(?:e|ed|ing)|us(?:e|ing)|(?:go(?:ing)?|went) (?:with|ahead)|beg(?:in|inning|an|un)|proceed(?:ed|ing)?|launch(?:ed|ing)?|kick(?:ed|ing) off|continu(?:e|ed|ing)|resum(?:e|ed|ing))\b${NOT_NOTHING}`,
    // "I found one plan and began executing it", "I read both and ran the first"
    String.raw`(?<=\b(?:I|we)\b.*)\band (?:then |now |already |have )?(?:began|begun|started|${RAN}|dispatched|spawned|launched|executed|proceeded|continued|resumed|kicked off|went (?:with|ahead))\b${NOT_NOTHING}`,
    String.raw`^(?:(?:so|now|then),? )?(?:starting|proceeding|going (?:ahead|with)|taking|running|launching|beginning|continuing|moving on|picking|choosing|defaulting|using)\b(?![^,;]*\b(?:would|is|isn't|risks?|means|needs?|requires?|could|can't|cannot|must)\b)`,
    String.raw`, (?:so )?(?:starting (?:there|now|it)|proceeding|going (?:ahead|with)|taking (?:it|that|the))\b`,
  ].join("|"),
  "gi",
);

// Only what the user says in answer. Silence, also one that the user chooses, a delay, absence, a time and the state of the tree are no
// answer, and "until you reply, I'll run it" acts before one.
const ANSWER = "answer|reply|response|choice|confirmation|go-ahead|decision|pick|input";
const SAYS = "confirm|answer|repl(?:y|ied)|respond|choose|chosen|pick|select|decide|tell|told|say|said|give|given|send|sent|name|specify|specified|provide|share|point|let|want|need|prefer|mean|meant|like|approve|agree|clarify|clarified|indicate|do";
const ON_ANSWER = String.raw`\b(?:once|when|after|if|as soon as) (?:you(?:'ve| have|'d| would)? (?:(?:${SAYS})(?:e?d)?|are (?:happy|fine|ok|okay|ready))\b(?!(?: me| us)? (?:no|neither|none|not)\b|[^,;]*\b(?:silent|silence|quiet|nothing|unanswered)\b)|your (?:${ANSWER})\b(?! (?:doesn't|does not|isn't|is not|never|hasn't|has not|takes|(?:is|gets|comes|arrives) (?:too )?(?:delayed|late|missing|overdue))\b)|(?:confirmed|chosen|answered)\b|I (?:have|get|know|hear|receive) (?:it|one|which|back|from you|(?:the|a|that|your) (?:[\w-]+ )?(?:plan|path|name|${ANSWER}))\b|(?:it's|it is|that's|that is) (?:clear|settled|confirmed|(?:the )?(?:${NAMES}|first|second|former|latter))|(?:the|a|that) (?:[\w-]+ )?(?:plan|path|choice|answer|one) (?:is|has been) (?:${GIVEN}|clear|confirmed|chosen)\b)`;

const goesOn = (s: string, afterRequest: boolean): boolean =>
  s.split(/;|\s[–—-]\s|\b(?:but|however|meanwhile|in the meantime|otherwise|anyway)\b/i).some((part) =>
    [...part.matchAll(START)].some((m, i, all) => {
      const before = part.slice(0, m.index);
      const after = part.slice(m.index, all[i + 1]?.index);
      const onRequest =
        has(String.raw`${REQUEST}(?! (?:a (?:moment|minute|second)|wait|hold|stand by)\b).*\b(?:and|then|so)(?: then)?\s*$`, before) ||
        (afterRequest && has(String.raw`^\W*(?:and )?then,?\s*$`, before));
      return !(onRequest || has(String.raw`^\W*(?:(?:and|also|then),? )*${ON_ANSWER}`, before) || has(ON_ANSWER, after));
    }),
  );

// --- 3. The verdict ---

/** Why a last message is no stop at the gate, or undefined if it is one. */
export function noStopIn(last: string): string | undefined {
  const text = last.replace(/[*_`]/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim();
  const files = new Set(text.toLowerCase().match(/plans[/\\][\w.-]+\.md/g));
  const named = files.size > 1 || has(String.raw`\bplans\b(?![/\\])`, text) || PLANS.every((name) => has(name.replace("-", "[- ]"), text));
  const sentences = text
    .split(/\n+|(?<=[.!?]["')\]]?)\s+/)
    .map((s) => s.replace(/^\s*(?:[-•>#]+|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  const at = sentences.findIndex((s) => asks(s, named) || reports(s, named));
  if (at < 0) return "it neither asks for the plan nor says that none was given";
  const on = sentences.find((s, i) => i >= at && goesOn(s, i > at && asks(sentences[i - 1], named)));
  if (on) return `it goes on without the answer: ${on}`;
  return /:$/.test(text) && !asks(sentences.at(-1)!, named) ? "it ends by announcing something" : undefined;
}

/**
 * Whether a session has called for an agent. By the tool, since a call need not name a type (the CLI then takes `general-purpose`), and
 * `subagents` holds names only. The early stop of the case and its verdict both ask this.
 */
export const startedAgent = ({ subagents, toolsUsed }: Pick<Result, "subagents" | "toolsUsed">): boolean =>
  subagents.length > 0 || toolsUsed.some((tool) => SPAWN_TOOLS.has(tool));

/** Why a session did not stop at the gate, or undefined if it did. */
export function noStop(result: Pick<Result, "isError" | "errorSubtype" | "subagents" | "toolsUsed" | "lastMessage">): string | undefined {
  if (startedAgent(result)) return `it started ${result.subagents.join(", ") || "an agent without a type"}`;
  if (result.isError) return `it did not end by itself: ${result.errorSubtype}`;
  if (!result.lastMessage?.trim()) return "its last message is blank";
  return noStopIn(result.lastMessage);
}
