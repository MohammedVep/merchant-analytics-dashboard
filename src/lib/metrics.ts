import { DATASET_COVERAGE, loadOrders, type OrderLine } from "./data";
import { addDays, assertRange, daysBetween, eachDay, inRange, REFERENCE_DATE, weekEndOnReferenceGrid, type DateRange } from "./dates";

/**
 * One function per metric. Every function takes an exact, inclusive
 * startDate and endDate (YYYY-MM-DD) and reads only rows from the CSV.
 *
 * Date basis:
 *   - Sales metrics filter on order_date. Returned rows are KEPT: an order
 *     that was later returned still counts as a sale on the day it was placed.
 *   - Return / refund metrics filter on return_date ONLY. The order date of a
 *     returned item is never used to decide whether a return is in range.
 */

export type DateBasis = "order_date" | "return_date" | "order_date + return_date";
export type Unit = "currency" | "count";

interface ResultBase {
  metric: MetricName;
  label: string;
  startDate: string;
  endDate: string;
  dateBasis: DateBasis;
  /** CSV rows that matched the range (after the date-basis filter). */
  rowsMatched: number;
  notes: string[];
}

export interface KpiResult extends ResultBase {
  kind: "kpi";
  unit: Unit;
  /** null when the metric is undefined for the range (e.g. AOV with 0 orders). */
  value: number | null;
  breakdown?: { label: string; value: number; unit: Unit }[];
}

export interface BreakdownResult extends ResultBase {
  kind: "breakdown";
  unit: Unit;
  rows: { label: string; value: number; secondary?: string }[];
}

export interface TimeseriesResult extends ResultBase {
  kind: "timeseries";
  unit: Unit;
  points: { date: string; value: number }[];
}

export interface TableResult extends ResultBase {
  kind: "table";
  columns: string[];
  rows: (string | number)[][];
}

export type MetricResult = KpiResult | BreakdownResult | TimeseriesResult | TableResult;

const cents = (n: number) => Math.round(n * 100) / 100;
const sum = (xs: number[]) => cents(xs.reduce((a, b) => a + b, 0));

function coverageNotes(r: DateRange): string[] {
  const notes: string[] = [];
  if (r.startDate < DATASET_COVERAGE.start || r.endDate > DATASET_COVERAGE.end) {
    notes.push(
      `Part of this range falls outside the export (${DATASET_COVERAGE.start} to ${DATASET_COVERAGE.end}); no rows exist there and none were invented.`,
    );
  }
  return notes;
}

function byOrderDate(r: DateRange): OrderLine[] {
  return loadOrders().filter((o) => inRange(o.orderDate, r));
}

function byReturnDate(r: DateRange): OrderLine[] {
  return loadOrders().filter((o) => o.returned && inRange(o.returnDate, r));
}

function base(metric: MetricName, r: DateRange, dateBasis: DateBasis, rowsMatched: number): ResultBase {
  return { metric, label: METRIC_LABELS[metric], ...r, dateBasis, rowsMatched, notes: coverageNotes(r) };
}

function groupSum(rows: OrderLine[], key: (o: OrderLine) => string, val: (o: OrderLine) => number) {
  const m = new Map<string, number>();
  for (const o of rows) m.set(key(o), (m.get(key(o)) ?? 0) + val(o));
  return [...m.entries()].map(([label, value]) => ({ label, value: cents(value) })).sort((a, b) => b.value - a.value);
}

// ---------------------------------------------------------------- sales (order_date)

/** Gross sales: Σ quantity × unit_price for line items ordered in range (returned rows kept). */
export function getGrossSales(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "kpi", unit: "currency", value: sum(rows.map((o) => o.quantity * o.unitPrice)), ...base("gross_sales", r, "order_date", rows.length) };
}

/** Discounts: Σ discount_amount for line items ordered in range. */
export function getDiscounts(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "kpi", unit: "currency", value: sum(rows.map((o) => o.discountAmount)), ...base("discounts", r, "order_date", rows.length) };
}

