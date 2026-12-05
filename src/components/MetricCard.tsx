"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MetricResult, Unit } from "@/lib/metrics";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const moneyShort = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function fmt(value: number | null, unit: Unit, short = false): string {
  if (value === null) return "—";
  if (unit === "currency") return (short ? moneyShort : money).format(value);
  return value.toLocaleString("en-US");
}

function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function RangeLabel({ startDate, endDate }: { startDate: string; endDate: string }) {
  return (
    <span className="font-mono text-xs text-[var(--text-secondary)]">
      {startDate === endDate ? startDate : `${startDate} → ${endDate}`}
    </span>
  );
}

function BasisTag({ basis }: { basis: MetricResult["dateBasis"] }) {
  const text = basis === "return_date" ? "by return date" : basis === "order_date" ? "by order date" : "orders by order date · refunds by return date";
  return <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">{text}</span>;
}

const tooltipStyle = {
  background: "var(--surface-2)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--text-primary)",
  fontSize: 12,
};

export function MetricCard({ result, wide }: { result: MetricResult; wide?: boolean }) {
  const span = wide || result.kind === "timeseries" || result.kind === "table" ? "md:col-span-2 xl:col-span-3" : result.kind === "breakdown" ? "md:col-span-1 xl:col-span-1" : "";
  return (
    <section className={`card flex flex-col gap-3 ${span}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-[var(--text-secondary)]">{result.label}</h3>
        <RangeLabel startDate={result.startDate} endDate={result.endDate} />
      </header>
      <Body result={result} />
      <footer className="mt-auto flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
        <BasisTag basis={result.dateBasis} />
        <span>{result.rowsMatched} CSV row{result.rowsMatched === 1 ? "" : "s"}</span>
        {result.notes.map((n) => (
          <span key={n} className="basis-full">{n}</span>
        ))}
      </footer>
    </section>
  );
}

function Body({ result }: { result: MetricResult }) {
  switch (result.kind) {
    case "kpi":
      return (
        <div>
          <div className="text-3xl font-semibold tabular-nums tracking-tight">{fmt(result.value, result.unit)}</div>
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

    case "breakdown":
      if (result.rows.length === 0) return <Empty />;
      return (
        <div style={{ height: Math.max(80, result.rows.length * 34 + 16) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={result.rows} layout="vertical" margin={{ top: 0, right: 56, bottom: 0, left: 0 }} barCategoryGap={6}>
              <XAxis type="number" hide />
              <YAxis type="category" dataKey="label" width={150} tickLine={false} axisLine={false} tick={{ fill: "var(--text-secondary)", fontSize: 12 }} />
              <Tooltip
                cursor={{ fill: "var(--hover)" }}
                contentStyle={tooltipStyle}
                formatter={(v, _n, item) => [`${fmt(Number(v), result.unit)}${item?.payload?.secondary ? ` · ${item.payload.secondary}` : ""}`, result.label]}
              />
              <Bar
                dataKey="value"
                fill="var(--series-1)"
                radius={[0, 4, 4, 0]}
                maxBarSize={22}
                isAnimationActive={false}
                label={{ position: "right", fill: "var(--text-secondary)", fontSize: 12, formatter: (v: unknown) => fmt(Number(v), result.unit, true) }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      );

    case "timeseries": {
      const total = result.points.reduce((a, p) => a + p.value, 0);
      if (total === 0) return <Empty />;
      return (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={result.points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="fillSeries" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--series-1)" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="var(--series-1)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={24} tickLine={false} axisLine={{ stroke: "var(--grid)" }} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
              <YAxis width={56} tickFormatter={(v) => fmt(Number(v), result.unit, true)} tickLine={false} axisLine={false} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(l) => shortDate(String(l))}
                formatter={(v) => [fmt(Number(v), result.unit), "Total sales"]}
                cursor={{ stroke: "var(--text-secondary)", strokeDasharray: "3 3" }}
              />
              <Area type="linear" dataKey="value" stroke="var(--series-1)" strokeWidth={2} fill="url(#fillSeries)" activeDot={{ r: 4 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      );
    }

    case "table":
      if (result.rows.length === 0) return <Empty />;
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-[var(--text-secondary)]">
              <tr>
                {result.columns.map((c) => (
                  <th key={c} className={`border-b border-[var(--border)] py-2 pr-4 font-medium ${c === "Refund" ? "text-right" : ""}`}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, i) => (
                <tr key={i} className="border-b border-[var(--border)] last:border-0">
                  {row.map((cell, j) => (
                    <td key={j} className={`py-2 pr-4 ${typeof cell === "number" ? "text-right tabular-nums" : ""}`}>
                      {typeof cell === "number" ? money.format(cell) : cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

function Empty() {
  return <p className="py-4 text-sm text-[var(--text-secondary)]">No rows in this range.</p>;
}

export function CardSkeleton({ label }: { label: string }) {
  return (
    <section className="card flex animate-pulse flex-col gap-3">
      <h3 className="text-sm font-medium text-[var(--text-secondary)]">{label}</h3>
      <div className="h-8 w-1/2 rounded bg-[var(--hover)]" />
    </section>
  );
}
