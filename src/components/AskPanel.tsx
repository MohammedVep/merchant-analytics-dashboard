"use client";

import { useState } from "react";
import type { AskEvent } from "@/lib/agent";
import type { MetricResult } from "@/lib/metrics";
import { MetricCard } from "./MetricCard";

interface Call {
  id: string;
  name: string;
  tool?: string;
  startDate?: string;
  endDate?: string;
  result?: MetricResult;
  error?: string;
}

const ANTHROPIC_SUGGESTIONS = [
  "How did last week go?",
  "What were refunds this month, and why were items returned?",
  "Compare total sales in August vs September 2025 by channel",
  "Which products sold best this month?",
];

const CHAT_SUGGESTIONS = [
  "How were customer sales over back to school?",
  "Are loyal customers coming back for back to school and Halloween?",
  "Why are customers returning items this month?",
  "Which items came back last week?",
];

export function AskPanel({ today, aiEnabled, endpoint = "/api/ask" }: { today: string; aiEnabled: boolean; endpoint?: "/api/chat" | "/api/ask" }) {
  const isChat = endpoint === "/api/chat";
  const SUGGESTIONS = isChat ? CHAT_SUGGESTIONS : ANTHROPIC_SUGGESTIONS;
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [calls, setCalls] = useState<Call[]>([]);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(q: string) {
    if (!q.trim() || busy) return;
    setQuestion(q);
    setBusy(true);
    setCalls([]);
    setAnswer(null);
    setError(null);
    setStatus("Starting…");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, today }),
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
          if (line) handle(JSON.parse(line) as AskEvent);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  function handle(e: AskEvent) {
    switch (e.type) {
      case "status":
        setStatus(e.message);
        break;
      case "tool_call":
        setCalls((cs) => [...cs, { id: e.id, name: e.metric, tool: e.tool, startDate: e.startDate, endDate: e.endDate }]);
        break;
      case "tool_result":
        setCalls((cs) => cs.map((c) => (c.id === e.id ? { ...c, result: e.result } : c)));
        break;
      case "tool_error":
        setCalls((cs) => (cs.some((c) => c.id === e.id) ? cs.map((c) => (c.id === e.id ? { ...c, error: e.error } : c)) : [...cs, { id: e.id, name: e.metric, error: e.error }]));
        break;
      case "text_delta":
        setAnswer((a) => (a ?? "") + e.text);
        break;
      case "answer":
        setAnswer(e.text);
        break;
      case "error":
        setError(e.error);
        break;
    }
  }

  return (
    <section className="card flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold">Ask the dashboard</h2>
        <p className="text-sm text-[var(--text-secondary)]">
          {isChat
            ? "Ask about customer returns, customer sales or loyalty rates. The model makes one tool call with an exact start and end date, and the answer streams in."
            : "Claude picks the metrics, calls one function per metric with an exact start and end date, and builds the cards below from the results."} Relative dates resolve against today = <span className="font-mono">{today}</span>.
        </p>
      </div>

      {!aiEnabled && (
        <p className="rounded-lg border border-[var(--border)] bg-[var(--hover)] p-3 text-sm">
          Set <code className="font-mono">OPENROUTER_API_KEY</code> and <code className="font-mono">OPENROUTER_MODEL</code> (or <code className="font-mono">ANTHROPIC_API_KEY</code>) in <code className="font-mono">.env</code> and restart to enable questions. The overview above works without it.
        </p>
      )}

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          run(question);
        }}
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. What were net sales last week?"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm outline-none focus:border-[var(--series-1)]"
          disabled={busy}
        />
        <button type="submit" disabled={busy || !question.trim()} className="btn-primary">
          {busy ? "Working…" : "Ask"}
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" onClick={() => run(s)} disabled={busy} className="chip">
            {s}
          </button>
        ))}
      </div>

      {status && <p className="text-sm text-[var(--text-secondary)]">{status}</p>}

      {calls.length > 0 && (
        <ol className="flex flex-wrap gap-2 text-xs">
          {calls.map((c) => (
            <li key={c.id} className="rounded-md border border-[var(--border)] px-2 py-1 font-mono">
              {c.tool ?? `get_${c.name}`}({c.startDate ?? "?"}, {c.endDate ?? "?"}){c.error ? ` ✕ ${c.error}` : c.result ? " ✓" : " …"}
            </li>
          ))}
        </ol>
      )}

      {answer && <p className="whitespace-pre-wrap rounded-lg bg-[var(--hover)] p-3 text-sm leading-relaxed">{answer}</p>}
      {error && <p className="rounded-lg border border-[var(--critical)] p-3 text-sm text-[var(--critical)]">{error}</p>}

      {calls.some((c) => c.result) && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {calls.filter((c) => c.result).map((c) => <MetricCard key={c.id} result={c.result!} />)}
        </div>
      )}
    </section>
  );
}