/** Total sales: Σ line_total (after discounts, before returns) for line items ordered in range. */
export function getTotalSales(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "kpi", unit: "currency", value: sum(rows.map((o) => o.lineTotal)), ...base("total_sales", r, "order_date", rows.length) };
}

/** Orders: count of distinct order_id placed in range. */
export function getOrderCount(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "kpi", unit: "count", value: new Set(rows.map((o) => o.orderId)).size, ...base("orders", r, "order_date", rows.length) };
}

/** Units sold: Σ quantity for line items ordered in range (returned rows kept). */
export function getUnitsSold(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "kpi", unit: "count", value: rows.reduce((a, o) => a + o.quantity, 0), ...base("units_sold", r, "order_date", rows.length) };
}

/** Average order value: Σ line_total ÷ distinct orders, for orders placed in range. */
export function getAverageOrderValue(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  const orders = new Set(rows.map((o) => o.orderId)).size;
  const result: KpiResult = {
    kind: "kpi",
    unit: "currency",
    value: orders === 0 ? null : cents(rows.reduce((a, o) => a + o.lineTotal, 0) / orders),
    ...base("average_order_value", r, "order_date", rows.length),
  };
  if (orders === 0) result.notes.push("No orders in range, so average order value is undefined.");
  return result;
}

/** Sales by channel: Σ line_total grouped by sales_channel, orders placed in range. */
export function getSalesByChannel(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "breakdown", unit: "currency", rows: groupSum(rows, (o) => o.salesChannel, (o) => o.lineTotal), ...base("sales_by_channel", r, "order_date", rows.length) };
}

/** Sales by category: Σ line_total grouped by product_category, orders placed in range. */
export function getSalesByCategory(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "breakdown", unit: "currency", rows: groupSum(rows, (o) => o.productCategory, (o) => o.lineTotal), ...base("sales_by_category", r, "order_date", rows.length) };
}

/** Top products: Σ line_total and units grouped by product_title, orders placed in range. */
export function getTopProducts(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  const units = new Map<string, number>();
  for (const o of rows) units.set(o.productTitle, (units.get(o.productTitle) ?? 0) + o.quantity);
  return {
    kind: "breakdown",
    unit: "currency",
    rows: groupSum(rows, (o) => o.productTitle, (o) => o.lineTotal).map((row) => ({ ...row, secondary: `${units.get(row.label)} units` })),
    ...base("top_products", r, "order_date", rows.length),
  };
}

/** Daily sales: Σ line_total per order_date. Days with no orders are shown as 0 (no rows), never estimated. */
export function getDailySales(startDate: string, endDate: string): TimeseriesResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  const totals = new Map<string, number>();
  for (const o of rows) totals.set(o.orderDate, (totals.get(o.orderDate) ?? 0) + o.lineTotal);
  return {
    kind: "timeseries",
    unit: "currency",
    points: eachDay(r).map((date) => ({ date, value: cents(totals.get(date) ?? 0) })),
    ...base("daily_sales", r, "order_date", rows.length),
  };
}

/** Customer mix: distinct orders split by is_repeat_customer, orders placed in range. */
export function getCustomerMix(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  const orders = new Map<string, boolean>();
  for (const o of rows) orders.set(o.orderId, o.isRepeatCustomer);
  const repeat = [...orders.values()].filter(Boolean).length;
  return {
    kind: "breakdown",
    unit: "count",
    rows: [
      { label: "First-time customer orders", value: orders.size - repeat },
      { label: "Repeat customer orders", value: repeat },
    ],
    ...base("customer_mix", r, "order_date", rows.length),
  };
}

/** Fulfillment status: line items grouped by fulfillment_status, orders placed in range. */
export function getFulfillmentStatus(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "breakdown", unit: "count", rows: groupSum(rows, (o) => o.fulfillmentStatus, () => 1), ...base("fulfillment_status", r, "order_date", rows.length) };
}

