import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { DATA_FILE, loadOrders } from "../src/lib/data";
import { DateRangeError, DEFAULT_TODAY, REFERENCE_DATE, resolvePreset, serverToday, weekEndOnReferenceGrid } from "../src/lib/dates";
import * as m from "../src/lib/metrics";

const FULL = ["2025-05-01", "2025-10-31"] as const;

test("the reference date is fixed at 2025-10-27; ranges run from y days before it to the day before it", () => {
  assert.equal(REFERENCE_DATE, "2025-10-27");
  assert.equal(DEFAULT_TODAY, "2025-10-27");
  // No env var or clock can move it.
  process.env.DASHBOARD_TODAY = "2024-01-15";
  assert.equal(serverToday(), "2025-10-27");
  delete process.env.DASHBOARD_TODAY;
  assert.deepEqual(resolvePreset("last_week"), { startDate: "2025-10-20", endDate: "2025-10-26" });
  assert.deepEqual(resolvePreset("this_month"), { startDate: "2025-10-01", endDate: "2025-10-26" });
  assert.deepEqual(resolvePreset("yesterday"), { startDate: "2025-10-26", endDate: "2025-10-26" });
  assert.equal(weekEndOnReferenceGrid("2025-10-20"), "2025-10-26");
  assert.equal(weekEndOnReferenceGrid("2025-10-26"), "2025-10-26");
  assert.equal(weekEndOnReferenceGrid("2025-10-01"), "2025-10-05");
  assert.equal(weekEndOnReferenceGrid("2025-10-27"), "2025-11-02");
});

test("loads every CSV row, returned rows included, nothing added", () => {
  const dataLines = fs.readFileSync(DATA_FILE, "utf8").trim().split(/\r?\n/).length - 1;
  const rows = loadOrders();
  assert.equal(rows.length, dataLines);
  assert.equal(rows.length, 28);
  assert.equal(rows.filter((r) => r.returned).length, 8);
  assert.equal(new Set(rows.map((r) => r.lineItemId)).size, rows.length);
});

test('"Last week" = 7 days ago through yesterday', () => {
  assert.deepEqual(resolvePreset("last_week", "2025-10-28"), { startDate: "2025-10-21", endDate: "2025-10-27" });
  assert.deepEqual(resolvePreset("last_week", "2025-09-03"), { startDate: "2025-08-27", endDate: "2025-09-02" });
});

test('"This month" = the 1st through yesterday', () => {
  assert.deepEqual(resolvePreset("this_month", "2025-10-28"), { startDate: "2025-10-01", endDate: "2025-10-27" });
  assert.deepEqual(resolvePreset("this_month", "2025-10-02"), { startDate: "2025-10-01", endDate: "2025-10-01" });
  assert.throws(() => resolvePreset("this_month", "2025-10-01"), DateRangeError);
});

test('"Last month" and "Yesterday"', () => {
  assert.deepEqual(resolvePreset("last_month", "2025-10-28"), { startDate: "2025-09-01", endDate: "2025-09-30" });
  assert.deepEqual(resolvePreset("yesterday", "2025-10-01"), { startDate: "2025-09-30", endDate: "2025-09-30" });
});

test("every metric rejects inexact or inverted dates", () => {
  for (const name of m.METRIC_NAMES) {
    assert.throws(() => m.runMetric(name, "2025-10", "2025-10-31"), DateRangeError, name);
    assert.throws(() => m.runMetric(name, "2025-10-31", "2025-10-01"), DateRangeError, name);
    assert.throws(() => m.runMetric(name, "2025-02-30", "2025-03-01"), DateRangeError, name);
  }
});

test("returns are filtered by return date only", () => {
  // #1188 was ordered 2025-05-27 and returned 2025-07-08 for $94.00.
  assert.equal(m.getRefunds("2025-05-01", "2025-05-31").value, 0);
  assert.equal(m.getRefunds("2025-07-01", "2025-07-31").value, 94);
  assert.equal(m.getReturns("2025-07-08", "2025-07-08").value, 1);
  // #1803 line ordered 2025-08-22, returned 2025-09-11.
  assert.equal(m.getReturns("2025-08-01", "2025-08-31").value, 0);
  assert.equal(m.getRefunds("2025-09-01", "2025-09-30").value, 28);
  // October returns: 128.79 + 219 + 135.15 + 219 + 219 + 74
  assert.equal(m.getRefunds("2025-10-01", "2025-10-31").value, 994.94);
  assert.equal(m.getReturns(...FULL).value, 8);
});

