import { db, SUMMARY_COLUMNS, type SummaryRow } from "@/lib/db";
import SummarizeForm from "./SummarizeForm";

// Always read the table at request time: a refresh shows what is saved now.
export const dynamic = "force-dynamic";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

async function loadSummaries(): Promise<{ rows: SummaryRow[]; failed: boolean }> {
  try {
    const { data, error } = await db()
      .from("summaries")
      .select(SUMMARY_COLUMNS)
      .order("created_at", { ascending: false })
      .returns<SummaryRow[]>();
    if (error) throw error;
    return { rows: data ?? [], failed: false };
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "list_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return { rows: [], failed: true };
  }
}

export default async function Page() {
  const { rows, failed } = await loadSummaries();

  return (
    <main>
      <header>
        <h1>Article summarizer</h1>
        <p className="lede">
          Paste a link. The server fetches the page, asks a language model for a short summary and
          saves it in Postgres. Everything below is read back from the database.
        </p>
      </header>

      <SummarizeForm />

      <section aria-labelledby="saved-heading">
        <h2 id="saved-heading">
          Saved summaries <span className="count">{failed ? "" : rows.length}</span>
        </h2>

        {failed ? (
          <p className="notice error" role="alert">
            The saved summaries could not be loaded. Refresh to try again.
          </p>
        ) : rows.length === 0 ? (
          <p className="notice">Nothing saved yet. Paste a link above to add the first one.</p>
        ) : (
          <ul className="cards">
            {rows.map((row) => (
              <li key={row.id} className="card">
                <h3 dir="auto">
                  <a href={row.url} target="_blank" rel="noopener noreferrer nofollow">
                    {row.title || hostOf(row.url)}
                  </a>
                </h3>
                <p className="meta">
                  {hostOf(row.url)} · {dateFormat.format(new Date(row.created_at))} UTC
                </p>
                <p className="summary" dir="auto">
                  {row.summary}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer>
        Next.js on Vercel · Supabase Postgres · model calls through Vercel AI Gateway ·{" "}
        <a href="https://github.com/motinoa7/article-summarizer">source and architecture</a>
      </footer>
    </main>
  );
}
