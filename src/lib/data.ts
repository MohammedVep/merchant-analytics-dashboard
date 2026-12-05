import fs from "node:fs";
import path from "node:path";

/**
 * One line item from "Store Order History, May to October 2025".
 * Every row in the CSV is loaded as-is: returned rows are kept, nothing is
 * synthesized, nothing is dropped.
 */
export interface OrderLine {
  orderId: string;
  lineItemId: string;
  orderDate: string; // YYYY-MM-DD
  customerId: string;
  isRepeatCustomer: boolean;
  productId: string;
  productTitle: string;
  productCategory: string;
  variant: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  lineTotal: number;
  salesChannel: string;
  fulfillmentStatus: string;
  returned: boolean;
  returnDate: string | null; // YYYY-MM-DD, only set when returned
  returnReason: string | null;
  refundAmount: number; // 0 when not returned
}

export const DATA_FILE = "data/store-order-history-2025-05-to-10.csv";
export const DATASET_NAME = "Store Order History, May to October 2025";
/** Calendar span the export covers (inclusive). */
export const DATASET_COVERAGE = { start: "2025-05-01", end: "2025-10-31" } as const;

const EXPECTED_HEADER = [
  "order_id",
  "line_item_id",
  "order_date",
  "customer_id",
  "is_repeat_customer",
  "product_id",
  "product_title",
  "product_category",
  "variant",
  "quantity",
  "unit_price",
  "discount_amount",
  "line_total",
  "sales_channel",
  "fulfillment_status",
  "returned",
  "return_date",
  "return_reason",
  "refund_amount",
];

/** Minimal RFC 4180 line splitter (handles quoted fields and escaped quotes). */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function num(value: string, field: string, row: number): number {
  const n = Number(value);
  if (value.trim() === "" || !Number.isFinite(n)) {
    throw new Error(`Row ${row}: "${field}" is not a number (${JSON.stringify(value)})`);
  }
  return n;
}

function bool(value: string, field: string, row: number): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`Row ${row}: "${field}" must be true/false (${JSON.stringify(value)})`);
}

export function parseOrderCsv(text: string): OrderLine[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  const header = splitCsvLine(lines[0]);
  if (header.join(",") !== EXPECTED_HEADER.join(",")) {
    throw new Error(`Unexpected CSV header: ${header.join(",")}`);
  }
  return lines.slice(1).map((line, i) => {
    const row = i + 2; // 1-based, counting the header
    const c = splitCsvLine(line);
    if (c.length !== EXPECTED_HEADER.length) {
      throw new Error(`Row ${row}: expected ${EXPECTED_HEADER.length} columns, got ${c.length}`);
    }
    const returned = bool(c[15], "returned", row);
    return {
      orderId: c[0],
      lineItemId: c[1],
      orderDate: c[2],
      customerId: c[3],
      isRepeatCustomer: bool(c[4], "is_repeat_customer", row),
      productId: c[5],
      productTitle: c[6],
      productCategory: c[7],
      variant: c[8],
      quantity: num(c[9], "quantity", row),
      unitPrice: num(c[10], "unit_price", row),
      discountAmount: num(c[11], "discount_amount", row),
      lineTotal: num(c[12], "line_total", row),
      salesChannel: c[13],
      fulfillmentStatus: c[14],
      returned,
      returnDate: returned ? c[16] || null : null,
      returnReason: returned ? c[17] || null : null,
      refundAmount: returned ? num(c[18], "refund_amount", row) : 0,
    };
  });
}

let cache: OrderLine[] | null = null;

/** Reads the CSV from disk once per server process. */
export function loadOrders(): OrderLine[] {
  if (!cache) {
    const file = path.join(process.cwd(), DATA_FILE);
    cache = parseOrderCsv(fs.readFileSync(file, "utf8"));
  }
  return cache;
}