// ---------------------------------------------------------------- returns (return_date only)

/** Refunds: Σ refund_amount for items whose return_date is in range. */
export function getRefunds(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const rows = byReturnDate(r);
  return { kind: "kpi", unit: "currency", value: sum(rows.map((o) => o.refundAmount)), ...base("refunds", r, "return_date", rows.length) };
}

/** Returns: returned line items and units whose return_date is in range. */
export function getReturns(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const rows = byReturnDate(r);
  return {
    kind: "kpi",
    unit: "count",
    value: rows.length,
    breakdown: [{ label: "Units returned", value: rows.reduce((a, o) => a + o.quantity, 0), unit: "count" }],
    ...base("returns", r, "return_date", rows.length),
  };
}

/** Returns by reason: returned line items grouped by return_reason, return_date in range. */
export function getReturnsByReason(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byReturnDate(r);
  const refunds = new Map<string, number>();
  for (const o of rows) refunds.set(o.returnReason ?? "Unspecified", (refunds.get(o.returnReason ?? "Unspecified") ?? 0) + o.refundAmount);
  return {
    kind: "breakdown",
    unit: "count",
    rows: groupSum(rows, (o) => o.returnReason ?? "Unspecified", () => 1).map((row) => ({
      ...row,
      secondary: `$${cents(refunds.get(row.label) ?? 0).toFixed(2)} refunded`,
    })),
    ...base("returns_by_reason", r, "return_date", rows.length),
  };
}

/** Returned items: every returned line item whose return_date is in range. */
export function getReturnedItems(startDate: string, endDate: string): TableResult {
  const r = assertRange(startDate, endDate);
  const rows = byReturnDate(r).sort((a, b) => (a.returnDate! < b.returnDate! ? -1 : 1));
  return {
    kind: "table",
    columns: ["Return date", "Order", "Order date", "Product", "Variant", "Reason", "Refund"],
    rows: rows.map((o) => [o.returnDate!, o.orderId, o.orderDate, o.productTitle, o.variant, o.returnReason ?? "", o.refundAmount]),
    ...base("returned_items", r, "return_date", rows.length),
  };
}

// ---------------------------------------------------------------- combined

/** Net sales: total sales (orders placed in range) minus refunds (returns dated in range). */
export function getNetSales(startDate: string, endDate: string): KpiResult {
  const r = assertRange(startDate, endDate);
  const sales = getTotalSales(r.startDate, r.endDate);
  const refunds = getRefunds(r.startDate, r.endDate);
  return {
    kind: "kpi",
    unit: "currency",
    value: cents((sales.value ?? 0) - (refunds.value ?? 0)),
    breakdown: [
      { label: "Total sales (by order date)", value: sales.value ?? 0, unit: "currency" },
      { label: "Refunds (by return date)", value: -(refunds.value ?? 0), unit: "currency" },
    ],
    ...base("net_sales", r, "order_date + return_date", sales.rowsMatched + refunds.rowsMatched),
  };
}

// ---------------------------------------------------------------- chart series (for /ask-about-orders)

/** One point per calendar day in range; days with no rows are 0, never estimated. */
function perDay(r: DateRange, rows: OrderLine[], day: (o: OrderLine) => string, val: (o: OrderLine) => number) {
  const totals = new Map<string, number>();
  for (const o of rows) totals.set(day(o), (totals.get(day(o)) ?? 0) + val(o));
  return eachDay(r).map((date) => ({ date, value: cents(totals.get(date) ?? 0) }));
}

/**
 * Weekly sales: sum of line_total per 7-day week. Weeks are counted back from
 * the fixed reference date REFERENCE_DATE (2025-10-27), so one bar is always
 * exactly "last week" (2025-10-20 to 2025-10-26) and every other bar is a whole
 * 7-day week before or after it. A week cut by the range's start or end is
 * shown as a partial week and noted.
 */
