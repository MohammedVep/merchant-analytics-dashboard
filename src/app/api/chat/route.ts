import { chat } from "@/lib/chat";
import { handleChatPost } from "@/lib/chatRoute";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/chat {question, today?} → newline-delimited JSON stream of events.
 * Uses OPENROUTER_API_KEY and OPENROUTER_MODEL from .env. One tool call per question.
 */
export function POST(req: Request) {
  return handleChatPost(req, chat);
}
