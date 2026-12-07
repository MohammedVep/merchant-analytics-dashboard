/**
 * Live acceptance check: sends every acceptance question to a deployed
 * /ask-about-orders, saves each tool call and answer, and fails if a tool, a
 * date or a reference number (like $543.50 for last week) doesn't match.
 *
 *   npm run check:live -- https://<deployment>.vercel.app
 *   LIVE_URL=https://<deployment>.vercel.app npm run check:live
 *
 * Protected Vercel previews:
 *   - set VERCEL_AUTOMATION_BYPASS_SECRET (Project Settings → Deployment Protection →
 *     Protection Bypass for Automation) to send the bypass header, or
 *   - be logged in with the Vercel CLI in this (linked) folder: the script then
 *     falls back to `vercel curl`, which handles Vercel Authentication.
 *
 * Results are saved to live-checks/<timestamp>.json (and live-checks/latest.json).
 * Exit code 0 = every question passed, 1 = at least one failed, 2 = could not run.
 */
import fs from "node:fs";
import path from "node:path";
import { ACCEPTANCE } from "./acceptance";
import { askQuestion, fetchTransport, isProtectionWall, mapLimit, vercelCliTransport, type Transport } from "./live-check-lib";

async function main() {
  const args = process.argv.slice(2);
  const url = args.find((a) => /^https?:\/\//.test(a)) ?? process.env.LIVE_URL;
  if (!url) {
    console.error("Usage: npm run check:live -- https://<deployment>.vercel.app   (or set LIVE_URL)");
    process.exit(2);
  }
  const only = args.find((a) => a.startsWith("--only="))?.slice(7).toLowerCase();
  const concurrency = Number(args.find((a) => a.startsWith("--concurrency="))?.slice(14) ?? 3) || 3;
  const questions = only ? ACCEPTANCE.filter((a) => a.question.toLowerCase().includes(only)) : ACCEPTANCE;
  const base = url.replace(/\/+$/, "");

  // Pick a transport: plain fetch (with bypass secret if set), or `vercel curl` for protected previews.
  const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  let transport: Transport = fetchTransport(secret);
  let via = secret ? "fetch + protection bypass header" : "fetch";
  const probe = await transport(base, "/api/ask-about-orders", JSON.stringify({ question: "" })).catch((e: Error) => ({ status: 0, text: e.message }));
  if (isProtectionWall(probe.status, probe.text)) {
    if (secret) {
      console.error(`The deployment refused the bypass secret (HTTP ${probe.status}). Check VERCEL_AUTOMATION_BYPASS_SECRET.`);
      process.exit(2);
    }
    transport = vercelCliTransport(process.cwd());
    via = "vercel curl (deployment is protected)";
  } else if (probe.status === 0) {
    console.error(`Could not reach ${base}: ${probe.text}`);
    process.exit(2);
  }

  console.log(`Checking ${questions.length} questions against ${base}\nvia ${via}\n`);
  const reports = await mapLimit(questions, concurrency, async (a) => {
    const r = await askQuestion(transport, base, a);
    const call = r.toolCall ? `${r.toolCall.tool}(${r.toolCall.startDate}, ${r.toolCall.endDate})` : "no tool call";
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${a.question}\n      ${call}  ${(r.ms / 1000).toFixed(1)}s`);
    for (const f of r.failures) console.log(`      ✗ ${f}`);
    for (const w of r.warnings) console.log(`      ! ${w}`);
    return r;
  });

  const passed = reports.filter((r) => r.pass).length;
  const out = {
    url: base,
    via,
    ranAt: new Date().toISOString(),
    referenceDate: "2025-10-27",
    passed,
    failed: reports.length - passed,
    questions: reports,
  };
  const dir = path.join(process.cwd(), "live-checks");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${out.ranAt.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  fs.writeFileSync(path.join(dir, "latest.json"), JSON.stringify(out, null, 2));

  console.log(`\n${passed}/${reports.length} passed. Saved ${path.relative(process.cwd(), file)}`);
  process.exit(passed === reports.length ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