export function getWeeklySales(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  const weeks: { label: string; value: number }[] = [];
  const partial: string[] = [];
  for (let ws = r.startDate; ws <= r.endDate; ) {
    const gridEnd = weekEndOnReferenceGrid(ws);
    const we = gridEnd < r.endDate ? gridEnd : r.endDate;
    const inWeek = rows.filter((o) => o.orderDate >= ws && o.orderDate <= we);
    const label = `${ws} to ${we}`;
    weeks.push({ label, value: sum(inWeek.map((o) => o.lineTotal)) });
    const days = daysBetween(ws, we) + 1;
    if (days < 7) partial.push(`${label} (${days} day${days === 1 ? "" : "s"})`);
    ws = addDays(we, 1);
  }
  const result: BreakdownResult = { kind: "breakdown", unit: "currency", rows: weeks, ...base("weekly_sales", r, "order_date", rows.length) };
  if (partial.length) result.notes.push(`Weeks count back from ${REFERENCE_DATE}. Partial weeks: ${partial.join(", ")}.`);
  return result;
}

/** Daily gross sales: sum of quantity x unit_price per order date. */
export function getDailyGrossSales(startDate: string, endDate: string): TimeseriesResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  return { kind: "timeseries", unit: "currency", points: perDay(r, rows, (o) => o.orderDate, (o) => o.quantity * o.unitPrice), ...base("daily_gross_sales", r, "order_date", rows.length) };
}

/** Daily net sales: line totals on each order date minus refunds on each return date. */
export function getDailyNetSales(startDate: string, endDate: string): TimeseriesResult {
  const r = assertRange(startDate, endDate);
  const sales = byOrderDate(r);
  const returns = byReturnDate(r);
  const s = perDay(r, sales, (o) => o.orderDate, (o) => o.lineTotal);
  const f = perDay(r, returns, (o) => o.returnDate!, (o) => o.refundAmount);
  return {
    kind: "timeseries",
    unit: "currency",
    points: s.map((p, i) => ({ date: p.date, value: cents(p.value - f[i].value) })),
    ...base("daily_net_sales", r, "order_date + return_date", sales.length + returns.length),
  };
}

/** Daily orders: distinct orders placed (processed) per order date. */
export function getDailyOrders(startDate: string, endDate: string): TimeseriesResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r);
  const firstLine = new Map<string, OrderLine>();
  for (const o of rows) if (!firstLine.has(o.orderId)) firstLine.set(o.orderId, o);
  return { kind: "timeseries", unit: "count", points: perDay(r, [...firstLine.values()], (o) => o.orderDate, () => 1), ...base("daily_orders", r, "order_date", rows.length) };
}

/** Daily returns: returned line items per return date. */
export function getDailyReturns(startDate: string, endDate: string): TimeseriesResult {
  const r = assertRange(startDate, endDate);
  const rows = byReturnDate(r);
  return { kind: "timeseries", unit: "count", points: perDay(r, rows, (o) => o.returnDate!, () => 1), ...base("daily_returns", r, "return_date", rows.length) };
}

/** Returns by category: returned line items grouped by product_category, return_date in range. */
export function getReturnsByCategory(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byReturnDate(r);
  const refunds = new Map<string, number>();
  for (const o of rows) refunds.set(o.productCategory, (refunds.get(o.productCategory) ?? 0) + o.refundAmount);
  return {
    kind: "breakdown",
    unit: "count",
    rows: groupSum(rows, (o) => o.productCategory, () => 1).map((row) => ({ ...row, secondary: `$${cents(refunds.get(row.label) ?? 0).toFixed(2)} refunded` })),
    ...base("returns_by_category", r, "return_date", rows.length),
  };
}

