import Anthropic from "@anthropic-ai/sdk";
import { ask, type AskEvent } from "@/lib/agent";
import { isIsoDate, serverToday } from "@/lib/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST /api/ask {question, today?} → newline-delimited JSON stream of AskEvent. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { question?: unknown; today?: unknown };
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 1000) : "";
  if (!question) return Response.json({ error: "question is required" }, { status: 400 });
  const today = isIsoDate(body.today) ? body.today : serverToday();

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AskEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        for await (const event of ask(question, today)) send(event);
      } catch (err) {
        let message = "Unexpected error while answering.";
        if (err instanceof Anthropic.AuthenticationError) message = "Anthropic API key is missing or invalid (set ANTHROPIC_API_KEY).";
        else if (err instanceof Anthropic.RateLimitError) message = "Rate limited by the Anthropic API — try again shortly.";
        else if (err instanceof Anthropic.APIError) message = `Anthropic API error ${err.status ?? ""}: ${err.message}`;
        else if (err instanceof Error && /credential|api key|apiKey|authToken/i.test(err.message)) message = "No Anthropic credentials found. Set ANTHROPIC_API_KEY in .env.local.";
        console.error(err);
        send({ type: "error", error: message });
      }
      send({ type: "done" });
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
