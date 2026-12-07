import type { AskEvent } from "./agent";
import { OpenRouterError, type ChatOptions } from "./chat";
import { serverToday } from "./dates";

type Runner = (question: string, today: string, opts: ChatOptions) => AsyncGenerator<AskEvent>;

/** Shared POST handler for the OpenRouter chat routes: validates input and streams NDJSON events. */
export async function handleChatPost(req: Request, run: Runner): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { question?: unknown };
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 1000) : "";
  if (!question) return Response.json({ error: "question is required" }, { status: 400 });
  if (!process.env.OPENROUTER_API_KEY || !process.env.OPENROUTER_MODEL) {
    return Response.json({ error: "Set OPENROUTER_API_KEY and OPENROUTER_MODEL in .env and restart." }, { status: 503 });
  }
  // Fixed: ranges always count back from the reference date 2025-10-27, whatever the request sends.
  const today = serverToday();

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AskEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        for await (const event of run(question, today, { signal: req.signal })) send(event);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          controller.close();
          return;
        }
        let message = "Unexpected error while answering.";
        if (err instanceof OpenRouterError) {
          if (err.status === 401) message = "OpenRouter API key is missing or invalid (check OPENROUTER_API_KEY).";
          else if (err.status === 402) message = "OpenRouter account is out of credits.";
          else if (err.status === 429) message = "Rate limited by OpenRouter. Try again shortly.";
          else message = `OpenRouter error${err.status ? ` ${err.status}` : ""}: ${err.message}`;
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
