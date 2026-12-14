import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));

import { lookup } from "node:dns/promises";
import { fetchArticle } from "../lib/fetch-article";

const lookupMock = vi.mocked(lookup) as unknown as ReturnType<typeof vi.fn>;
const fetchMock = vi.fn();

const html = (body: string, type = "text/html; charset=utf-8") =>
  new Response(body, { status: 200, headers: { "content-type": type } });

beforeEach(() => {
  lookupMock.mockReset();
  lookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("fetchArticle", () => {
  it("returns the decoded page", async () => {
    fetchMock.mockResolvedValueOnce(html("<p>hello</p>"));

    const page = await fetchArticle(new URL("https://example.com/a"));

    expect(page.html).toBe("<p>hello</p>");
    expect(page.truncated).toBe(false);
    expect(fetchMock.mock.calls[0][1].redirect).toBe("manual");
  });

  it("follows a redirect to another public page", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "/moved" } }))
      .mockResolvedValueOnce(html("<p>moved</p>"));

    const page = await fetchArticle(new URL("https://example.com/a"));

    expect(page.finalUrl.href).toBe("https://example.com/moved");
    expect(page.html).toBe("<p>moved</p>");
  });

  it("refuses a redirect that points at an internal address, and never calls it", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } }),
    );

    await expect(fetchArticle(new URL("https://example.com/a"))).rejects.toMatchObject({
      code: "private_host",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a redirect to a non-web scheme", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "file:///etc/passwd" } }),
    );

    await expect(fetchArticle(new URL("https://example.com/a"))).rejects.toMatchObject({ code: "scheme" });
  });

  it("gives up on a redirect loop", async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 302, headers: { location: "/again" } }),
    );

    await expect(fetchArticle(new URL("https://example.com/a"))).rejects.toMatchObject({ code: "redirects" });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("refuses a link that is not a web page", async () => {
    fetchMock.mockResolvedValueOnce(html("%PDF-1.7", "application/pdf"));

    await expect(fetchArticle(new URL("https://example.com/file.pdf"))).rejects.toMatchObject({
      code: "not_html",
      status: 422,
    });
  });

  it("says so when the site refuses automated readers", async () => {
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 403 }));

    await expect(fetchArticle(new URL("https://example.com/a"))).rejects.toMatchObject({
      code: "http_403",
      status: 502,
      message: expect.stringContaining("refused"),
    });
  });

  it("stops reading at 2 MB", async () => {
    fetchMock.mockResolvedValueOnce(html("a".repeat(3_000_000)));

    const page = await fetchArticle(new URL("https://example.com/huge"));

    expect(page.truncated).toBe(true);
    expect(page.html.length).toBe(2_000_000);
  });

  it("decodes the charset the server declares", async () => {
    const shalomInWindows1255 = new Uint8Array([0xf9, 0xec, 0xe5, 0xed]);
    fetchMock.mockResolvedValueOnce(
      new Response(shalomInWindows1255, {
        status: 200,
        headers: { "content-type": "text/html; charset=windows-1255" },
      }),
    );

    const page = await fetchArticle(new URL("https://example.co.il/a"));

    expect(page.html).toBe("שלום");
  });

  it("turns a timeout into a clear message", async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error("timed out"), { name: "TimeoutError" }));

    await expect(fetchArticle(new URL("https://example.com/slow"))).rejects.toMatchObject({
      code: "timeout",
      status: 504,
    });
  });
});
