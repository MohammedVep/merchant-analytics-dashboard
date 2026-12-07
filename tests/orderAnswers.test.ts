import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskEvent } from "../src/lib/agent";
import { resolvePreset } from "../src/lib/dates";
import * as m from "../src/lib/metrics";
import { askAboutOrders, ORDER_TOOLS, orderAnswersPrompt } from "../src/lib/orderAnswers";

const FULL = ["2025-05-01", "2025-10-31"] as const;
const OCT = ["2025-10-01", "2025-10-27"] as const;
const total = (r: m.TimeseriesResult) => Math.round(r.points.reduce((a, p) => a + p.value, 0) * 100) / 100;

test("each tool runs the agreed metric and chart type", () => {
  const expected: Record<string, [string, string]> = {
    sales: ["weekly_sales", "bar"],
    daily_sales: ["daily_sales", "line"],
    gross_sales: ["daily_gross_sales", "line"],
    net_sales: ["daily_net_sales", "line"],
    sales_by_category: ["sales_by_category", "bar"],
    sales_by_channel: ["sales_by_channel", "bar"],
    units_sold: ["units_sold", "card"],
    orders: ["daily_orders", "line"],
    loyalty: ["customer_mix", "bar"],
    fulfillment_status: ["fulfillment_by_order", "table"],
    returns: ["daily_returns", "line"],
    returns_by_product: ["returns_by_product", "bar"],
    returned_by_category: ["returns_by_category", "bar"],
    returns_by_reason: ["returns_by_reason", "bar"],
  };
  assert.deepEqual(Object.fromEntries(Object.entries(ORDER_TOOLS).map(([k, v]) => [k, [v.metric, v.chart]])), expected);
});

test("each chart type gets the result shape it can draw", () => {
  const kindFor = { bar: "breakdown", line: "timeseries", card: "kpi", table: "table" } as const;
  for (const [name, def] of Object.entries(ORDER_TOOLS)) {
    assert.equal(m.runMetric(def.metric, ...FULL).kind, kindFor[def.chart], name);
  }
});

test("per-day lines add up to the existing totals", () => {
  for (const [s, e] of [FULL, OCT]) {
    assert.equal(total(m.getDailyGrossSales(s, e)), m.getGrossSales(s, e).value);
    assert.equal(total(m.getDailyNetSales(s, e)), m.getNetSales(s, e).value);
    assert.equal(total(m.getDailyOrders(s, e)), m.getOrderCount(s, e).value);
    assert.equal(total(m.getDailyReturns(s, e)), m.getReturns(s, e).value);
  }
  // One point per calendar day, zeros included.
  assert.equal(m.getDailyOrders(...OCT).points.length, 27);
});

test("weekly sales: weeks count back from the reference date 2025-10-27 and add up to total sales", () => {
  const thisMonth = ["2025-10-01", "2025-10-26"] as const;
  const w = m.getWeeklySales(...thisMonth);
  assert.deepEqual(
    w.rows.map((r) => r.label),
    ["2025-10-01 to 2025-10-05", "2025-10-06 to 2025-10-12", "2025-10-13 to 2025-10-19", "2025-10-20 to 2025-10-26"],
  );
  const sum = Math.round(w.rows.reduce((a, r) => a + r.value, 0) * 100) / 100;
  assert.equal(sum, m.getTotalSales(...thisMonth).value);
  // The first week is cut by the range start, so it is noted as partial.
  assert.match(w.notes.join(" "), /Weeks count back from 2025-10-27\. Partial weeks: 2025-10-01 to 2025-10-05 \(5 days\)/);
});

test("weekly sales: the latest bar is exactly last week, whatever the range start", () => {
  const lastWeek = resolvePreset("last_week");
  for (const start of ["2025-05-01", "2025-09-01", "2025-10-01", "2025-10-18"]) {
    const w = m.getWeeklySales(start, "2025-10-26");
    assert.equal(w.rows.at(-1)!.label, `${lastWeek.startDate} to ${lastWeek.endDate}`, start);
    assert.equal(w.rows.at(-1)!.value, m.getTotalSales(lastWeek.startDate, lastWeek.endDate).value, start);
  }
  // Last 8 weeks are 8 whole weeks with no partial note.
  const eight = m.getWeeklySales("2025-09-01", "2025-10-26");
  assert.equal(eight.rows.length, 8);
  assert.equal(eight.notes.length, 0);
  // A range past the reference date keeps the same week grid.
  assert.deepEqual(m.getWeeklySales("2025-10-20", "2025-10-31").rows.map((r) => r.label), ["2025-10-20 to 2025-10-26", "2025-10-27 to 2025-10-31"]);
});

