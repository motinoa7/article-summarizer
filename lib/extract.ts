/**
 * HTML in, readable text out. Dependency-free on purpose: the output only has
 * to be good enough for a model to summarize, and a pure function is easy to
 * test and cheap on a cold start.
 */

export const MIN_TEXT_CHARS = 200; // less than this is not an article
export const MAX_MODEL_CHARS = 12_000; // what the model reads at most (bounds cost)

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", copy: "©",
  reg: "®", trade: "™", euro: "€", shy: "",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, body: string) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        return "";
      }
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

// Whole elements that never hold article text.
const DROP_BLOCKS =
  /<(script|style|noscript|svg|template|iframe|canvas|select|button|form|nav|footer|aside|figure)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const BLOCK_END = /<\/(p|div|section|article|li|ul|ol|h[1-6]|tr|table|blockquote|pre|header|main)\s*>|<br\s*\/?>|<hr\s*\/?>/gi;

function toText(fragment: string): string {
  return decodeEntities(
    fragment
      .replace(DROP_BLOCKS, " ")
      .replace(BLOCK_END, "\n")
      .replace(/<[^>]*>/g, " "),
  )
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function innerOfAll(html: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "gi");
  return [...html.matchAll(pattern)].map((match) => match[1]);
}

function metaContent(html: string, key: string): string | undefined {
  const tag = new RegExp(`<meta\\b[^>]*(?:property|name)=["']${key}["'][^>]*>`, "i").exec(html)?.[0];
  return tag ? /content=["']([^"']*)["']/i.exec(tag)?.[1] : undefined;
}

export function extractArticle(html: string): { title: string; text: string } {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, " ");

  const rawTitle =
    metaContent(withoutComments, "og:title") ??
    /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(withoutComments)?.[1] ??
    "";
  const title = decodeEntities(rawTitle.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

  // Prefer the richest <article>, then <main>, then <body>, then everything.
  const candidates = [
    ...innerOfAll(withoutComments, "article"),
    ...innerOfAll(withoutComments, "main"),
  ]
    .map(toText)
    .sort((a, b) => b.length - a.length);

  let text = candidates[0] ?? "";
  if (text.length < 400) {
    const body = innerOfAll(withoutComments, "body")[0] ?? withoutComments;
    const whole = toText(body);
    if (whole.length > text.length) text = whole;
  }

  return { title, text };
}

const SCRIPTS: [name: string, letters: RegExp][] = [
  ["Hebrew", /[\u0590-\u05FF]/g],
  ["Arabic", /[\u0600-\u06FF]/g],
  ["Cyrillic", /[\u0400-\u04FF]/g],
  ["Greek", /[\u0370-\u03FF]/g],
];

/**
 * The script most of the article's letters belong to, when it is not Latin.
 * Small models tend to answer in English whatever they read, so the request
 * names the script explicitly instead of hoping.
 */
export function dominantScript(text: string): string | null {
  const sample = text.slice(0, 4000);
  const letters = sample.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 50) return null;
  for (const [name, pattern] of SCRIPTS) {
    if ((sample.match(pattern)?.length ?? 0) / letters > 0.4) return name;
  }
  return null;
}
