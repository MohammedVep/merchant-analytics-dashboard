/**
 * Acceptance questions for the /ask-about-orders chat, with the exact tool call
 * and the reference numbers each answer must come back with.
 *
 * Dates follow the fixed reference date 2025-10-27: "last week" is
 * 2025-10-20 → 2025-10-26 and "this month" is 2025-10-01 → 2025-10-26.
 * The numbers are the README reference numbers; tests/acceptance.test.ts checks
 * them against the spreadsheet locally, and scripts/check-live.ts checks them
 * against a deployed URL.
 */
import type { MetricResult } from "../src/lib/metrics";

export interface Check {
  label: string;
  expected: number;
  actual: (r: MetricResult) => number | null;
}

export interface Acceptance {
  question: string;
  /** Tool the model must call, or null when the question must get no tool call. */
  tool: string | null;
  startDate?: string;
  endDate?: string;
  checks: Check[];
  /** Text the written answer should contain (a warning, not a failure, if missing: wording varies). */
  answerMentions?: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The headline total of any result: KPI value, sum of bars, sum of the line, or table rows. */
export function total(r: MetricResult): number | null {
  switch (r.kind) {
    case "kpi":
      return r.value;
    case "breakdown":
      return round2(r.rows.reduce((a, x) => a + x.value, 0));
    case "timeseries":
      return round2(r.points.reduce((a, p) => a + p.value, 0));
    case "table":
      return r.rows.length;
  }
}

/** The value of one bar (breakdown row) by its label. */
export function bar(label: string) {
  return (r: MetricResult): number | null => (r.kind === "breakdown" ? (r.rows.find((x) => x.label === label)?.value ?? null) : null);
}

/** Number of table rows whose last column (status) equals `status`. */
export function rowsWithStatus(status: string) {
  return (r: MetricResult): number | null => (r.kind === "table" ? r.rows.filter((row) => row[row.length - 1] === status).length : null);
}

export const ACCEPTANCE: Acceptance[] = [
  {
    question: "What were sales last week?",
    tool: "sales",
    startDate: "2025-10-20",
    endDate: "2025-10-26",
    checks: [{ label: "Total sales last week", expected: 543.5, actual: total }],
    answerMentions: ["543.50"],
  },
  {
    question: "How many units did we sell last week?",
    tool: "units_sold",
    startDate: "2025-10-20",
    endDate: "2025-10-26",
    checks: [{ label: "Units sold", expected: 7, actual: total }],
    answerMentions: ["7"],
  },
  {
    question: "Sales by week for the last 8 weeks",
    tool: "sales",
    startDate: "2025-09-01",
    endDate: "2025-10-26",
    checks: [
      { label: "Total of 8 weeks", expected: 2310.15, actual: total },
      { label: "Number of weeks", expected: 8, actual: (r) => (r.kind === "breakdown" ? r.rows.length : null) },
      { label: "Last week bar (2025-10-20 to 2025-10-26)", expected: 543.5, actual: bar("2025-10-20 to 2025-10-26") },
    ],
    answerMentions: ["543.50"],
  },
  {
    question: "How is net sales trending this month?",
    tool: "net_sales",
    startDate: "2025-10-01",
    endDate: "2025-10-26",
    checks: [{ label: "Net sales this month", expected: 1158.11, actual: total }],
    answerMentions: ["1,158.11"],
  },
  {
    question: "How many orders did we process per day in October?",
    tool: "orders",
    startDate: "2025-10-01",
    endDate: "2025-10-31",
    checks: [{ label: "Orders in October", expected: 13, actual: total }],
    answerMentions: ["13"],
  },
  {
    question: "Show returns by product",
    tool: "returns_by_product",
    startDate: "2025-05-01",
    endDate: "2025-10-31",
    checks: [
      { label: "Alpine Down Parka returns", expected: 3, actual: bar("Alpine Down Parka") },
      { label: "Northridge Insulated Jacket returns", expected: 2, actual: bar("Northridge Insulated Jacket") },
      { label: "All returns", expected: 8, actual: total },
    ],
    answerMentions: ["Alpine Down Parka"],
  },
  {
    question: "Which category gets returned most?",
    tool: "returned_by_category",
    startDate: "2025-05-01",
    endDate: "2025-10-31",
    checks: [{ label: "Outerwear returns", expected: 6, actual: bar("Outerwear") }],
    answerMentions: ["Outerwear"],
  },
  {
    question: "Why are customers returning items?",
    tool: "returns_by_reason",
    startDate: "2025-05-01",
    endDate: "2025-10-31",
    checks: [{ label: "All returns", expected: 8, actual: total }],
  },
  {
    question: "Which orders are still unfulfilled?",
    tool: "fulfillment_status",
    startDate: "2025-05-01",
    endDate: "2025-10-31",
    checks: [
      { label: "Line items listed", expected: 28, actual: total },
      { label: "Unfulfilled line items", expected: 4, actual: rowsWithStatus("unfulfilled") },
    ],
    answerMentions: ["#2917", "#2988", "#3149"],
  },
  {
    question: "Are loyal customers coming back over back to school and Halloween?",
    tool: "loyalty",
    startDate: "2025-07-01",
    endDate: "2025-10-31",
    checks: [
      { label: "Repeat customer orders", expected: 7, actual: bar("Repeat customer orders") },
      { label: "First-time customer orders", expected: 10, actual: bar("First-time customer orders") },
    ],
    answerMentions: ["41.2"],
  },
  {
    question: "What was my ROAS last week?",
    tool: null,
    checks: [],
  },
];
