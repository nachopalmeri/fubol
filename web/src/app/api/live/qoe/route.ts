import { clientIp, json, requireSession, route } from "@/lib/api";
import { logger } from "@/lib/logger";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NUMBERS = ["startupMs", "watchedMs", "stalls", "stallMs", "rebufferPct", "stallsPerHour", "switches", "errors"] as const;

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;
}

/**
 * One quality line per live copy watched: start-up time, stalls, time spent
 * waiting, and why the copy was left. It goes to the structured log, which
 * is enough to read a baseline (p50/p95) with `vercel logs` and costs no
 * storage. No personal data: the channel, the upstream host and numbers.
 */
export const POST = route("live_qoe", async (request) => {
  await requireSession("live");
  if (!rateLimit(`live_qoe:${clientIp(request)}`, 60, 60_000)) return json({ ok: false }, { status: 429 });
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false }, { status: 400 });
  }
  const line: Record<string, unknown> = {
    channel: text(body.channel, 120),
    host: text(body.host, 120),
    label: text(body.label, 80),
    reason: text(body.reason, 80),
  };
  for (const key of NUMBERS) {
    const value = body[key];
    line[key] = typeof value === "number" && Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
  }
  // A report with no reason and no start-up says nothing; do not log noise.
  if (!line.reason && line.startupMs === null) return json({ ok: true, ignored: true });
  logger.info("live_qoe", line);
  return json({ ok: true });
});
