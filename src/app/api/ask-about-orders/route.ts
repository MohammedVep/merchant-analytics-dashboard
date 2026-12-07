import { handleChatPost } from "@/lib/chatRoute";
import { askAboutOrders } from "@/lib/orderAnswers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/ask-about-orders {question, today?} → NDJSON stream for the /ask-about-orders page.
 * One tool call per question; each tool_result carries the chart type to draw.
 */
export function POST(req: Request) {
  return handleChatPost(req, askAboutOrders);
}
