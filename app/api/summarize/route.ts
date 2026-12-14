import { NextResponse } from "next/server";
import { db, SUMMARY_COLUMNS, type SummaryRow } from "@/lib/db";
import { dominantScript, extractArticle, MAX_MODEL_CHARS, MIN_TEXT_CHARS } from "@/lib/extract";
import { fetchArticle } from "@/lib/fetch-article";
import { MODEL, ProviderError, summarize } from "@/lib/llm";
import { describeError, log } from "@/lib/log";
import { assertNotObviouslyInternal } from "@/lib/net-guard";
import { normalizeUrl, sameSite, UserError } from "@/lib/url";

export const runtime = "nodejs";
export const maxDuration = 30;

// A public page that spends money on every new link needs a ceiling.
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT ?? 150);

export async function POST(request: Request) {
  const requestId = crypto.randomUUID().slice(0, 8);
  const started = Date.now();
  let host = "";

  try {
    const body: unknown = await request.json().catch(() => null);
    const pasted =
      body && typeof body === "object" && typeof (body as { url?: unknown }).url === "string"
        ? (body as { url: string }).url
        : "";
    // 1. Validate: one canonical URL, and no obviously internal target,
    //    before anything else runs.
    const url = normalizeUrl(pasted);
    host = url.hostname;
    assertNotObviouslyInternal(url.hostname);
    const supabase = db();

    // 2. Cache lookup: the same link again is answered from the table.
    //    No fetch, no model call.
    const existing = await supabase
      .from("summaries")
      .select(SUMMARY_COLUMNS)
      .eq("url", url.href)
      .maybeSingle<SummaryRow>();
    if (existing.error) throw existing.error;
    if (existing.data) {
      log("info", "cache_hit", { requestId, host, ms: Date.now() - started });
      return NextResponse.json({ summary: existing.data, cached: true });
    }

    // 3. Spend guard: a ceiling on new summaries per rolling 24 hours.
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const recent = await supabase
      .from("summaries")
      .select("id", { count: "exact", head: true })
      .gte("created_at", since);
    if (recent.error) throw recent.error;
    if ((recent.count ?? 0) >= DAILY_LIMIT) {
      throw new UserError(
        "daily_limit",
        "This demo has reached its daily limit for new summaries. Saved ones still open, and it resets within a day.",
        429,
      );
    }

    // 4. Fetch the page: bounded, and address-checked on every hop.
    const page = await fetchArticle(url);

    //    A link that only redirected inside its own site (http to https, the
    //    bare domain to www) is the same article under its real address, so
    //    that address is the one looked up and saved: two spellings, one row.
    const address = sameSite(url, page.finalUrl) ? page.finalUrl.href : url.href;
    if (address !== url.href) {
      const landed = await supabase
        .from("summaries")
        .select(SUMMARY_COLUMNS)
        .eq("url", address)
        .maybeSingle<SummaryRow>();
      if (landed.error) throw landed.error;
      if (landed.data) {
        log("info", "cache_hit", { requestId, host, ms: Date.now() - started, redirected: true });
        return NextResponse.json({ summary: landed.data, cached: true });
      }
    }

    // 5. Extract its text.
    const article = extractArticle(page.html);
    if (article.text.length < MIN_TEXT_CHARS) {
      throw new UserError(
        "no_text",
        "No readable article text was found. The page may build its content in the browser.",
        422,
      );
    }

    // 6. Summarize: one model call, on the server.
    const result = await summarize(
      article.title,
      article.text.slice(0, MAX_MODEL_CHARS),
      dominantScript(article.text),
    );

    // 7. Save. The unique index on url settles a race between two identical requests.
    const inserted = await supabase
      .from("summaries")
      .insert({ url: address, title: article.title || null, summary: result.summary, model: MODEL })
      .select(SUMMARY_COLUMNS)
      .single<SummaryRow>();

    if (inserted.error) {
      if (inserted.error.code === "23505") {
        const winner = await supabase
          .from("summaries")
          .select(SUMMARY_COLUMNS)
          .eq("url", address)
          .single<SummaryRow>();
        if (winner.error) throw winner.error;
        log("info", "cache_hit", { requestId, host, ms: Date.now() - started, raced: true });
        return NextResponse.json({ summary: winner.data, cached: true });
      }
      throw inserted.error;
    }

    log("info", "summarized", {
      requestId,
      host,
      ms: Date.now() - started,
      chars: article.text.length,
      truncatedPage: page.truncated,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      model: MODEL,
    });
    return NextResponse.json({ summary: inserted.data, cached: false }, { status: 201 });
  } catch (error) {
    const ms = Date.now() - started;

    // The link's fault: say exactly what, so the person can fix it.
    if (error instanceof UserError) {
      log("warn", "refused", { requestId, host, ms, code: error.code });
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }

    // The model service's fault (credit, rate limit, outage). Never blame the link for it.
    if (error instanceof ProviderError) {
      log("error", "provider_error", { requestId, host, ms, status: error.status, detail: error.message, model: MODEL });
      return NextResponse.json(
        {
          error: `The summarizing service is unavailable right now (reference ${requestId}). The link itself is fine.`,
          code: "provider",
        },
        { status: 503 },
      );
    }

    // Ours.
    log("error", "internal_error", {
      requestId,
      host,
      ms,
      message: describeError(error),
    });
    return NextResponse.json(
      { error: `Something went wrong on our side (reference ${requestId}).`, code: "internal" },
      { status: 500 },
    );
  }
}
