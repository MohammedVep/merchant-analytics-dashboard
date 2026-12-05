import { NextResponse, type NextRequest } from "next/server";
import { DateRangeError } from "@/lib/dates";
import { isMetricName, runMetric } from "@/lib/metrics";

export const runtime = "nodejs";

/** GET /api/metrics/{metric}?start=YYYY-MM-DD&end=YYYY-MM-DD — runs exactly one metric function. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/metrics/[metric]">) {
  const { metric } = await ctx.params;
  if (!isMetricName(metric)) {
    return NextResponse.json({ error: `Unknown metric "${metric}"` }, { status: 404 });
  }
  const start = req.nextUrl.searchParams.get("start");
  const end = req.nextUrl.searchParams.get("end");
  try {
    return NextResponse.json(runMetric(metric, start ?? "", end ?? ""));
  } catch (err) {
    if (err instanceof DateRangeError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
