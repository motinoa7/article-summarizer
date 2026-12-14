import { describe, expect, it } from "vitest";
import { decodeEntities, dominantScript, extractArticle } from "../lib/extract";

const paragraph = "Bread is made from flour, water, salt and time. ".repeat(12);

describe("extractArticle", () => {
  it("keeps the article and drops navigation, scripts and footers", () => {
    const html = `<!doctype html><html><head><title>Fallback title</title>
      <meta property="og:title" content="How bread works &amp; why">
      <style>.x{color:red}</style><script>window.secret = "do not read me"</script></head>
      <body><nav><a href="/">Home</a><a href="/about">About us</a></nav>
      <article><h1>How bread works</h1><p>${paragraph}</p><p>Second paragraph.</p>
      <script>track("pageview")</script></article>
      <footer>Copyright notice and cookie settings</footer></body></html>`;

    const { title, text } = extractArticle(html);

    expect(title).toBe("How bread works & why");
    expect(text).toContain("Bread is made from flour");
    expect(text).toContain("Second paragraph.");
    expect(text).not.toContain("do not read me");
    expect(text).not.toContain("pageview");
    expect(text).not.toContain("About us");
    expect(text).not.toContain("cookie settings");
  });

  it("falls back to <title> and to the whole body when there is no <article>", () => {
    const html = `<html><head><title> Plain  page </title></head>
      <body><div><p>${paragraph}</p></div></body></html>`;

    const { title, text } = extractArticle(html);

    expect(title).toBe("Plain page");
    expect(text.startsWith("Bread is made from flour")).toBe(true);
  });

  it("separates blocks with line breaks and collapses other whitespace", () => {
    const { text } = extractArticle("<body><p>One   two</p><p>three<br>four</p></body>");
    expect(text).toBe("One two\nthree\nfour");
  });

  it("ignores HTML comments, including ones that hide markup", () => {
    const { text } = extractArticle("<body><!-- <p>hidden</p> --><p>visible</p></body>");
    expect(text).toBe("visible");
  });

  it("keeps non-Latin text intact", () => {
    const hebrew = "לחם מחמצת נאפה מקמח, מים ומלח. ";
    const { text } = extractArticle(`<body><article><p>${hebrew.repeat(20)}</p></article></body>`);
    expect(text).toContain("לחם מחמצת נאפה מקמח");
  });

  it("returns empty text for a page that is only a script shell", () => {
    const { text } = extractArticle('<body><div id="root"></div><script>render()</script></body>');
    expect(text).toBe("");
  });
});

describe("decodeEntities", () => {
  it("decodes named, decimal and hexadecimal entities", () => {
    expect(decodeEntities("Tom &amp; Jerry &lt;3 &#8211; &#x2014; &quot;ok&quot;")).toBe('Tom & Jerry <3 – — "ok"');
  });

  it("leaves unknown names alone and drops impossible code points", () => {
    expect(decodeEntities("&unknownname; a&#0;b &#x110000;")).toBe("&unknownname; ab ");
  });
});

describe("dominantScript", () => {
  it("names the script of a non-Latin article", () => {
    expect(dominantScript("לחם מחמצת נאפה מקמח, מים ומלח בלבד. ".repeat(5))).toBe("Hebrew");
    expect(dominantScript("Хлеб на закваске пекут из муки, воды и соли. ".repeat(5))).toBe("Cyrillic");
  });

  it("stays out of the way for Latin text, mixed text and very short text", () => {
    expect(dominantScript("Sourdough is baked from flour, water and salt. ".repeat(5))).toBeNull();
    expect(dominantScript(`${"Sourdough bread is baked slowly. ".repeat(6)} לחם`)).toBeNull();
    expect(dominantScript("לחם")).toBeNull();
  });

  it("still sees Hebrew when brand names and numbers are in Latin", () => {
    expect(dominantScript("חברת OpenAI הודיעה היום על מודל חדש בשם GPT, כך דווח באתר ynet בשעה 10:30. ".repeat(4))).toBe("Hebrew");
  });
});
