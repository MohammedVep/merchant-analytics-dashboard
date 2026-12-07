import { z } from "zod";
import type { AskEvent } from "./agent";
import { DATASET_COVERAGE, DATASET_NAME, loadOrders } from "./data";
import { addDays, DateRangeError, REFERENCE_DATE, REFERENCE_YESTERDAY } from "./dates";
import { METRICS, runMetric, type MetricName, type MetricResult } from "./metrics";

/**
 * Streaming merchant chat over OpenRouter (OpenAI-compatible Chat Completions).
 *
 * Every question makes AT MOST ONE tool call:
 *   1. First request: tools offered, `parallel_tool_calls: false`.
 *   2. If the model asks for a tool, only the first call is run. Any extra
 *      calls are dropped and reported as tool_error events.
 *   3. Second request: the tool result goes back with `tool_choice: "none"`,
 *      so the model can only write the answer, which streams as text_delta events.
 */

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

/** Merchant-facing tools → the metric function each one runs. */
export const CHAT_TOOLS = {
  customer_returns: {
    metric: "returns",
    group: "Customer returns",
    description:
      "Customer returns: how many items customers sent back, and how many units, from start_date to end_date. Gives back two numbers: returned items and units returned. A return counts on the day it came back, not the day it was ordered. Use for \"how are returns doing\" or \"how many jackets came back last week\" when the merchant wants a total.",
  },
  customer_returns_by_reason: {
    metric: "returns_by_reason",
    group: "Customer returns",
    description:
      "Customer returns by reason: returned items grouped by why they came back (sizing, damaged and so on), with dollars refunded for each reason, from start_date to end_date by return date. Use for \"why are things coming back\" or \"is it a sizing thing\".",
  },
  customer_returned_items: {
    metric: "returned_items",
    group: "Customer returns",
    description:
      "Customer returned items: a list of every item sent back from start_date to end_date by return date, with product, variant, order date, reason and refund. Use for \"which jackets came back\", \"most returned\" or returns by product.",
  },
  customer_sales: {
    metric: "net_sales",
    group: "Customer sales",
    description:
      "Customer sales: gives back net sales in dollars from start_date to end_date: what customers paid for orders placed in that period, minus refunds for items sent back in that period. Also gives back both parts (total sales and refunds). This is the whole store's sales and cannot be filtered to one product or category. Use for \"how were sales over back to school\" or \"revenue last month\".",
  },
  loyalty_rates: {
    metric: "customer_mix",
    group: "Loyalty rates",
    description:
      "Loyalty rates: for orders placed from start_date to end_date, gives back how many orders came from first-time customers, how many came from repeat (loyal) customers, and the loyalty rate (repeat orders ÷ all orders). It counts orders, not people. Use for \"are loyal customers coming back\" or \"are repeat customers growing\". It cannot say who ordered twice, 4 times and so on.",
  },
} as const satisfies Record<string, { metric: MetricName; group: string; description: string }>;

export type ChatToolName = keyof typeof CHAT_TOOLS;
export const CHAT_TOOL_NAMES = Object.keys(CHAT_TOOLS) as ChatToolName[];

/** A set of tools for one chat: each tool runs one metric function. */
export type ChartType = "bar" | "line" | "card" | "table";
export interface ToolDef {
  metric: MetricName;
  description: string;
  group?: string;
  chart?: ChartType;
}
export interface ToolSet {
  tools: Record<string, ToolDef>;
  systemPrompt: () => string;
}

/** OpenAI-format tool definitions sent to OpenRouter. */
export function toOpenRouterTools(tools: Record<string, ToolDef>) {
  return Object.keys(tools).map((name) => toolDefinition(name, tools[name]));
}

function toolDefinition(name: string, def: ToolDef) {
  return {
  type: "function" as const,
  function: {
    name,
    description: `${def.description} Both dates are inclusive, exact calendar dates (YYYY-MM-DD).`,
    strict: true,
    parameters: {
      type: "object",
      properties: {
        start_date: { type: "string", description: "First day to include, YYYY-MM-DD." },
        end_date: { type: "string", description: "Last day to include, YYYY-MM-DD." },
      },
      required: ["start_date", "end_date"],
      additionalProperties: false,
    },
  },
  };
}

export const OPENROUTER_TOOLS = toOpenRouterTools(CHAT_TOOLS);

const ToolInput = z.object({ start_date: z.string(), end_date: z.string() }).strict();

/** The store's real products, so the model can say when a product (e.g. backpacks) is not in the data. */
export function catalog(): string {
  const byCategory = new Map<string, Set<string>>();
  for (const o of loadOrders()) {
    if (!byCategory.has(o.productCategory)) byCategory.set(o.productCategory, new Set());
    byCategory.get(o.productCategory)!.add(o.productTitle);
  }
  return [...byCategory].map(([c, ps]) => `${c}: ${[...ps].join(", ")}`).join("; ");
}

