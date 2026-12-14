"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type Status = { kind: "ok" | "error"; text: string } | null;

/**
 * The only client component. It knows one thing about the backend: the path
 * of the route. No keys, no database client and no model call live here.
 */
export default function SummarizeForm() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !url.trim()) return;
    setBusy(true);
    setStatus(null);

    try {
      const response = await fetch("/api/summarize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data: { error?: string; cached?: boolean } = await response.json().catch(() => ({}));

      if (!response.ok) {
        setStatus({ kind: "error", text: data.error ?? `The request failed (${response.status}).` });
        return;
      }

      setStatus({
        kind: "ok",
        text: data.cached ? "Already saved. Showing the stored summary." : "Summarized and saved.",
      });
      setUrl("");
      router.refresh(); // re-read the list from the database on the server
    } catch {
      setStatus({ kind: "error", text: "Network error. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="form">
      <label htmlFor="url">Article link</label>
      <div className="row">
        <input
          id="url"
          name="url"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://example.com/an-article"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          disabled={busy}
          required
        />
        <button type="submit" disabled={busy}>
          {busy ? "Summarizing…" : "Summarize"}
        </button>
      </div>
      <p className={`status ${status?.kind ?? ""}`} role="status" aria-live="polite">
        {busy ? "Fetching the page and asking the model. This takes a few seconds." : status?.text}
      </p>
    </form>
  );
}
