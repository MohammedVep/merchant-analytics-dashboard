import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskEvent } from "../src/lib/agent";
import { chat, CHAT_TOOLS, OPENROUTER_TOOLS, systemPrompt } from "../src/lib/chat";

/** Builds an OpenRouter-style SSE response from chunk objects. */
function sse(chunks: unknown[]): Response {
  const text = [": OPENROUTER PROCESSING", ...chunks.map((c) => `data: ${JSON.stringify(c)}`), "data: [DONE]", ""].join("\n\n");
  return new Response(new TextEncoder().encode(text), { status: 200, headers: { "Content-Type": "text/event-stream" } });
}
const toolCallChunks = (calls: { id: string; name: string; args: string }[]) =>
  calls.flatMap((c, index) => [
    { choices: [{ delta: { tool_calls: [{ index, id: c.id, type: "function", function: { name: c.name, arguments: "" } }] } }] },
    // Arguments arrive in fragments.
    { choices: [{ delta: { tool_calls: [{ index, function: { arguments: c.args.slice(0, 10) } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index, function: { arguments: c.args.slice(10) } }] } }] },
  ]);
const textChunks = (...parts: string[]) => parts.map((content) => ({ choices: [{ delta: { content } }] }));

/** Fake fetch: answers each request in turn and records the bodies sent. */
function fakeOpenRouter(responses: Response[]) {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const r = responses.shift();
    if (!r) throw new Error("unexpected extra request");
    return r;
  }) as typeof fetch;
  return { fetchImpl, bodies };
}

async function collect(gen: AsyncGenerator<AskEvent>) {
  const events: AskEvent[] = [];
  for await (const e of gen) events.push(e);
  return events;
}

const opts = (fetchImpl: typeof fetch) => ({ apiKey: "test-key", model: "test/model", fetchImpl });

test("tool groups map to the requested metric functions", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(CHAT_TOOLS).map(([k, v]) => [k, v.metric])),
    {
      customer_returns: "returns",
      customer_returns_by_reason: "returns_by_reason",
      customer_returned_items: "returned_items",
      customer_sales: "net_sales",
      loyalty_rates: "customer_mix",
    },
  );
  for (const t of OPENROUTER_TOOLS) assert.deepEqual(t.function.parameters.required, ["start_date", "end_date"]);
});

test("system prompt has the season dates, the one-call rule and the real catalog", () => {
  const p = systemPrompt();
  assert.match(p, /exactly ONE tool call/);
  assert.match(p, /2025-07-15 through 2025-09-06/);
  assert.match(p, /2025-07-01 through 2025-10-31/);
  assert.match(p, /Alpine Down Parka/);
  const catalogLine = p.split("\n").find((l) => l.startsWith("Products in the data"))!;
  assert.doesNotMatch(catalogLine, /backpack/i);
});

test("back to school net sales: one call, real numbers, streamed answer", async () => {
  const { fetchImpl, bodies } = fakeOpenRouter([
    sse(toolCallChunks([{ id: "call_1", name: "customer_sales", args: '{"start_date":"2025-07-15","end_date":"2025-09-06"}' }])),
    sse(textChunks("Store-wide net sales ", "for 2025-07-15 to 2025-09-06.")),
  ]);
  const events = await collect(chat("How are sales of backpacks over back to school?", "2025-10-27", opts(fetchImpl)));

  const calls = events.filter((e) => e.type === "tool_call");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { type: "tool_call", id: "call_1", metric: "net_sales", tool: "customer_sales", chart: undefined, label: "Net sales", startDate: "2025-07-15", endDate: "2025-09-06" });
  const result = events.find((e) => e.type === "tool_result");
  assert.ok(result && result.type === "tool_result" && result.result.metric === "net_sales");

  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].model, "test/model");
  assert.equal(bodies[0].stream, true);
  assert.equal(bodies[0].parallel_tool_calls, false);
  assert.equal(bodies[1].tool_choice, "none");
  const deltas = events.filter((e) => e.type === "text_delta").map((e) => (e as { text: string }).text);
  assert.deepEqual(deltas, ["Store-wide net sales ", "for 2025-07-15 to 2025-09-06."]);
});

test("loyalty rate is computed for the model from customer mix", async () => {
  const { fetchImpl, bodies } = fakeOpenRouter([
    sse(toolCallChunks([{ id: "call_1", name: "loyalty_rates", args: '{"start_date":"2025-07-01","end_date":"2025-10-31"}' }])),
    sse(textChunks("ok")),
  ]);
  await collect(chat("Are loyal customers coming back for back to school and Halloween?", "2025-10-27", opts(fetchImpl)));
  const msgs = bodies[1].messages as { role: string; content: string }[];
  const tool = JSON.parse(msgs.find((m) => m.role === "tool")!.content);
  assert.equal(tool.metric, "customer_mix");
  const total = tool.rows.reduce((a: number, r: { value: number }) => a + r.value, 0);
  const repeat = tool.rows.find((r: { label: string }) => r.label.startsWith("Repeat")).value;
  assert.equal(tool.loyaltyRate, Math.round((repeat / total) * 1000) / 10);
});

test("extra tool calls are dropped: only the first one runs", async () => {
  const { fetchImpl, bodies } = fakeOpenRouter([
    sse(
      toolCallChunks([
        { id: "call_1", name: "customer_returns", args: '{"start_date":"2025-10-21","end_date":"2025-10-27"}' },
        { id: "call_2", name: "customer_returns_by_reason", args: '{"start_date":"2025-10-21","end_date":"2025-10-27"}' },
      ]),
    ),
    sse(textChunks("done")),
  ]);
  const events = await collect(chat("returns last week and why", "2025-10-27", opts(fetchImpl)));
  assert.equal(events.filter((e) => e.type === "tool_call").length, 1);
  assert.equal(events.filter((e) => e.type === "tool_result").length, 1);
  assert.ok(events.some((e) => e.type === "tool_error" && e.id === "call_2"));
  const assistant = (bodies[1].messages as { role: string; tool_calls?: unknown[] }[]).find((m) => m.role === "assistant")!;
  assert.equal(assistant.tool_calls!.length, 1);
});

test("last week resolves to 7 days ago through yesterday in the message", async () => {
  const { fetchImpl, bodies } = fakeOpenRouter([sse(textChunks("The data cannot answer ROAS."))]);
  const events = await collect(chat("what was my ROAS last week", "2025-10-27", opts(fetchImpl)));
  const user = (bodies[0].messages as { role: string; content: string }[]).find((m) => m.role === "user")!;
  assert.match(user.content, /Reference date \(count back from it\): 2025-10-27\. Yesterday = 2025-10-26\. Last week = 2025-10-20 to 2025-10-26\. This month = 2025-10-01 to 2025-10-26\./);
  assert.equal(events.filter((e) => e.type === "tool_call").length, 0);
  assert.ok(events.some((e) => e.type === "answer"));
  assert.equal(bodies.length, 1);
});

test("bad dates come back as a tool error, still only one call", async () => {
  const { fetchImpl, bodies } = fakeOpenRouter([
    sse(toolCallChunks([{ id: "call_1", name: "customer_returns", args: '{"start_date":"2025-10-27","end_date":"2025-10-21"}' }])),
    sse(textChunks("Those dates are backwards.")),
  ]);
  const events = await collect(chat("returns", "2025-10-27", opts(fetchImpl)));
  assert.ok(events.some((e) => e.type === "tool_error" && /after end_date/.test(e.error)));
  assert.equal(bodies.length, 2);
});