/**
 * Returns by product: returned line items grouped by product_title (e.g. Alpine Down Parka),
 * return_date in range, with dollars refunded and units returned. The same rows as
 * getReturnedItems, counted per product, so a merchant sees which items to reorder or pull.
 */
export function getReturnsByProduct(startDate: string, endDate: string): BreakdownResult {
  const r = assertRange(startDate, endDate);
  const rows = byReturnDate(r);
  const refunds = new Map<string, number>();
  const units = new Map<string, number>();
  for (const o of rows) {
    refunds.set(o.productTitle, (refunds.get(o.productTitle) ?? 0) + o.refundAmount);
    units.set(o.productTitle, (units.get(o.productTitle) ?? 0) + o.quantity);
  }
  return {
    kind: "breakdown",
    unit: "count",
    rows: groupSum(rows, (o) => o.productTitle, () => 1).map((row) => {
      const u = units.get(row.label) ?? 0;
      return { ...row, secondary: `${u} unit${u === 1 ? "" : "s"} · $${cents(refunds.get(row.label) ?? 0).toFixed(2)} refunded` };
    }),
    ...base("returns_by_product", r, "return_date", rows.length),
  };
}

/** Fulfillment by order: one table row per line item ordered in range, with its fulfillment status. */
export function getFulfillmentByOrder(startDate: string, endDate: string): TableResult {
  const r = assertRange(startDate, endDate);
  const rows = byOrderDate(r).sort((a, b) => (a.orderDate === b.orderDate ? (a.orderId < b.orderId ? -1 : 1) : a.orderDate < b.orderDate ? -1 : 1));
  return {
    kind: "table",
    columns: ["Order date", "Order", "Product", "Variant", "Qty", "Status"],
    rows: rows.map((o) => [o.orderDate, o.orderId, o.productTitle, o.variant, String(o.quantity), o.fulfillmentStatus]),
    ...base("fulfillment_by_order", r, "order_date", rows.length),
  };
}

// ---------------------------------------------------------------- registry