test("returned rows stay in sales metrics (by order date)", () => {
  // May: #1047 (56 + 74) and #1188 (94, later returned).
  assert.equal(m.getTotalSales("2025-05-01", "2025-05-31").value, 224);
  assert.equal(m.getOrderCount("2025-05-01", "2025-05-31").value, 2);
});

test("full-export totals match the raw CSV", () => {
  const rows = loadOrders();
  const total = Math.round(rows.reduce((a, r) => a + r.lineTotal, 0) * 100) / 100;
  const refunds = Math.round(rows.reduce((a, r) => a + r.refundAmount, 0) * 100) / 100;
  assert.equal(m.getTotalSales(...FULL).value, total);
  assert.equal(m.getRefunds(...FULL).value, refunds);
  assert.equal(m.getNetSales(...FULL).value, Math.round((total - refunds) * 100) / 100);
  assert.equal(m.getOrderCount(...FULL).value, new Set(rows.map((r) => r.orderId)).size);
  assert.equal(m.getUnitsSold(...FULL).value, rows.reduce((a, r) => a + r.quantity, 0));
});

test("ranges outside the export return zeros with a note, never invented rows", () => {
  const r = m.getTotalSales("2026-11-01", "2026-11-30");
  assert.equal(r.value, 0);
  assert.equal(r.rowsMatched, 0);
  assert.equal(r.notes.length, 1);
  assert.equal(m.getAverageOrderValue("2026-11-01", "2026-11-30").value, null);
});

test("last week (as of 2025-10-28) on real rows", () => {
  const { startDate, endDate } = resolvePreset("last_week", "2025-10-28");
  // Orders 2025-10-21..27: #2917 159, #2988 197.10+41.40, #3054 72, #3102 74, #3149 94+88.20
  assert.equal(m.getTotalSales(startDate, endDate).value, 725.7);
  assert.equal(m.getOrderCount(startDate, endDate).value, 5);
  // Returns dated 10-21..27: 219 (10-21), 135.15 (10-23), 219 (10-24), 219 (10-26), 74 (10-27)
  assert.equal(m.getRefunds(startDate, endDate).value, 866.15);
});

test("README reference numbers", () => {
  // Defaults = the fixed reference date 2025-10-27.
  const thisMonth = resolvePreset("this_month");
  assert.deepEqual(thisMonth, { startDate: "2025-10-01", endDate: "2025-10-26" });
  assert.equal(m.getTotalSales(thisMonth.startDate, thisMonth.endDate).value, 2079.05);
  assert.equal(m.getOrderCount(thisMonth.startDate, thisMonth.endDate).value, 12);
  assert.equal(m.getRefunds(thisMonth.startDate, thisMonth.endDate).value, 920.94);
  assert.equal(m.getReturns(thisMonth.startDate, thisMonth.endDate).value, 5);
  const lastWeek = resolvePreset("last_week");
  assert.deepEqual(lastWeek, { startDate: "2025-10-20", endDate: "2025-10-26" });
  assert.equal(m.getTotalSales(lastWeek.startDate, lastWeek.endDate).value, 543.5);
  assert.equal(m.getOrderCount(lastWeek.startDate, lastWeek.endDate).value, 4);
  assert.equal(m.getRefunds(lastWeek.startDate, lastWeek.endDate).value, 792.15);
  assert.equal(m.getReturns(lastWeek.startDate, lastWeek.endDate).value, 4);
  assert.equal(m.getTotalSales(...FULL).value, 3098.35);
  assert.equal(m.getOrderCount(...FULL).value, 20);
  assert.equal(m.getRefunds(...FULL).value, 1116.94);
});
