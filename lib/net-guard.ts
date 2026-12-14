import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { UserError } from "./url";

/**
 * The server fetches any link a stranger pastes, so it must never be talked
 * into calling an internal address (SSRF). Only public unicast addresses pass.
 */

function ipv4IsPublic(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return false; // "this" network, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 168) return false; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // protocol assignments, docs
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // docs
  if (a === 203 && b === 0 && c === 113) return false; // docs
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

/** Expand an IPv6 literal to its 8 groups, or null if it is malformed. */
function expandIpv6(ip: string): number[] | null {
  let text = ip.toLowerCase();
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);

  // A dotted IPv4 tail ("::ffff:10.0.0.1") becomes two hex groups.
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = tail.split(".").map(Number);
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;

  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...rest];
  const numbers = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return numbers.some(Number.isNaN) ? null : numbers;
}

function ipv6IsPublic(ip: string): boolean {
  const g = expandIpv6(ip);
  if (!g) return false;

  const embeddedV4 = `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  const firstFiveZero = g.slice(0, 5).every((n) => n === 0);
  if (firstFiveZero && g[5] === 0xffff) return ipv4IsPublic(embeddedV4); // IPv4-mapped
  if (firstFiveZero && g[5] === 0) return false; // ::, ::1, IPv4-compatible
  if (g[0] === 0x64 && g[1] === 0xff9b) return false; // NAT64
  if (g[0] === 0x2002) return false; // 6to4
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return false; // docs, Teredo
  if ((g[0] & 0xfe00) === 0xfc00) return false; // unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false; // link-local
  if ((g[0] & 0xff00) === 0xff00) return false; // multicast
  return true;
}

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return ipv4IsPublic(ip);
  if (kind === 6) return ipv6IsPublic(ip);
  return false;
}

const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/i;

const refused = () => new UserError("private_host", "That address is not reachable from here.");

/**
 * The part of the check that needs no network: a literal internal address or
 * a local name. Cheap enough to run before anything else touches the request.
 */
export function assertNotObviouslyInternal(hostname: string): void {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) ? !isPublicAddress(host) : LOCAL_NAME.test(host)) throw refused();
}

/** Throws unless every address the host resolves to is public. */
export async function assertPublicHost(hostname: string): Promise<void> {
  assertNotObviouslyInternal(hostname);
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return;

  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new UserError("dns", "That site could not be found.", 502);
  }
  if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
    throw refused();
  }
}
