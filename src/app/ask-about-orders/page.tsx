"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChartPlaceholder, OrderChart, type ChartType } from "@/components/OrderChart";
import type { AskEvent } from "@/lib/agent";
import type { MetricResult } from "@/lib/metrics";

interface Config {
  today: string;
  referenceDate: string;
  dataset: string;
  coverage: { start: string; end: string };
  rowCount: number;
  askEndpoint: "/api/chat" | "/api/ask";
}

interface Turn {
  id: number;
  question: string;
  status: string | null;
  call?: { tool: string; startDate: string; endDate: string; chart?: ChartType; label?: string };
  /** True once we know this answer will have no chart (tool error). */
  noChart?: boolean;
  result?: MetricResult;
  chart?: ChartType;
  text: string;
  error?: string;
  done: boolean;
}

const SUGGESTIONS = [
  "Sales by week for the last 8 weeks",
  "How many orders did we process per day in October?",
  "Show returns by product",
  "Why are customers returning items?",
  "Are loyal customers coming back over back to school and Halloween?",
  "Which orders are still unfulfilled?",
  "Sales by channel this month",
  "How many units did we sell last week?",
];

/** Show the chart placeholder while a chart may still come: not finished, no error, and no text-only reply. */
function waitingForChart(t: Turn): boolean {
  if (t.done || t.noChart || t.error) return false;
  // Text before any tool call means the model answered without a chart (e.g. ROAS).
  return !(t.text && !t.call);
}

export default function AskAboutOrdersPage() {
  const [config, setConfig] = useState<Config | null>(null);
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then(setConfig).catch(() => setConfig(null));
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns]);

  const chatReady = config?.askEndpoint === "/api/chat";

  // A link like /ask-about-orders?q=Show+returns+by+product asks that question on load.
  const askedFromLink = useRef(false);
  useEffect(() => {
    if (!chatReady || askedFromLink.current) return;
    const q = new URLSearchParams(window.location.search).get("q");
    if (q) {
      askedFromLink.current = true;
      void ask(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatReady]);

  function update(id: number, patch: (t: Turn) => Partial<Turn>) {
    setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)));
  }

  async function ask(q: string) {
    const text = q.trim();
    if (!text || busy) return;
    const id = nextId.current++;
    setQuestion("");
    setBusy(true);
    setTurns((ts) => [...ts, { id, question: text, status: "Starting…", text: "", done: false }]);
    try {
      const res = await fetch("/api/ask-about-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text }),
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) handle(id, JSON.parse(line) as AskEvent);
        }
      }
    } catch (e) {
      update(id, () => ({ error: e instanceof Error ? e.message : String(e) }));
    } finally {
      update(id, () => ({ status: null, done: true }));
      setBusy(false);
    }
  }

  function handle(id: number, e: AskEvent) {
    switch (e.type) {
      case "status":
        update(id, () => ({ status: e.message }));
        break;
      case "tool_call":
        update(id, () => ({ call: { tool: e.tool ?? e.metric, startDate: e.startDate, endDate: e.endDate, chart: e.chart, label: e.label } }));
        break;
      case "tool_result":
        update(id, () => ({ result: e.result, chart: e.chart }));
        break;
      case "tool_error":
        update(id, (t) => ({ error: t.error ?? e.error, noChart: true }));
        break;
      case "text_delta":
        update(id, (t) => ({ text: t.text + e.text }));
        break;
      case "answer":
        update(id, () => ({ text: e.text }));
        break;
      case "error":
        update(id, () => ({ error: e.error }));
        break;
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Ask about orders</h1>
          <Link href="/" className="text-sm text-[var(--series-1)] hover:underline">
            ← Dashboard
          </Link>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">
          Type a question about your orders. Each answer looks up one metric with exact start and end dates and draws it as a chart.
          {config && (
            <>
              {" "}Data: {config.dataset} ({config.rowCount} line items, {config.coverage.start} → {config.coverage.end}). Reference date{" "}
              <span className="font-mono">{config.referenceDate}</span>: &quot;last week&quot; and &quot;this month&quot; count back from it and end the day before it.
            </>
          )}
        </p>
      </header>

      {config && !chatReady && (
        <p className="rounded-lg border border-[var(--border)] bg-[var(--hover)] p-3 text-sm">
          Set <code className="font-mono">OPENROUTER_API_KEY</code> and <code className="font-mono">OPENROUTER_MODEL</code> in <code className="font-mono">.env</code> and restart to ask questions.
        </p>
      )}

      <section className="flex flex-1 flex-col gap-6" aria-live="polite">
        {turns.length === 0 && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-[var(--text-secondary)]">Try one of these:</p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="chip" disabled={busy || !chatReady} onClick={() => ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t) => (
          <article key={t.id} className="flex flex-col gap-3">
            <p className="self-end rounded-2xl bg-[var(--series-1)] px-4 py-2 text-sm text-white">{t.question}</p>
            {/*
              The chart's spot comes first, right under the question, so nothing above it changes while it loads:
              a "Getting your chart ready" box in the same card until the chart is ready, then the chart in its place.
              The tool call and the answer text go below it.
            */}
            {t.result ? (
              <OrderChart key="chart" result={t.result} chart={t.chart} />
            ) : (
              waitingForChart(t) && <ChartPlaceholder key="chart" chart={t.call?.chart} label={t.call?.label} startDate={t.call?.startDate} endDate={t.call?.endDate} />
            )}
            {t.call && (
              <p className="font-mono text-xs text-[var(--text-secondary)]">
                {t.call.tool}({t.call.startDate}, {t.call.endDate}){t.result ? " ✓" : " …"}
              </p>
            )}
            {t.text && <p className="whitespace-pre-wrap text-sm leading-relaxed">{t.text}</p>}
            {t.error && <p className="rounded-lg border border-[var(--critical)] p-3 text-sm text-[var(--critical)]">{t.error}</p>}
          </article>
        ))}
        <div ref={endRef} />
      </section>

      <form
        className="sticky bottom-0 flex gap-2 border-t border-[var(--border)] bg-[var(--surface-0)] py-4"
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
      >
        <label htmlFor="order-question" className="sr-only">
          Your question
        </label>
        <input
          id="order-question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. Show returns by product last 30 days"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm outline-none focus:border-[var(--series-1)]"
          disabled={busy || !chatReady}
          autoFocus
        />
        <button type="submit" disabled={busy || !chatReady || !question.trim()} className="btn-primary">
          {busy ? "Working…" : "Ask"}
        </button>
      </form>
    </main>
  );
}