export function systemPrompt(): string {
  return `You help a store owner understand their customers, using only the store's data: "${DATASET_NAME}" (orders and returns from ${DATASET_COVERAGE.start} to ${DATASET_COVERAGE.end}).
Products in the data by category: ${catalog()}.

Tools come in three groups: customer returns, customer sales and loyalty rates.

Rules:
- Make exactly ONE tool call per question, with one exact start_date and end_date. Pick the single tool and the single date range that best answer it. Never call two tools and never call the same tool twice. If the question needs two periods or two metrics, answer the part one call can cover, then say the merchant can ask a follow-up for the rest.
- If no tool fits (for example ad spend or ROAS), make no call and say the data cannot answer it.
- Every number you state must come from the tool result. Never estimate or invent numbers.
- Turn the merchant's words into exact dates by counting back from the fixed reference date, ${REFERENCE_DATE}. Treat it as today: relative ranges run from y days before it to the day before it (${REFERENCE_YESTERDAY}) and never include ${REFERENCE_DATE} itself:
  - "Yesterday" = ${REFERENCE_YESTERDAY}.
  - "Last week" = ${addDays(REFERENCE_DATE, -7)} through ${REFERENCE_YESTERDAY} (7 days before the reference date to the day before it).
  - "Last X days" = the reference date minus X days through ${REFERENCE_YESTERDAY}.
  - "This month" = ${REFERENCE_DATE.slice(0, 8)}01 through ${REFERENCE_YESTERDAY}.
  - "Last month" = the 1st through the last day of the month before the reference date's month.
  - A named month = its 1st through its last day, in 2025 unless stated.
  - "Back to school" season = 2025-07-15 through 2025-09-06.
  - "Halloween" season = 2025-10-01 through 2025-10-31.
  - "Back to school and Halloween" together = 2025-07-01 through 2025-10-31.
- Sales count orders by the day they were placed. Returns count by the day they came back; say so when you mention returns.
- Customer sales is for the whole store. If the merchant asks about one product or category (for example backpacks), still make the one call for the dates, then say plainly that the number is store-wide. If that product is not in the list above, say the store's data has no sales of it.
- If a range goes outside ${DATASET_COVERAGE.start} to ${DATASET_COVERAGE.end}, say the data has nothing there.

Reply in plain words a store owner uses, in 2-5 short sentences: the exact dates you used, the headline numbers, and one thing to act on for the upcoming back to school or Halloween season when it fits.`;
}

export function userMessage(question: string, today: string): string {
  // `today` is the reference date; ranges end the day before it.
  const yesterday = addDays(today, -1);
  return `Reference date (count back from it): ${today}. Yesterday = ${yesterday}. Last week = ${addDays(today, -7)} to ${yesterday}. This month = ${yesterday.slice(0, 8)}01 to ${yesterday}.\n\nQuestion: ${question}`;
}

/** Extra fields sent to the model only (the card uses the plain MetricResult). */
function forModel(result: MetricResult): unknown {
  if (result.kind === "timeseries") {
    const nonZero = result.points.filter((p) => p.value !== 0);
    return { ...result, points: nonZero, total: Math.round(result.points.reduce((a, p) => a + p.value, 0) * 100) / 100, note: "Days not listed in points are 0." };
  }
  if (result.metric === "customer_mix" && result.kind === "breakdown") {
    const total = result.rows.reduce((a, r) => a + r.value, 0);
    const repeat = result.rows.find((r) => r.label.startsWith("Repeat"))?.value ?? 0;
    return { ...result, loyaltyRate: total === 0 ? null : Math.round((repeat / total) * 1000) / 10, loyaltyRateUnit: "% of orders from repeat customers" };
  }
  return result;
}

export class OpenRouterError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

interface ToolCallDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}
interface StreamChunk {
  choices?: { delta?: { content?: string | null; tool_calls?: ToolCallDelta[] }; finish_reason?: string | null }[];
  error?: { message?: string; code?: number | string };
}
interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** Parses an OpenRouter SSE stream: yields text deltas, returns the assembled tool calls. */
export async function* readStream(body: ReadableStream<Uint8Array>): AsyncGenerator<string, ToolCall[]> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const calls: ToolCall[] = [];
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      // Blank lines separate events; ": OPENROUTER PROCESSING" is a keep-alive comment.
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return calls;
      let chunk: StreamChunk;
      try {
        chunk = JSON.parse(data) as StreamChunk;
      } catch {
        continue;
      }
      if (chunk.error) throw new OpenRouterError(chunk.error.message ?? "OpenRouter stream error", typeof chunk.error.code === "number" ? chunk.error.code : undefined);
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) yield delta.content;
      for (const tc of delta?.tool_calls ?? []) {
        const i = tc.index ?? 0;
        calls[i] ??= { id: "", name: "", arguments: "" };
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].name += tc.function.name;
        if (tc.function?.arguments) calls[i].arguments += tc.function.arguments;
      }
    }
    if (done) return calls;
  }
}

