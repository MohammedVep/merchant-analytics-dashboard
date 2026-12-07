import type { AskEvent } from "./agent";
import { catalog, runOneToolChat, type ChartType, type ChatOptions, type ToolDef, type ToolSet } from "./chat";
import { DATASET_COVERAGE, DATASET_NAME } from "./data";
import { addDays, REFERENCE_DATE, REFERENCE_YESTERDAY } from "./dates";
import type { MetricName } from "./metrics";

/**
 * Tools for the /ask-about-orders chat page. Each tool runs one metric function
 * over the order spreadsheet and is drawn as one chart type.
 */
export const ORDER_TOOLS = {
  sales: {
    metric: "weekly_sales",
    chart: "bar",
    description: "Sales: total sales in dollars for orders placed from start_date to end_date, one bar per 7-day week. Use for \"sales\", \"revenue\", \"sales by week last X weeks\".",
  },
  daily_sales: {
    metric: "daily_sales",
    chart: "line",
    description: "Daily sales: total sales per day (by order date) as a line. Use for \"sales per day\", \"sales trend\", \"is it slowing\".",
  },
  gross_sales: {
    metric: "daily_gross_sales",
    chart: "line",
    description: "Gross sales: quantity × price before discounts and returns, per day, as a line.",
  },
  net_sales: {
    metric: "daily_net_sales",
    chart: "line",
    description: "Net sales: sales by order date minus refunds by return date, per day, as a line.",
  },
  sales_by_category: {
    metric: "sales_by_category",
    chart: "bar",
    description: "Sales by category: total sales per product category for orders placed in the range.",
  },
  sales_by_channel: {
    metric: "sales_by_channel",
    chart: "bar",
    description: "Sales by channel: total sales per sales channel (online store, POS and so on) for orders placed in the range.",
  },
  units_sold: {
    metric: "units_sold",
    chart: "card",
    description: "Units sold: one number, total units on items ordered in the range.",
  },
  orders: {
    metric: "daily_orders",
    chart: "line",
    description: "Orders: number of orders placed (processed) per day, as a line. Use for \"how many orders\", \"orders per day\".",
  },
  loyalty: {
    metric: "customer_mix",
    chart: "bar",
    description: "Loyalty / customer mix: orders from first-time vs repeat customers, plus the loyalty rate (repeat orders ÷ all orders). Use for \"repeat customers\", \"loyal customers\", \"customer mix\".",
  },
  fulfillment_status: {
    metric: "fulfillment_by_order",
    chart: "table",
    description: "Fulfillment status: a table, one row per item ordered in the range, with its fulfillment status. Use for \"what's shipped\", \"unfulfilled orders\", \"fulfillment status\".",
  },
  returns: {
    metric: "daily_returns",
    chart: "line",
    description: "Returns: items sent back per return date, as a line. Use for \"how are returns doing\", \"returns over time\", \"when did things come back\".",
  },
  returns_by_product: {
    metric: "returns_by_product",
    chart: "bar",
    description: "Returns by product: one bar per product (e.g. Alpine Down Parka) with how many were sent back, plus units and dollars refunded, by return date. Use for \"show returns by product\", \"which products came back\", \"most returned product\", \"what should I reorder or pull\".",
  },
  returned_by_category: {
    metric: "returns_by_category",
    chart: "bar",
    description: "Returned items by product category (Outerwear, Tops and so on), by return date, with dollars refunded. Use for \"returns by category\" or \"which category gets returned most\". For individual products use returns_by_product.",
  },
  returns_by_reason: {
    metric: "returns_by_reason",
    chart: "bar",
    description: "Returns by reason: items sent back grouped by why (sizing, damaged and so on), by return date. Use for \"why are things coming back\".",
  },
} as const satisfies Record<string, ToolDef & { metric: MetricName; chart: ChartType }>;

export type OrderToolName = keyof typeof ORDER_TOOLS;

export function orderAnswersPrompt(): string {
  return `You answer a store owner's questions about their orders with one chart. The only data is the order spreadsheet "${DATASET_NAME}" (${DATASET_COVERAGE.start} to ${DATASET_COVERAGE.end}).
Products in the data by category: ${catalog()}.

Rules:
- Make exactly ONE tool call per question, with one exact start_date and end_date. The tool's result is shown to the merchant as a chart, so pick the tool whose chart answers the question. Never call two tools.
- If the merchant names no dates, use the whole spreadsheet: ${DATASET_COVERAGE.start} to ${DATASET_COVERAGE.end}.
- "Show returns by product", "which products came back" or "most returned product": use returns_by_product (one bar per product name). Use returned_by_category only when the merchant asks about categories.
- If no tool fits (for example ad spend or ROAS), make no call and say the spreadsheet can't answer it.
- Every number you state must come from the tool result. Never estimate or invent numbers.
- Turn the merchant's words into exact dates by counting back from the fixed reference date, ${REFERENCE_DATE}. Treat it as today: relative ranges run from y days before it to the day before it (${REFERENCE_YESTERDAY}) and never include ${REFERENCE_DATE} itself:
  - "Yesterday" = ${REFERENCE_YESTERDAY}. "Last week" = ${addDays(REFERENCE_DATE, -7)} through ${REFERENCE_YESTERDAY}. "Last X days" = the reference date minus X days through ${REFERENCE_YESTERDAY}.
  - "Last X weeks" = the reference date minus 7×X days through ${REFERENCE_YESTERDAY} (for example last 8 weeks = ${addDays(REFERENCE_DATE, -56)} through ${REFERENCE_YESTERDAY}).
  - "This month" = ${REFERENCE_DATE.slice(0, 8)}01 through ${REFERENCE_YESTERDAY}. "Last month" = the 1st through the last day of the month before.
  - A named month = its 1st through its last day, in 2025 unless stated.
  - "Back to school" = 2025-07-15 through 2025-09-06. "Halloween" = 2025-10-01 through 2025-10-31.
  - "Back to school and Halloween" together = 2025-07-01 through 2025-10-31.
- Sales and orders count by the day the order was placed. Returns count by the day they came back; say so when you mention returns.
- If a range goes outside ${DATASET_COVERAGE.start} to ${DATASET_COVERAGE.end}, say the spreadsheet has nothing there.

The chart appears under your reply, so don't list every value. Reply in 2-4 short sentences of plain words: the exact dates you used, the headline numbers, and what stands out.`;
}

export const ORDER_ANSWERS: ToolSet = { tools: ORDER_TOOLS, systemPrompt: orderAnswersPrompt };

export function askAboutOrders(question: string, today: string, opts: ChatOptions = {}): AsyncGenerator<AskEvent> {
  return runOneToolChat(question, today, ORDER_ANSWERS, opts);
}
