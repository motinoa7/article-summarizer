import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { describeError, log } from "@/lib/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/**
 * Can the function reach the database? One count query, nothing else.
 * A daily cron calls it (vercel.json), so a broken connection shows up in the
 * logs before a visitor finds it. It reveals a row count and costs no model call.
 */
export async function GET() {
  const started = Date.now();
  try {
    const { count, error } = await db()
      .from("summaries")
      .select("id", { count: "exact", head: true });
    if (error) throw error;
    return NextResponse.json(
      { ok: true, summaries: count ?? 0, ms: Date.now() - started },
      { headers: NO_STORE },
    );
  } catch (error) {
    log("error", "health_failed", { ms: Date.now() - started, message: describeError(error) });
    return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE });
  }
}
