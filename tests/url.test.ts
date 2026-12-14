import { describe, expect, it } from "vitest";
import { normalizeUrl, UserError } from "../lib/url";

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
