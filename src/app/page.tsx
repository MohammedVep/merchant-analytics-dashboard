"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AskPanel } from "@/components/AskPanel";
import { CardSkeleton, MetricCard } from "@/components/MetricCard";
import { PRESET_LABELS, PRESETS, resolvePreset, type DateRange, type Preset } from "@/lib/dates";
import type { MetricName, MetricResult } from "@/lib/metrics";

interface Config {
  today: string;
  referenceDate: string;
  dataset: string;
  coverage: { start: string; end: string };
  rowCount: number;
  returnedRowCount: number;
  aiEnabled: boolean;
  askEndpoint: "/api/chat" | "/api/ask";
}

/** The overview cards. Each one is a separate call to exactly one metric function. */
const OVERVIEW: { metric: MetricName; label: string }[] = [
  { metric: "total_sales", label: "Total sales" },
  { metric: "net_sales", label: "Net sales" },
  { metric: "orders", label: "Orders" },
  { metric: "average_order_value", label: "Average order value" },
  { metric: "units_sold", label: "Units sold" },
  { metric: "discounts", label: "Discounts" },
  { metric: "refunds", label: "Refunds" },
  { metric: "returns", label: "Returns" },
  { metric: "daily_sales", label: "Daily sales" },
  { metric: "sales_by_channel", label: "Sales by channel" },
  { metric: "sales_by_category", label: "Sales by category" },
  { metric: "top_products", label: "Top products" },
  { metric: "customer_mix", label: "Customer mix" },
  { metric: "fulfillment_status", label: "Fulfillment status" },
  { metric: "returns_by_reason", label: "Returns by reason" },
  { metric: "returned_items", label: "Returned items" },
];

export default function Dashboard() {
  const [config, setConfig] = useState<Config | null>(null);
  const [today, setToday] = useState<string>("");
  const [preset, setPreset] = useState<Preset | "custom">("this_month");
  const [custom, setCustom] = useState<DateRange>({ startDate: "2025-05-01", endDate: "2025-10-31" });
  // Results are keyed by "start|end" so a range change never shows stale cards.
  const [store, setStore] = useState<{ key: string; data: Partial<Record<MetricName, MetricResult>> }>({ key: "", data: {} });

  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then((c: Config) => {
        setConfig(c);
        setToday(c.today);
      });
  }, []);

  const range = useMemo<{ range?: DateRange; error?: string }>(() => {
    if (!today) return {};
    if (preset === "custom") {
      return custom.startDate <= custom.endDate ? { range: custom } : { error: "Start date is after end date." };
    }
    try {
      return { range: resolvePreset(preset, today) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [preset, today, custom]);

  useEffect(() => {
    if (!range.range) return;
    const { startDate, endDate } = range.range;
    const key = `${startDate}|${endDate}`;
    const ctrl = new AbortController();
    for (const { metric } of OVERVIEW) {
      fetch(`/api/metrics/${metric}?start=${startDate}&end=${endDate}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((res: MetricResult) =>
          setStore((prev) => ({ key, data: { ...(prev.key === key ? prev.data : {}), [metric]: res } })),
        )
        .catch(() => {});
    }
    return () => ctrl.abort();
  }, [range.range]);

  const results = range.range && store.key === `${range.range.startDate}|${range.range.endDate}` ? store.data : {};

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Merchant analytics</h1>
          <Link href="/ask-about-orders" className="text-sm text-[var(--series-1)] hover:underline">
            Ask about orders →
          </Link>
        </div>
        {config && (
          <p className="text-sm text-[var(--text-secondary)]">
            {config.dataset} · {config.rowCount} line items ({config.returnedRowCount} returned, all kept) · coverage {config.coverage.start} → {config.coverage.end}
          </p>
        )}
      </header>

      <section className="card flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
            Reference date (fixed)
            <span className="field font-mono text-[var(--text-primary)]">{config?.referenceDate ?? "…"}</span>
          </div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Date range">
            {PRESETS.map((p) => (
              <button key={p} type="button" role="radio" aria-checked={preset === p} onClick={() => setPreset(p)} className={`chip ${preset === p ? "chip-active" : ""}`}>
                {PRESET_LABELS[p]}
              </button>
            ))}
            <button type="button" role="radio" aria-checked={preset === "custom"} onClick={() => setPreset("custom")} className={`chip ${preset === "custom" ? "chip-active" : ""}`}>
              Custom
            </button>
          </div>
          {preset === "custom" && (
            <div className="flex items-end gap-2">
              <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
                Start
                <input type="date" value={custom.startDate} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, startDate: e.target.value }))} className="field" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
                End
                <input type="date" value={custom.endDate} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, endDate: e.target.value }))} className="field" />
              </label>
            </div>
          )}
        </div>
        <p className="text-sm">
          {range.range ? (
            <>
              Showing <span className="font-mono">{range.range.startDate}</span> → <span className="font-mono">{range.range.endDate}</span> (inclusive). Sales by order date, returned rows kept · returns and refunds by return date only.
            </>
          ) : (
            <span className="text-[var(--critical)]">{range.error ?? "Loading…"}</span>
          )}
        </p>
      </section>

      {range.range && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {OVERVIEW.slice(0, 8).map(({ metric, label }) =>
            results[metric] ? <MetricCard key={metric} result={results[metric]!} /> : <CardSkeleton key={metric} label={label} />,
          )}
        </div>
      )}

      {range.range && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {OVERVIEW.slice(8).map(({ metric, label }) =>
            results[metric] ? <MetricCard key={metric} result={results[metric]!} /> : <CardSkeleton key={metric} label={label} />,
          )}
        </div>
      )}

      {config && today && <AskPanel today={today} aiEnabled={config.aiEnabled} endpoint={config.askEndpoint} />}

      <footer className="pb-4 text-xs text-[var(--text-secondary)]">
        Rules: “Last week” = 7 days ago → yesterday. “This month” = the 1st → yesterday. Every card is one metric function called with an exact start and end date.
      </footer>
    </main>
  );
}
