import type { AskEvent } from "@/lib/agent";
import { chat, OpenRouterError } from "@/lib/chat";
import { isIsoDate, serverToday } from "@/lib/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/chat {question, today?} → newline-delimited JSON stream of events.
 * Uses OPENROUTER_API_KEY and OPENROUTER_MODEL from .env. One tool call per question.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { question?: unknown; today?: unknown };
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 1000) : "";
  if (!question) return Response.json({ error: "question is required" }, { status: 400 });
  if (!process.env.OPENROUTER_API_KEY || !process.env.OPENROUTER_MODEL) {
    return Response.json({ error: "Set OPENROUTER_API_KEY and OPENROUTER_MODEL in .env and restart." }, { status: 503 });
  }
  const today = isIsoDate(body.today) ? body.today : serverToday();

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AskEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        for await (const event of chat(question, today, { signal: req.signal })) send(event);
      } catch (err) {
        let message = "Unexpected error while answering.";
        if (err instanceof OpenRouterError) {
          if (err.status === 401) message = "OpenRouter API key is missing or invalid (check OPENROUTER_API_KEY).";
          else if (err.status === 402) message = "OpenRouter account is out of credits.";
          else if (err.status === 429) message = "Rate limited by OpenRouter. Try again shortly.";
          else message = `OpenRouter error${err.status ? ` ${err.status}` : ""}: ${err.message}`;
        } else if (err instanceof Error && err.name === "AbortError") {
          controller.close();
          return;
        }
        console.error(err);
        send({ type: "error", error: message });
      }
      send({ type: "done" });
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
