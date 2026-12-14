/**
 * An error whose message is safe and useful to show to the person who pasted
 * the link. Everything else is treated as our own fault and logged.
 */
export class UserError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number = 400,
  ) {
    super(message);
    this.name = "UserError";
  }
}

const TRACKING_PARAM = /^(utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid|igshid)$/i;

/**
 * Turn whatever was pasted into one canonical http(s) URL, or refuse it.
 * The canonical form is the cache key: the same article pasted twice is
 * summarized once.
 */
export function normalizeUrl(input: string): URL {
  const raw = input.trim();
  if (!raw) throw new UserError("empty", "Paste a link first.");
  if (raw.length > 2048) throw new UserError("too_long", "That link is too long.");

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new UserError("invalid", "That does not look like a link.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UserError("scheme", "Only http and https links are supported.");
  }
  if (url.username || url.password) {
    throw new UserError("credentials", "Links with a username or password are not supported.");
  }
  // URL drops the default port, so anything left here is a non-standard one.
  if (url.port) {
    throw new UserError("port", "Only the standard web ports are supported.");
  }
  if (!url.hostname.includes(".") && !url.hostname.includes(":")) {
    throw new UserError("host", "That link has no public host name.");
  }

  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  }
  return url;
}

/**
 * True when two addresses belong to one site, give or take a leading "www.".
 * A redirect inside a site (http to https, the bare domain to www, a trailing
 * slash) leads to the same article; a redirect to another site may not.
 */
export function sameSite(a: URL, b: URL): boolean {
  const bare = (url: URL) => url.hostname.replace(/^www\./, "");
  return bare(a) === bare(b);
}