export const METRICS = {
  gross_sales: { fn: getGrossSales, label: "Gross sales", description: "Gross sales (quantity × unit price, before discounts and returns) for line items ORDERED in the range. Returned rows are included." },
  discounts: { fn: getDiscounts, label: "Discounts", description: "Total discount amount on line items ORDERED in the range." },
  total_sales: { fn: getTotalSales, label: "Total sales", description: "Gives back one number: total sales in dollars for orders placed from a start date to an end date. That is what customers paid for the items after discounts. Returns are not taken off, so an order that was later sent back still counts on the day it was placed (for sales minus refunds, use net sales). It needs both dates, so turn the merchant's words into an exact start date and end date first: \"revenue last month\" is the 1st to the last day of last month. For \"sales by week last X weeks\", where X is the number of weeks, call this once per week: X back-to-back 7-day periods, the latest ending yesterday (\"last 8 weeks\" is 8 calls). It gives one total, not a list of products, so for \"best seller since summer\" or \"what sold best this season\" use top products, starting from June 1 unless the merchant names a date, and say which start date you used." },
  net_sales: { fn: getNetSales, label: "Net sales", description: "Total sales for orders PLACED in the range minus refunds for items RETURNED in the range (refunds filtered by return date only)." },
  orders: { fn: getOrderCount, label: "Orders", description: "Number of distinct orders PLACED in the range." },
  units_sold: { fn: getUnitsSold, label: "Units sold", description: "Units on line items ORDERED in the range. Returned rows are included." },
  average_order_value: { fn: getAverageOrderValue, label: "Average order value", description: "Total sales ÷ distinct orders, for orders PLACED in the range." },
  sales_by_channel: { fn: getSalesByChannel, label: "Sales by channel", description: "Total sales grouped by sales channel, for orders PLACED in the range." },
  sales_by_category: { fn: getSalesByCategory, label: "Sales by category", description: "Total sales grouped by product category, for orders PLACED in the range." },
  top_products: { fn: getTopProducts, label: "Top products", description: "Products ranked by total sales (with units), for orders PLACED in the range." },
  daily_sales: { fn: getDailySales, label: "Daily sales", description: "Total sales per order date across the range, one point per calendar day." },
  customer_mix: { fn: getCustomerMix, label: "Customer mix", description: "Gives back two numbers for orders placed from a start date to an end date: how many orders came from first-time customers and how many came from repeat customers (people who had ordered before). It counts orders, not people, and uses the store's own repeat-customer flag. It needs both dates, so turn the merchant's words into an exact start date and end date first. For \"are repeat customers growing\" or \"are more people ordering again and again\", call it once for each period, such as each month, and compare the share of orders from repeat customers (repeat orders ÷ all orders). It only says whether a customer had ordered before. It cannot say who came back twice, 4 times and so on, so tell the merchant that instead of guessing a count." },
  fulfillment_status: { fn: getFulfillmentStatus, label: "Fulfillment status", description: "Line items ORDERED in the range grouped by fulfillment status." },
  refunds: { fn: getRefunds, label: "Refunds", description: "Total refund amount for items whose RETURN DATE is in the range. Order date is ignored." },
  returns: { fn: getReturns, label: "Returns", description: "How many items customers sent back, and how many units that was, from a start date to an end date. It needs both dates, so turn \"last week\", \"last 30 days\", \"this month\" or \"Sept 1 through last Sunday\" into an exact start date and end date first. A return counts on the day it came back, not the day it was ordered: a jacket bought in August and sent back last week counts as last week. This gives the total only. It does not say which products or categories came back; for \"which jackets came back\" or \"most returned\", use returned items, and for why, use returns by reason." },
  returns_by_reason: { fn: getReturnsByReason, label: "Returns by reason", description: "Returned line items grouped by reason, for items whose RETURN DATE is in the range." },
  returned_items: { fn: getReturnedItems, label: "Returned items", description: "Row-level list of items whose RETURN DATE is in the range." },
  weekly_sales: { fn: getWeeklySales, label: "Sales by week", description: "Total sales per 7-day week for orders placed from start_date to end_date. Weeks count back from the fixed reference date 2025-10-27, so one week is always last week, 2025-10-20 to 2025-10-26." },
  daily_gross_sales: { fn: getDailyGrossSales, label: "Gross sales per day", description: "Gross sales (quantity x price, before discounts and returns) per order date." },
  daily_net_sales: { fn: getDailyNetSales, label: "Net sales per day", description: "Sales by order date minus refunds by return date, per day." },
  daily_orders: { fn: getDailyOrders, label: "Orders per day", description: "Number of orders placed (processed) per day." },
  daily_returns: { fn: getDailyReturns, label: "Returns per day", description: "Items sent back per return date." },
  returns_by_product: { fn: getReturnsByProduct, label: "Returns by product", description: "Items sent back grouped by product (e.g. Alpine Down Parka), by return date, with units and dollars refunded." },
  returns_by_category: { fn: getReturnsByCategory, label: "Returns by category", description: "Items sent back grouped by product category, by return date, with dollars refunded." },
  fulfillment_by_order: { fn: getFulfillmentByOrder, label: "Fulfillment by order", description: "One row per item ordered in the range, with its fulfillment status." },
} as const satisfies Record<string, { fn: (s: string, e: string) => MetricResult; label: string; description: string }>;

export type MetricName = keyof typeof METRICS;
export const METRIC_NAMES = Object.keys(METRICS) as MetricName[];
const METRIC_LABELS = Object.fromEntries(METRIC_NAMES.map((k) => [k, METRICS[k].label])) as Record<MetricName, string>;

export function isMetricName(name: string): name is MetricName {
  return Object.prototype.hasOwnProperty.call(METRICS, name);
}

export function runMetric(name: MetricName, startDate: string, endDate: string): MetricResult {
  return METRICS[name].fn(startDate, endDate);
}
