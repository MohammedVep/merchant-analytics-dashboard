"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { BreakdownResult, KpiResult, MetricResult, TableResult, TimeseriesResult } from "@/lib/metrics";
import { fmt, RangeLabel } from "./MetricCard";

export type ChartType = "bar" | "line" | "card" | "table";

const tooltipStyle = {
  background: "var(--surface-2)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--text-primary)",
  fontSize: 12,
};
const axisTick = { fill: "var(--text-secondary)", fontSize: 11 };

function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function basisText(basis: MetricResult["dateBasis"]) {
  return basis === "return_date" ? "by return date" : basis === "order_date" ? "by order date" : "sales by order date · refunds by return date";
}

/** One answer chart. The chart type comes from the tool; the data comes from the metric function. */
export function OrderChart({ result, chart }: { result: MetricResult; chart?: ChartType }) {
  const type: ChartType = chart ?? (result.kind === "breakdown" ? "bar" : result.kind === "timeseries" ? "line" : result.kind === "table" ? "table" : "card");
  return (
    <figure className="card flex flex-col gap-3">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{result.label}</span>
        <RangeLabel startDate={result.startDate} endDate={result.endDate} />
      </figcaption>
      {type === "bar" && result.kind === "breakdown" && <BarView result={result} />}
      {type === "line" && result.kind === "timeseries" && <LineView result={result} />}
      {type === "card" && result.kind === "kpi" && <CardView result={result} />}
      {type === "table" && result.kind === "table" && <TableView result={result} />}
      {(type === "bar" || type === "line") && <DataTable result={result} />}
      <footer className="flex flex-wrap gap-2 text-[11px] text-[var(--text-secondary)]">
        <span className="rounded-full border border-[var(--border)] px-2 py-0.5">{basisText(result.dateBasis)}</span>
        <span>{result.rowsMatched} spreadsheet row{result.rowsMatched === 1 ? "" : "s"}</span>
        {result.notes.map((n) => (
          <span key={n} className="basis-full">{n}</span>
        ))}
      </footer>
    </figure>
  );
}

function Empty() {
  return <p className="py-4 text-sm text-[var(--text-secondary)]">No orders in this range.</p>;
}

