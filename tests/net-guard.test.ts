import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));

import { lookup } from "node:dns/promises";
import { assertNotObviouslyInternal, assertPublicHost, isPublicAddress } from "../lib/net-guard";

const lookupMock = vi.mocked(lookup) as unknown as ReturnType<typeof vi.fn>;

describe("isPublicAddress", () => {
  it.each([
    "8.8.8.8",
    "93.184.216.34",
    "172.32.0.1", // just outside the private 172.16/12 block
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ])("accepts %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });

  it.each([
    "127.0.0.1",
    "0.0.0.0",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254", // cloud metadata endpoint
    "100.64.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fe80::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "ff02::1",
    "2001:db8::1",
    "::ffff:127.0.0.1", // an internal IPv4 address dressed as IPv6
    "::ffff:7f00:1", // the same, in hex
    "64:ff9b::7f00:1",
    "not-an-ip",
  ])("refuses %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
});

describe("assertNotObviouslyInternal", () => {
  it("refuses literal internal addresses and local names with no lookup", () => {
    for (const host of ["169.254.169.254", "127.0.0.1", "[::1]", "[::ffff:10.0.0.1]", "db.internal"]) {
      expect(() => assertNotObviouslyInternal(host)).toThrowError(
        expect.objectContaining({ code: "private_host", status: 400 }),
      );
    }
  });

  it("lets public addresses and ordinary names through", () => {
    expect(() => assertNotObviouslyInternal("8.8.8.8")).not.toThrow();
    expect(() => assertNotObviouslyInternal("example.com")).not.toThrow();
  });
});

describe("assertPublicHost", () => {
  // Braces matter: a function returned from beforeEach would run as a cleanup.
  beforeEach(() => {
    lookupMock.mockReset();
  });

  it("refuses a literal internal address without a DNS lookup", async () => {
    await expect(assertPublicHost("10.0.0.5")).rejects.toMatchObject({ code: "private_host" });
    await expect(assertPublicHost("[::1]")).rejects.toMatchObject({ code: "private_host" });
    expect(lookupMock).not.toHaveBeenCalled();
  });

  it("refuses local names", async () => {
    await expect(assertPublicHost("printer.local")).rejects.toMatchObject({ code: "private_host" });
    await expect(assertPublicHost("api.internal")).rejects.toMatchObject({ code: "private_host" });
  });

  it("refuses a public-looking name that resolves to an internal address", async () => {
    lookupMock.mockResolvedValue([{ address: "192.168.0.10", family: 4 }]);
    await expect(assertPublicHost("innocent.example.com")).rejects.toMatchObject({ code: "private_host" });
  });

  it("refuses when any one of several addresses is internal", async () => {
    lookupMock.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(assertPublicHost("mixed.example.com")).rejects.toMatchObject({ code: "private_host" });
  });

  it("accepts a name whose addresses are all public", async () => {
    lookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    await expect(assertPublicHost("example.com")).resolves.toBeUndefined();
  });

  it("reports an unknown host as the site's problem, not ours", async () => {
    lookupMock.mockRejectedValue(new Error("ENOTFOUND"));
    await expect(assertPublicHost("no-such-host.example")).rejects.toMatchObject({ code: "dns", status: 502 });
  });
});
