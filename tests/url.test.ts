import { describe, expect, it } from "vitest";
import { sameSite, normalizeUrl, UserError } from "../lib/url";

function codeOf(input: string): string {
  try {
    normalizeUrl(input);
    return "accepted";
  } catch (error) {
    return error instanceof UserError ? error.code : "threw something else";
  }
}

describe("normalizeUrl", () => {
  it("adds https when the scheme is missing", () => {
    expect(normalizeUrl("example.com/post").href).toBe("https://example.com/post");
  });

  it("gives one canonical form: no fragment, no tracking parameters", () => {
    const url = normalizeUrl("  https://Example.com/a?id=7&utm_source=x&fbclid=abc#section ");
    expect(url.href).toBe("https://example.com/a?id=7");
  });

  it("keeps parameters that are part of the address", () => {
    expect(normalizeUrl("https://example.com/watch?v=42").href).toBe("https://example.com/watch?v=42");
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["ftp://example.com/file", "scheme"],
    ["file:///etc/passwd", "scheme"],
    ["javascript:alert(1)", "invalid"],
    ["https://user:pass@example.com/", "credentials"],
    ["https://example.com:8080/", "port"],
    ["http://localhost/", "host"],
    ["intranet", "host"],
    [`https://example.com/${"a".repeat(2100)}`, "too_long"],
  ])("refuses %j with code %s", (input, code) => {
    expect(codeOf(input)).toBe(code);
  });

  it("answers refusals with a 400 the person can act on", () => {
    try {
      normalizeUrl("ftp://example.com");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(UserError);
      expect((error as UserError).status).toBe(400);
    }
  });
});

describe("sameSite", () => {
  const u = (s: string) => new URL(s);

  it("treats http and https, and the bare domain and www, as one site", () => {
    expect(sameSite(u("http://example.com/a"), u("https://example.com/a"))).toBe(true);
    expect(sameSite(u("https://example.com/a"), u("https://www.example.com/a/"))).toBe(true);
    expect(sameSite(u("https://WWW.Example.com/a"), u("https://example.com/b"))).toBe(true);
  });

  it("does not follow a redirect to another site or another subdomain", () => {
    expect(sameSite(u("https://short.link/x"), u("https://example.com/article"))).toBe(false);
    expect(sameSite(u("https://news.example.com/a"), u("https://consent.example.com/?next=a"))).toBe(false);
    expect(sameSite(u("https://example.com/a"), u("https://example.com.evil.test/a"))).toBe(false);
  });
});