function BarView({ result }: { result: BreakdownResult }) {
  if (result.rows.length === 0 || result.rows.every((r) => r.value === 0)) return <Empty />;
  const labelWidth = Math.min(200, Math.max(90, Math.max(...result.rows.map((r) => r.label.length)) * 7));
  return (
    <div style={{ height: Math.max(90, result.rows.length * 34 + 16) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={result.rows} layout="vertical" margin={{ top: 0, right: 64, bottom: 0, left: 0 }} barCategoryGap={4}>
          <XAxis type="number" hide domain={[0, "dataMax"]} />
          <YAxis type="category" dataKey="label" width={labelWidth} tickLine={false} axisLine={false} tick={{ fill: "var(--text-secondary)", fontSize: 12 }} />
          <Tooltip
            cursor={{ fill: "var(--hover)" }}
            contentStyle={tooltipStyle}
            formatter={(v, _n, item) => [`${fmt(Number(v), result.unit)}${item?.payload?.secondary ? ` · ${item.payload.secondary}` : ""}`, result.label]}
          />
          <Bar
            dataKey="value"
            fill="var(--series-1)"
            radius={[0, 4, 4, 0]}
            maxBarSize={24}
            isAnimationActive={false}
            label={{ position: "right", fill: "var(--text-secondary)", fontSize: 12, formatter: (v: unknown) => fmt(Number(v), result.unit, true) }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function LineView({ result }: { result: TimeseriesResult }) {
  const total = result.points.reduce((a, p) => a + p.value, 0);
  if (result.points.every((p) => p.value === 0)) return <Empty />;
  return (
    <div className="flex flex-col gap-1">
      <div className="text-sm text-[var(--text-secondary)]">
        Total <span className="font-semibold tabular-nums text-[var(--text-primary)]">{fmt(Math.round(total * 100) / 100, result.unit)}</span>
      </div>
      <div className="h-60">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={result.points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--grid)" />
            <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={28} tickLine={false} axisLine={{ stroke: "var(--grid)" }} tick={axisTick} />
            <YAxis width={56} allowDecimals={result.unit === "currency"} tickFormatter={(v) => fmt(Number(v), result.unit, true)} tickLine={false} axisLine={false} tick={axisTick} />
            <Tooltip
              contentStyle={tooltipStyle}
              labelFormatter={(l) => shortDate(String(l))}
              formatter={(v) => [fmt(Number(v), result.unit), result.label]}
              cursor={{ stroke: "var(--text-secondary)", strokeDasharray: "3 3" }}
            />
            <Line type="linear" dataKey="value" stroke="var(--series-1)" strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: "var(--surface-1)", strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function CardView({ result }: { result: KpiResult }) {
  return (
    <div>
      <div className="text-4xl font-semibold tabular-nums tracking-tight">{fmt(result.value, result.unit)}</div>
      {result.breakdown && (
        <dl className="mt-2 space-y-0.5 text-xs text-[var(--text-secondary)]">
          {result.breakdown.map((b) => (
            <div key={b.label} className="flex justify-between gap-4">
              <dt>{b.label}</dt>
              <dd className="tabular-nums">{fmt(b.value, b.unit)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function TableView({ result }: { result: TableResult }) {
  if (result.rows.length === 0) return <Empty />;
  return (
    <div className="max-h-96 overflow-auto">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-[var(--surface-1)] text-xs text-[var(--text-secondary)]">
          <tr>
            {result.columns.map((c) => (
              <th key={c} className="border-b border-[var(--border)] py-2 pr-4 font-medium">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, i) => (
            <tr key={i} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--hover)]">
              {row.map((cell, j) => (
                <td key={j} className={`py-2 pr-4 ${typeof cell === "number" ? "text-right tabular-nums" : ""}`}>
                  {typeof cell === "number" ? fmt(cell, "currency") : cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Table view of a chart's values, for screen readers and exact numbers. */
function DataTable({ result }: { result: MetricResult }) {
  let rows: [string, string][] = [];
  if (result.kind === "breakdown") rows = result.rows.map((r) => [r.label, fmt(r.value, result.unit) + (r.secondary ? ` · ${r.secondary}` : "")]);
  if (result.kind === "timeseries") rows = result.points.filter((p) => p.value !== 0).map((p) => [p.date, fmt(p.value, result.unit)]);
  if (rows.length === 0) return null;
  return (
    <details className="text-xs text-[var(--text-secondary)]">
      <summary className="cursor-pointer select-none">Show as table</summary>
      <table className="mt-2 w-full text-left">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-[var(--border)] last:border-0">
              <td className="py-1 pr-4">{k}</td>
              <td className="py-1 text-right tabular-nums text-[var(--text-primary)]">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {result.kind === "timeseries" && <p className="mt-1">Days not listed had 0.</p>}
    </details>
  );
}

/** Body heights that match each finished chart, so the chart takes the placeholder's place without a jump. */
const PLACEHOLDER_HEIGHT: Record<ChartType, number> = { bar: 230, line: 268, card: 48, table: 300 };

/**
 * Shown in the exact spot where the chart will appear, in the same card, until
 * the chart is ready. The finished OrderChart replaces it.
 */
export function ChartPlaceholder({ chart, label, startDate, endDate }: { chart?: ChartType; label?: string; startDate?: string; endDate?: string }) {
  const height = PLACEHOLDER_HEIGHT[chart ?? "line"];
  return (
    <figure className="card flex flex-col gap-3" role="status" aria-live="polite" aria-busy="true">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label ?? "Your chart"}</span>
        {startDate && endDate && <RangeLabel startDate={startDate} endDate={endDate} />}
      </figcaption>
      <div className="relative flex items-center justify-center overflow-hidden rounded-lg bg-[var(--hover)]" style={{ height }}>
        <div className="absolute inset-0 motion-safe:animate-pulse bg-[var(--grid)] opacity-40" aria-hidden />
        <p className="relative flex items-center gap-2 text-sm text-[var(--text-secondary)]">
          <span className="inline-block h-3 w-3 rounded-full border-2 border-[var(--series-1)] border-t-transparent motion-safe:animate-spin" aria-hidden />
          Getting your chart ready…
        </p>
      </div>
    </figure>
  );
}
