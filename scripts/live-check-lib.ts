/**
 * Pure helpers for the live acceptance check: send a question, read the NDJSON
 * stream, and compare the tool call and its numbers with the reference numbers.
 */
import { spawn } from "node:child_process";
import type { AskEvent } from "../src/lib/agent";
import type { Acceptance } from "./acceptance";

export interface QuestionReport {
  question: string;
  pass: boolean;
  failures: string[];
  warnings: string[];
  expected: { tool: string | null; startDate?: string; endDate?: string };
  toolCall: { tool: string; metric: string; startDate: string; endDate: string } | null;
  results: { label: string; expected: number; actual: number | null; pass: boolean }[];
  answer: string | null;
  error: string | null;
  ms: number;
  events: AskEvent[];
}

/** Parse a newline-delimited JSON body into events (blank lines skipped). */
export function parseNdjson(text: string): AskEvent[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as AskEvent);
}

const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 0.005;

/** Compare one question's events with its acceptance entry. */
export function evaluate(a: Acceptance, events: AskEvent[], ms = 0): QuestionReport {
  const failures: string[] = [];
  const warnings: string[] = [];
  const calls = events.filter((e) => e.type === "tool_call");
  const call = calls[0];
  const toolCall = call ? { tool: call.tool ?? call.metric, metric: call.metric, startDate: call.startDate, endDate: call.endDate } : null;
  const resultEvent = events.find((e) => e.type === "tool_result");
  const result = resultEvent?.type === "tool_result" ? resultEvent.result : null;
  const answerEvent = events.find((e) => e.type === "answer");
  const answer = answerEvent?.type === "answer" ? answerEvent.text : null;
  const errorEvent = events.find((e) => e.type === "error");
  const error = errorEvent?.type === "error" ? errorEvent.error : null;

  if (error) failures.push(`Error event: ${error}`);
  if (calls.length > 1) failures.push(`Expected one tool call, got ${calls.length}.`);
  for (const e of events) if (e.type === "tool_error") failures.push(`Tool error: ${e.error}`);

  if (a.tool === null) {
    if (toolCall) failures.push(`Expected no tool call, got ${toolCall.tool}(${toolCall.startDate}, ${toolCall.endDate}).`);
  } else if (!toolCall) {
    failures.push(`Expected ${a.tool}(${a.startDate}, ${a.endDate}), got no tool call.`);
  } else {
    if (toolCall.tool !== a.tool) failures.push(`Expected tool ${a.tool}, got ${toolCall.tool}.`);
    if (a.startDate && toolCall.startDate !== a.startDate) failures.push(`Expected start_date ${a.startDate}, got ${toolCall.startDate}.`);
    if (a.endDate && toolCall.endDate !== a.endDate) failures.push(`Expected end_date ${a.endDate}, got ${toolCall.endDate}.`);
  }

  const results = a.checks.map((c) => {
    const actual = result ? c.actual(result) : null;
    const pass = near(actual, c.expected);
    if (!pass) failures.push(`${c.label}: expected ${c.expected}, got ${actual ?? "nothing"}.`);
    return { label: c.label, expected: c.expected, actual, pass };
  });

  if (!answer) failures.push("No written answer.");
  for (const m of a.answerMentions ?? []) if (answer && !answer.includes(m)) warnings.push(`Answer does not mention "${m}".`);

  return {
    question: a.question,
    pass: failures.length === 0,
    failures,
    warnings,
    expected: { tool: a.tool, startDate: a.startDate, endDate: a.endDate },
    toolCall,
    results,
    answer,
    error,
    ms,
    events,
  };
}

export type Transport = (baseUrl: string, path: string, body: string) => Promise<{ status: number; text: string }>;

/** Plain HTTPS POST. Sends the Vercel protection-bypass header when a secret is given. */
export function fetchTransport(bypassSecret?: string): Transport {
  return async (baseUrl, path, body) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (bypassSecret) headers["x-vercel-protection-bypass"] = bypassSecret;
    const res = await fetch(new URL(path, baseUrl), { method: "POST", headers, body, redirect: "manual" });
    return { status: res.status, text: await res.text() };
  };
}

/**
 * POST through `vercel curl`, which handles Vercel Authentication for a logged-in
 * user with access to the project. Needs the Vercel CLI and a linked project folder.
 */
export function vercelCliTransport(cwd: string): Transport {
  return (baseUrl, path, body) =>
    new Promise((resolve, reject) => {
      // Async spawn, so several questions can run at once.
      const child = spawn(
        "vercel",
        ["curl", path, "--deployment", baseUrl, "--yes", "-s", "-X", "POST", "-H", "Content-Type: application/json", "--data", body],
        { cwd },
      );
      let text = "";
      child.stdout.setEncoding("utf8").on("data", (d: string) => (text += d));
      child.stderr.resume();
      child.on("error", reject);
      child.on("close", (code) => {
        // vercel curl prints only the body; a protection page means access was refused.
        const status = /"code"\s*:\s*"40[13]"|Protected deployment/.test(text) ? 401 : code === 0 ? 200 : 500;
        resolve({ status, text });
      });
    });
}

/** True when a response is Vercel's login/protection wall rather than the app. */
export function isProtectionWall(status: number, text: string): boolean {
  return status === 401 || status === 403 || (status >= 300 && status < 400) || /Protected deployment|vercel_auth/i.test(text.slice(0, 500));
}

export async function askQuestion(transport: Transport, baseUrl: string, a: Acceptance): Promise<QuestionReport> {
  const started = Date.now();
  const { status, text } = await transport(baseUrl, "/api/ask-about-orders", JSON.stringify({ question: a.question }));
  if (status !== 200) {
    return evaluate(a, [{ type: "error", error: `HTTP ${status}: ${text.slice(0, 200)}` }], Date.now() - started);
  }
  let events: AskEvent[];
  try {
    events = parseNdjson(text);
  } catch {
    events = [{ type: "error", error: `Response was not NDJSON: ${text.slice(0, 200)}` }];
  }
  return evaluate(a, events, Date.now() - started);
}

/** Run `fn` over items with at most `limit` in flight, keeping input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}
