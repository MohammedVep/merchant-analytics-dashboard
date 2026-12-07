import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCEPTANCE } from "../scripts/acceptance";
import { evaluate, isProtectionWall, mapLimit, parseNdjson } from "../scripts/live-check-lib";
import type { AskEvent } from "../src/lib/agent";
import { resolvePreset } from "../src/lib/dates";
import { runMetric } from "../src/lib/metrics";
import { ORDER_TOOLS, type OrderToolName } from "../src/lib/orderAnswers";

/** Run the tool locally exactly as the deployed route would for the expected call. */
function localEvents(a: (typeof ACCEPTANCE)[number]): AskEvent[] {
  if (!a.tool) return [{ type: "answer", text: "The spreadsheet has no ad spend, so ROAS can't be calculated." }, { type: "done" }];
  const def = ORDER_TOOLS[a.tool as OrderToolName];
  const result = runMetric(def.metric, a.startDate!, a.endDate!);
  return [
    { type: "tool_call", id: "t1", metric: def.metric, tool: a.tool, chart: def.chart, startDate: a.startDate!, endDate: a.endDate! },
    { type: "tool_result", id: "t1", result, chart: def.chart },
    { type: "answer", text: "ok" },
    { type: "done" },
  ];
}

test("every acceptance question names a real tool", () => {
  for (const a of ACCEPTANCE) if (a.tool) assert.ok(a.tool in ORDER_TOOLS, a.tool);
});

test("every reference number in the acceptance list is what the spreadsheet gives", () => {
  for (const a of ACCEPTANCE) {
    const r = evaluate(a, localEvents(a));
    assert.deepEqual(r.failures, [], a.question);
  }
});

test("acceptance dates follow the fixed reference date rules", () => {
  const lastWeek = resolvePreset("last_week");
  const thisMonth = resolvePreset("this_month");
  const byQ = Object.fromEntries(ACCEPTANCE.map((a) => [a.question, a]));
  assert.deepEqual([byQ["What were sales last week?"].startDate, byQ["What were sales last week?"].endDate], [lastWeek.startDate, lastWeek.endDate]);
  assert.deepEqual(
    [byQ["How is net sales trending this month?"].startDate, byQ["How is net sales trending this month?"].endDate],
    [thisMonth.startDate, thisMonth.endDate],
  );
});

test("a wrong total, wrong dates, wrong tool or extra call fails the check", () => {
  const a = ACCEPTANCE.find((x) => x.question === "What were sales last week?")!;
  const good = localEvents(a);

  const wrongTotal = good.map((e) =>
    e.type === "tool_result" && e.result.kind === "breakdown" ? { ...e, result: { ...e.result, rows: [{ label: "x", value: 500 }] } } : e,
  );
  assert.match(evaluate(a, wrongTotal).failures.join(" "), /Total sales last week: expected 543.5, got 500/);

  const wrongDates = good.map((e) => (e.type === "tool_call" ? { ...e, startDate: "2025-10-21", endDate: "2025-10-27" } : e));
  const f = evaluate(a, wrongDates).failures.join(" ");
  assert.match(f, /Expected start_date 2025-10-20, got 2025-10-21/);
  assert.match(f, /Expected end_date 2025-10-26, got 2025-10-27/);

  const wrongTool = good.map((e) => (e.type === "tool_call" ? { ...e, tool: "daily_sales" } : e));
  assert.match(evaluate(a, wrongTool).failures.join(" "), /Expected tool sales, got daily_sales/);

  const twoCalls = [good[0], good[0], ...good.slice(1)];
  assert.match(evaluate(a, twoCalls).failures.join(" "), /Expected one tool call, got 2/);

  const roas = ACCEPTANCE.find((x) => x.tool === null)!;
  assert.match(evaluate(roas, good).failures.join(" "), /Expected no tool call/);
});

test("missing answer text is a failure; missing a mentioned number is only a warning", () => {
  const a = ACCEPTANCE.find((x) => x.question === "What were sales last week?")!;
  const events = localEvents(a);
  const r = evaluate(a, events);
  assert.equal(r.pass, true);
  assert.deepEqual(r.warnings, ['Answer does not mention "543.50".']);
  assert.match(evaluate(a, events.filter((e) => e.type !== "answer")).failures.join(" "), /No written answer/);
});

test("NDJSON parsing, protection wall detection and ordered concurrency", async () => {
  assert.deepEqual(parseNdjson('{"type":"status","message":"a"}\n\n{"type":"done"}\n'), [{ type: "status", message: "a" }, { type: "done" }]);
  assert.equal(isProtectionWall(401, ""), true);
  assert.equal(isProtectionWall(302, ""), true);
  assert.equal(isProtectionWall(200, '{"error":{"message":"Protected deployment","code":"401"}}'), true);
  assert.equal(isProtectionWall(400, '{"error":"question is required"}'), false);
  assert.deepEqual(await mapLimit([3, 1, 2], 2, async (n) => n * 10), [30, 10, 20]);
});
