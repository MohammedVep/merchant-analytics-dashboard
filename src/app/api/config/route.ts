import { NextResponse } from "next/server";
import { DATASET_COVERAGE, DATASET_NAME, loadOrders } from "@/lib/data";
import { REFERENCE_DATE, serverToday } from "@/lib/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const rows = loadOrders();
  return NextResponse.json({
    today: serverToday(),
    referenceDate: REFERENCE_DATE,
    dataset: DATASET_NAME,
    coverage: DATASET_COVERAGE,
    rowCount: rows.length,
    returnedRowCount: rows.filter((r) => r.returned).length,
    aiEnabled: Boolean(process.env.OPENROUTER_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
    // OpenRouter chat (/api/chat) is used when its key and model are set; otherwise the Anthropic route (/api/ask).
    askEndpoint: process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_MODEL ? "/api/chat" : "/api/ask",
  });
}
