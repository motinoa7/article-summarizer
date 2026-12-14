import { assertPublicHost } from "./net-guard";
import { normalizeUrl, UserError } from "./url";

const MAX_BYTES = 2_000_000; // read at most 2 MB of any page
const TIMEOUT_MS = 10_000; // for the whole fetch, redirects included
const MAX_REDIRECTS = 4;

// An honest crawler-style identity. Some sites refuse it; that is their call.
const USER_AGENT =
  "Mozilla/5.0 (compatible; ArticleSummarizerDemo/1.0; +https://github.com/motinoa7/article-summarizer)";

export type FetchedPage = { finalUrl: URL; html: string; truncated: boolean };

/**
 * Fetch a page the way a careful server should fetch a stranger's link:
 * every hop is checked against the address guard, redirects are followed by
 * hand, and the time, the size and the content type are all bounded.
 */
export async function fetchArticle(start: URL): Promise<FetchedPage> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = start;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url.hostname);

    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        signal,
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5",
          "accept-language": "en,he;q=0.8",
        },
      });
    } catch (error) {
      throw toUserError(error);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) throw new UserError("redirect", "The site sent a broken redirect.", 502);
      // A redirect target is as untrusted as the original link: same rules.
      url = normalizeUrl(new URL(location, url).href);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const refusesBots = response.status === 401 || response.status === 403 || response.status === 429;
      throw new UserError(
        `http_${response.status}`,
        refusesBots
          ? `The site refused the request (${response.status}). It does not allow automated readers.`
          : `The site answered with an error (${response.status}).`,
        502,
      );
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (contentType && !/text\/html|application\/xhtml\+xml|text\/plain/.test(contentType)) {
      await response.body?.cancel().catch(() => undefined);
      throw new UserError(
        "not_html",
        `That link is not a web page (it is ${contentType.split(";")[0]}).`,
        422,
      );
    }

    let body: { bytes: Uint8Array; truncated: boolean };
    try {
      body = await readCapped(response, MAX_BYTES);
    } catch (error) {
      throw toUserError(error);
    }
    return { finalUrl: url, html: decode(body.bytes, contentType), truncated: body.truncated };
  }

  throw new UserError("redirects", "The site redirects too many times.", 502);
}

function toUserError(error: unknown): UserError {
  if (error instanceof UserError) return error;
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return new UserError("timeout", "The site took too long to answer.", 504);
  }
  return new UserError("unreachable", "The site could not be reached.", 502);
}

/** Read the body up to a byte limit, then stop the download. */
async function readCapped(
  response: Response,
  limit: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), truncated: false };

  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > limit) {
      chunks.push(value.subarray(0, limit - size));
      size = limit;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, truncated };
}

/** Decode with the charset the server or the page declares (many are not UTF-8). */
export function decode(bytes: Uint8Array, contentType: string): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const fromMeta = /<meta[^>]+charset=["']?\s*([\w-]+)/i.exec(head)?.[1];

  for (const label of [fromHeader, fromMeta, "utf-8"]) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // Unknown charset label: try the next candidate.
    }
  }
  return new TextDecoder().decode(bytes);
}