export interface ChatOptions {
  apiKey?: string;
  model?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export const MERCHANT_CHAT: ToolSet = { tools: CHAT_TOOLS, systemPrompt };

/** Streams one merchant question through OpenRouter with at most one metric tool call. */
export function chat(question: string, today: string, opts: ChatOptions = {}): AsyncGenerator<AskEvent> {
  return runOneToolChat(question, today, MERCHANT_CHAT, opts);
}

/** The shared loop: one question, at most one tool call, streamed answer. */
export async function* runOneToolChat(question: string, today: string, toolset: ToolSet, opts: ChatOptions = {}): AsyncGenerator<AskEvent> {
  const apiKey = opts.apiKey ?? process.env.OPENROUTER_API_KEY;
  const model = opts.model ?? process.env.OPENROUTER_MODEL;
  if (!apiKey) throw new OpenRouterError("OPENROUTER_API_KEY is not set in .env.");
  if (!model) throw new OpenRouterError("OPENROUTER_MODEL is not set in .env.");
  const doFetch = opts.fetchImpl ?? fetch;
  const openRouterTools = toOpenRouterTools(toolset.tools);

  const messages: unknown[] = [
    { role: "system", content: toolset.systemPrompt() },
    { role: "user", content: userMessage(question, today) },
  ];

  async function request(toolChoice: "auto" | "none") {
    const res = await doFetch(OPENROUTER_URL, {
      method: "POST",
      signal: opts.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "Merchant Analytics Dashboard",
      },
      body: JSON.stringify({ model, messages, tools: openRouterTools, tool_choice: toolChoice, parallel_tool_calls: false, stream: true }),
    });
    if (!res.ok || !res.body) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new OpenRouterError(body.error?.message ?? `OpenRouter request failed (${res.status})`, res.status);
    }
    return res.body;
  }

  // Turn 1: the model picks one tool and one date range (or answers directly).
  yield { type: "status", message: "Choosing one metric and date range…" };
  const first = readStream(await request("auto"));
  let preamble = "";
  let step = await first.next();
  while (!step.done) {
    preamble += step.value;
    step = await first.next();
  }
  const calls = step.value.filter((c) => c.name);

  if (calls.length === 0) {
    const text = preamble.trim();
    if (text) {
      yield { type: "text_delta", text };
      yield { type: "answer", text };
    } else yield { type: "error", error: "The model returned no answer." };
    return;
  }

  const [call, ...extra] = calls;
  for (const e of extra) yield { type: "tool_error", id: e.id || `extra-${e.name}`, metric: e.name, error: "Skipped: only one tool call is allowed per question." };

  // Run the one tool call.
  let toolContent: string;
  const tool = call.name;
  const def: ToolDef | undefined = Object.prototype.hasOwnProperty.call(toolset.tools, call.name) ? toolset.tools[call.name] : undefined;
  const parsed = ToolInput.safeParse(safeJson(call.arguments));
  if (!def || !parsed.success) {
    toolContent = `Error: ${!def ? `Unknown tool ${call.name}.` : "Input must be {start_date, end_date}."}`;
    yield { type: "tool_error", id: call.id, metric: call.name, error: toolContent.slice(7) };
  } else {
    const { start_date, end_date } = parsed.data;
    yield { type: "tool_call", id: call.id, metric: def.metric, tool, chart: def.chart, label: METRICS[def.metric].label, startDate: start_date, endDate: end_date };
    try {
      const result = runMetric(def.metric, start_date, end_date);
      yield { type: "tool_result", id: call.id, result, chart: def.chart };
      toolContent = JSON.stringify(forModel(result));
    } catch (err) {
      const error = err instanceof DateRangeError ? err.message : "Metric function failed.";
      yield { type: "tool_error", id: call.id, metric: def.metric, error };
      toolContent = `Error: ${error}`;
    }
  }

  // Turn 2: tool result goes back; tool_choice "none" means no second call is possible.
  messages.push({
    role: "assistant",
    content: preamble || null,
    tool_calls: [{ id: call.id, type: "function", function: { name: call.name, arguments: call.arguments || "{}" } }],
  });
  messages.push({ role: "tool", tool_call_id: call.id, content: toolContent });

  yield { type: "status", message: "Writing the answer…" };
  const second = readStream(await request("none"));
  let text = "";
  let s = await second.next();
  while (!s.done) {
    text += s.value;
    yield { type: "text_delta", text: s.value };
    s = await second.next();
  }
  if (text.trim()) yield { type: "answer", text: text.trim() };
  else yield { type: "error", error: "The model returned no answer after the tool call." };
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s || "{}");
  } catch {
    return null;
  }
}
