import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { DATASET_COVERAGE, DATASET_NAME } from "./data";
import { addDays, DateRangeError, REFERENCE_DATE, REFERENCE_YESTERDAY } from "./dates";
import { METRIC_NAMES, METRICS, runMetric, type MetricName, type MetricResult } from "./metrics";

/** Events streamed to the browser as newline-delimited JSON. */
export type AskEvent =
  | { type: "status"; message: string }
  | { type: "tool_call"; id: string; metric: MetricName; tool?: string; chart?: "bar" | "line" | "card" | "table"; label?: string; startDate: string; endDate: string }
  | { type: "tool_result"; id: string; result: MetricResult; chart?: "bar" | "line" | "card" | "table" }
  | { type: "tool_error"; id: string; metric: string; error: string }
  | { type: "text_delta"; text: string }
  | { type: "answer"; text: string }
  | { type: "error"; error: string }
  | { type: "done" };

const TOOL_PREFIX = "get_";
const MAX_TURNS = 8;

const ToolInput = z.object({
  start_date: z.string(),
  end_date: z.string(),
});

/** One tool per metric; each takes an exact inclusive start_date and end_date. */
export const TOOLS: Anthropic.Beta.BetaTool[] = METRIC_NAMES.map((name) => ({
  name: `${TOOL_PREFIX}${name}`,
  description: `${METRICS[name].description} Both dates are inclusive and must be exact calendar dates.`,
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      start_date: { type: "string", description: "Inclusive start date, YYYY-MM-DD." },
      end_date: { type: "string", description: "Inclusive end date, YYYY-MM-DD." },
    },
    required: ["start_date", "end_date"],
    additionalProperties: false,
  },
}));

const SYSTEM = `You are the analyst behind a merchant analytics dashboard for one store.
The only data is "${DATASET_NAME}" (orders and returns from ${DATASET_COVERAGE.start} to ${DATASET_COVERAGE.end}).

How to answer:
- Every number you state must come from a tool result in this conversation. Never estimate, extrapolate, or invent rows or values. If the tools return nothing for a range, say so plainly.
- Call one tool per metric you need. Each tool takes an exact start_date and end_date (YYYY-MM-DD, inclusive). Call several tools in parallel when the question needs several metrics or periods.
- Resolve relative dates by counting back from the fixed reference date, ${REFERENCE_DATE}. Treat it as today: ranges run from y days before it to the day before it (${REFERENCE_YESTERDAY}), using these rules exactly:
  - "Yesterday" = ${REFERENCE_YESTERDAY}.
  - "Last week" = ${addDays(REFERENCE_DATE, -7)} through ${REFERENCE_YESTERDAY} (7 days before the reference date to the day before it).
  - "This month" = ${REFERENCE_DATE.slice(0, 8)}01 through ${REFERENCE_YESTERDAY}.
  - "Last month" = the 1st through the last day of the month before the reference date's month.
  - A named month (e.g. "August") = that month's 1st through its last day, in 2025 unless stated.
  Relative ranges never include the reference date itself.
- Sales metrics count orders by order date and keep returned rows. Return and refund metrics count by return date only. When you mention returns, make clear they are by return date.
- If a range reaches outside ${DATASET_COVERAGE.start} to ${DATASET_COVERAGE.end}, say that the export has no data there.

The dashboard renders each tool result as its own card, so do not repeat whole tables. Reply in 2-5 short sentences: state the exact date range(s) you used, the headline numbers, and anything notable.`;

function userMessage(question: string, today: string): string {
  // `today` is the reference date; ranges end the day before it.
  const yesterday = addDays(today, -1);
  return `Reference date (count back from it): ${today}. Yesterday = ${yesterday}. Last week = ${addDays(today, -7)} to ${yesterday}. This month = ${yesterday.slice(0, 8)}01 to ${yesterday}.\n\nQuestion: ${question}`;
}

/**
 * Runs the tool-use loop and yields events as they happen, so the dashboard
 * can render each metric card the moment its function returns.
 */
export async function* ask(question: string, today: string): AsyncGenerator<AskEvent> {
  const client = new Anthropic();
  const model = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: userMessage(question, today) }];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    yield { type: "status", message: turn === 0 ? "Choosing metrics and date ranges…" : "Reading results…" };

    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: SYSTEM,
      tools: TOOLS,
      messages,
      output_config: { effort: "medium" },
      // Server-side refusal fallback: on a policy decline the API re-runs the request on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    if (response.stop_reason === "refusal") {
      yield { type: "error", error: "The model declined this request." };
      return;
    }

    const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");

    if (toolUses.length === 0 || response.stop_reason === "end_turn") {
      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      if (text) yield { type: "answer", text };
      return;
    }

    if (response.stop_reason === "max_tokens") {
      yield { type: "error", error: "The response was cut off before the tool call finished." };
      return;
    }

    messages.push({ role: "assistant", content: response.content });

    // Run every tool call from this turn, then send all results back in one user message.
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of toolUses) {
      const metric = call.name.startsWith(TOOL_PREFIX) ? call.name.slice(TOOL_PREFIX.length) : call.name;
      const parsed = ToolInput.safeParse(call.input);
      if (!(METRIC_NAMES as string[]).includes(metric) || !parsed.success) {
        const error = !parsed.success ? "Input must be {start_date, end_date}." : `Unknown tool ${call.name}.`;
        yield { type: "tool_error", id: call.id, metric, error };
        results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: error });
        continue;
      }
      const { start_date, end_date } = parsed.data;
      yield { type: "tool_call", id: call.id, metric: metric as MetricName, startDate: start_date, endDate: end_date };
      try {
        const result = runMetric(metric as MetricName, start_date, end_date);
        yield { type: "tool_result", id: call.id, result };
        results.push({ type: "tool_result", tool_use_id: call.id, content: JSON.stringify(result) });
      } catch (err) {
        const error = err instanceof DateRangeError ? err.message : "Metric function failed.";
        yield { type: "tool_error", id: call.id, metric, error };
        results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: error });
      }
    }
    messages.push({ role: "user", content: results });
  }

  yield { type: "error", error: `Stopped after ${MAX_TURNS} tool rounds without a final answer.` };
}
