// Safe outbound HTTPS fetch with strict SSRF IP/DNS validation, manual redirect chasing, and streaming byte caps.
import dns from "node:dns";
import net from "node:net";
import { routed } from "./http";

export class UnsafeUrlError extends Error {}
export class ResponseTooLargeError extends Error {}

export type LookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultLookup: LookupFn = (hostname) => dns.promises.lookup(hostname, { all: true, verbatim: true });

function parseIpv4(ip: string): [number, number, number, number] | null {
	if (!net.isIPv4(ip)) return null;
	const parts = ip.split(".").map(Number);
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
	return [parts[0], parts[1], parts[2], parts[3]];
}

export function isBlockedIpv4(ip: string): boolean {
	const parts = parseIpv4(ip);
	if (!parts) return true;
	const [a, b, c] = parts;
	if (a === 0) return true; // 0.0.0.0/8 unspecified
	if (a === 10) return true; // 10.0.0.0/8 RFC1918
	if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
	if (a === 127) return true; // 127.0.0.0/8 loopback
	if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / IMDS
	if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
	if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
	if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
	if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
	if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
	if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
	if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
	if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
	return false;
}

function parseIpv6Words(raw: string): number[] | null {
	if (!raw || raw.includes("%")) return null;
	let ip = raw.toLowerCase();
	// Handle embedded dotted IPv4 tail (e.g. ::ffff:127.0.0.1 or 64:ff9b::169.254.169.254)
	const lastColon = ip.lastIndexOf(":");
	if (lastColon >= 0 && ip.includes(".")) {
		const v4 = parseIpv4(ip.slice(lastColon + 1));
		if (!v4) return null;
		const hi = ((v4[0] << 8) | v4[1]).toString(16);
		const lo = ((v4[2] << 8) | v4[3]).toString(16);
		ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
	}
	const halves = ip.split("::");
	if (halves.length > 2) return null;
	const parseGroup = (s: string): number[] | null => {
		if (!s) return [];
		const parts = s.split(":");
		const out: number[] = [];
		for (const p of parts) {
			if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
			out.push(Number.parseInt(p, 16));
		}
		return out;
	};
	const left = parseGroup(halves[0]);
	if (!left) return null;
	if (halves.length === 1) return left.length === 8 ? left : null;
	const right = parseGroup(halves[1]);
	if (!right) return null;
	const missing = 8 - left.length - right.length;
	if (missing < 1) return null;
	return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isBlockedIpv6(ip: string): boolean {
	const w = parseIpv6Words(ip);
	if (!w) return true;
	const allZero = w.every((x) => x === 0);
	if (allZero) return true; // :: unspecified
	if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0 && w[6] === 0 && w[7] === 1) return true; // ::1 loopback
	// IPv4-mapped ::ffff:0:0/96, IPv4-translated ::ffff:0:0:0/96, and deprecated IPv4-compatible ::/96
	if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && (w[5] === 0xffff || w[5] === 0)) return true;
	if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0xffff && w[5] === 0) return true;
	// NAT64 well-known prefix 64:ff9b::/96 and local-use 64:ff9b:1::/48
	if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0x0001) return true;
	if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) {
		const embedded = `${w[6] >> 8}.${w[6] & 0xff}.${w[7] >> 8}.${w[7] & 0xff}`;
		if (isBlockedIpv4(embedded)) return true;
	}
	if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true; // 100::/64 discard
	if (w[0] === 0x2001 && w[1] === 0x0db8) return true; // 2001:db8::/32 documentation
	if (w[0] === 0x2002) {
		// 6to4 2002::/16
		const embedded = `${w[1] >> 8}.${w[1] & 0xff}.${w[2] >> 8}.${w[2] & 0xff}`;
		if (isBlockedIpv4(embedded)) return true;
	}
	if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
	if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
	if ((w[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
	if ((w[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
	return false;
}

export function isBlockedIp(ip: string): boolean {
	const cleaned = String(ip ?? "").trim().replace(/^\[|\]$/g, "");
	if (net.isIPv4(cleaned)) return isBlockedIpv4(cleaned);
	if (net.isIPv6(cleaned) || cleaned.includes(":")) return isBlockedIpv6(cleaned);
	return true;
}

/** Strict syntactic check: https URL on a public host name (no credentials, no loopback/private/IPv6 literals). */
export function isPublicHttps(raw: string): boolean {
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return false;
	}
	if (u.protocol !== "https:" || u.username || u.password) return false;
	const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
	if (!host || !host.includes(".") || host === "localhost" || host.endsWith(".local") || host.endsWith(".localhost") || host.endsWith(".internal")) {
		return false;
	}
	if (host.includes(":")) return false;
	if (net.isIP(host)) return !isBlockedIp(host);
	return true;
}

/** Validates syntactic HTTPS URL AND resolves DNS (all records), failing closed on any blocked/private address. */
export async function assertPublicHttps(raw: string, lookup: LookupFn = defaultLookup): Promise<URL> {
	if (!isPublicHttps(raw)) throw new UnsafeUrlError("Refused non-public URL.");
	const u = new URL(raw);
	const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
	if (net.isIP(host)) {
		if (isBlockedIp(host)) throw new UnsafeUrlError("Refused private IP address.");
		return u;
	}
	let records: Array<{ address: string; family: number }>;
	try {
		records = await lookup(host);
	} catch {
		throw new UnsafeUrlError("Host resolution failed.");
	}
	if (!Array.isArray(records) || records.length === 0) throw new UnsafeUrlError("Host did not resolve.");
	for (const rec of records) {
		if (isBlockedIp(rec.address)) throw new UnsafeUrlError("Refused private network address.");
	}
	return u;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface SafeFetchOptions {
	maxHops?: number;
	/** When true (media search downloads), honours STUDIO_FAKE_NET in STUDIO_TEST=1 mode after syntactic check. */
	useRouted?: boolean;
	lookup?: LookupFn;
	fetchImpl?: typeof fetch;
}

/** Fetches a public HTTPS URL with `redirect: "manual"` up to `maxHops`, validating EVERY hop against SSRF rules. */
export async function fetchPublicWithRedirects(
	url: string,
	init: Omit<RequestInit, "redirect"> = {},
	opts: SafeFetchOptions = {},
): Promise<Response> {
	const maxHops = opts.maxHops ?? 5;
	const lookup = opts.lookup ?? defaultLookup;
	const fetchFn = opts.fetchImpl ?? fetch;
	const fakeNetActive = Boolean(opts.useRouted && process.env.STUDIO_TEST === "1" && (process.env.STUDIO_FAKE_NET ?? "").trim());
	let current = url;
	for (let hop = 0; hop <= maxHops; hop++) {
		if (fakeNetActive) {
			if (!isPublicHttps(current)) throw new UnsafeUrlError("Refused non-public URL.");
		} else {
			await assertPublicHttps(current, lookup);
		}
		const target = fakeNetActive ? routed(current) : current;
		const res = await fetchFn(target, { ...init, redirect: "manual" });
		if (REDIRECT_STATUSES.has(res.status)) {
			void res.body?.cancel().catch(() => {});
			if (hop >= maxHops) throw new UnsafeUrlError("Too many redirects.");
			const loc = res.headers.get("location");
			if (!loc) throw new UnsafeUrlError("Redirect missing location.");
			let next: string;
			try {
				next = new URL(loc, current).toString();
			} catch {
				throw new UnsafeUrlError("Invalid redirect location.");
			}
			current = next;
			continue;
		}
		return res;
	}
	throw new UnsafeUrlError("Too many redirects.");
}

/** Reads a Response body stream up to `maxBytes`, aborting/cancelling immediately if exceeded. */
export async function readResponseBytesLimited(res: Response, maxBytes: number): Promise<ArrayBuffer> {
	const declared = Number(res.headers.get("content-length") ?? 0);
	if (Number.isFinite(declared) && declared > maxBytes) {
		void res.body?.cancel().catch(() => {});
		throw new ResponseTooLargeError(`Response exceeds ${maxBytes} bytes.`);
	}
	if (!res.body) return new ArrayBuffer(0);
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			total += value.byteLength;
			if (total > maxBytes) {
				void reader.cancel().catch(() => {});
				throw new ResponseTooLargeError(`Response exceeds ${maxBytes} bytes.`);
			}
			chunks.push(value);
		}
	} catch (error) {
		void reader.cancel().catch(() => {});
		throw error;
	} finally {
		reader.releaseLock();
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out.buffer;
}