test("returns by category uses return date and adds up to returns", () => {
  const r = m.getReturnsByCategory(...FULL);
  assert.equal(r.rows.reduce((a, x) => a + x.value, 0), m.getReturns(...FULL).value);
  assert.deepEqual(r.rows[0], { label: "Outerwear", value: 6, secondary: r.rows[0].secondary });
  // #1188 (Outerwear) ordered in May, returned 2025-07-08: counted in July, not May.
  assert.equal(m.getReturnsByCategory("2025-05-01", "2025-05-31").rows.length, 0);
  assert.deepEqual(m.getReturnsByCategory("2025-07-01", "2025-07-31").rows.map((x) => x.label), ["Outerwear"]);
});

test("fulfillment table has one row per line item ordered in range", () => {
  const t = m.getFulfillmentByOrder(...FULL);
  assert.equal(t.rows.length, 28);
  assert.deepEqual(t.columns, ["Order date", "Order", "Product", "Variant", "Qty", "Status"]);
  assert.equal(t.rows[0][1], "#1047");
});

test("the chat page stream carries the chart type with the result", async () => {
  const bodies: { tools: { function: { name: string } }[] }[] = [];
  const replies = [
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "returns_by_product", arguments: '{"start_date":"2025-05-01","end_date":"2025-10-31"}' } }] } }] }],
    [{ choices: [{ delta: { content: "Alpine Down Parka had the most returns." } }] }],
  ];
  const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const chunks = replies.shift()!;
    const text = [...chunks.map((c) => `data: ${JSON.stringify(c)}`), "data: [DONE]", ""].join("\n\n");
    return new Response(new TextEncoder().encode(text));
  }) as typeof fetch;

  const events: AskEvent[] = [];
  for await (const e of askAboutOrders("show returns by product", "2025-10-27", { apiKey: "k", model: "m", fetchImpl })) events.push(e);

  assert.equal(bodies[0].tools.length, Object.keys(ORDER_TOOLS).length);
  const result = events.find((e) => e.type === "tool_result");
  assert.ok(result && result.type === "tool_result");
  assert.equal(result.chart, "bar");
  assert.equal(result.result.metric, "returns_by_product");
  assert.equal(events.filter((e) => e.type === "tool_call").length, 1);
});

test("returns by product names the real products, with real return counts", () => {
  const all = m.getReturnsByProduct("2025-05-01", "2025-10-31");
  assert.deepEqual(
    all.rows.map((r) => [r.label, r.value]),
    [
      ["Alpine Down Parka", 3],
      ["Northridge Insulated Jacket", 2],
      ["Harbor Rain Shell", 1],
      ["Organic Cotton Tee", 1],
      ["Utility Chino", 1],
    ],
  );
  assert.equal(all.rows[0].secondary, "3 units · $657.00 refunded");
  assert.equal(all.dateBasis, "return_date");
  // Same rows as the returned-items list, counted per product.
  const items = m.getReturnedItems("2025-05-01", "2025-10-31");
  assert.equal(all.rows.reduce((a, r) => a + r.value, 0), items.rows.length);
  assert.equal(items.rows.filter((r) => r[3] === "Alpine Down Parka").length, 3);
  // Last week (2025-10-20 to 2025-10-26, by return date): all 3 parkas came back then.
  assert.deepEqual(m.getReturnsByProduct("2025-10-20", "2025-10-26").rows.map((r) => [r.label, r.value]), [["Alpine Down Parka", 3], ["Northridge Insulated Jacket", 1]]);
  // By return date only: #1188 Harbor Rain Shell was ordered in May, returned 2025-07-08.
  assert.equal(m.getReturnsByProduct("2025-05-01", "2025-05-31").rows.length, 0);
  assert.deepEqual(m.getReturnsByProduct("2025-07-01", "2025-07-31").rows.map((r) => r.label), ["Harbor Rain Shell"]);
});

test("the prompt sends product questions to returns_by_product and category questions to returned_by_category", () => {
  const p = orderAnswersPrompt();
  assert.match(p, /"Show returns by product".*use returns_by_product/);
  assert.match(ORDER_TOOLS.returned_by_category.description, /For individual products use returns_by_product/);
});

test("tool_call tells the page which chart is coming, before the result", async () => {
  const replies = [
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "orders", arguments: '{"start_date":"2025-10-01","end_date":"2025-10-27"}' } }] } }] }],
    [{ choices: [{ delta: { content: "13 orders." } }] }],
  ];
  const fetchImpl = (async () => {
    const text = [...replies.shift()!.map((c) => `data: ${JSON.stringify(c)}`), "data: [DONE]", ""].join("\n\n");
    return new Response(new TextEncoder().encode(text));
  }) as typeof fetch;
  const events: AskEvent[] = [];
  for await (const e of askAboutOrders("orders per day this month", "2025-10-27", { apiKey: "k", model: "m", fetchImpl })) events.push(e);
  const callAt = events.findIndex((e) => e.type === "tool_call");
  const resultAt = events.findIndex((e) => e.type === "tool_result");
  assert.ok(callAt >= 0 && callAt < resultAt);
  const call = events[callAt];
  assert.ok(call.type === "tool_call");
  assert.equal(call.chart, "line");
  assert.equal(call.label, "Orders per day");
});
