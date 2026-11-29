// The pinned road to the rented machine (docs/OWN-GPU.md §6), on node:tls / node:http only — no new dependency.
//
// - The machine makes its own self-signed certificate. `hello()` (no token) asks GET /hello?n=<32 hex> and gets
//   {v, fp, mac}: `fp` must equal the sha256 of the certificate of the very socket it came on, and `mac` must equal
//   HMAC-SHA256(T, n + fp). Both right → `fp` is the session's pin.
// - Every later request opens a TLS socket, checks the peer certificate's sha256 against the pin, and only THEN hands the
//   socket to http.request: the token can never be written to a socket whose fingerprint was not checked (the request,
//   its headers and its body do not exist before the check).
// - The app's proxy: the server's global fetch and global agents go through the app's local proxy (net/proxy.ts,
//   http.setGlobalProxyFromEnv). This client uses neither, so it tunnels by itself: with a proxy in force it opens
//   `CONNECT ip:port` on that proxy (exactly as Node's own proxy agent does for every other outside host) and runs TLS
//   inside the tunnel; loopback addresses (the self-tests' stand-in worker) go direct, like NO_PROXY says. While the proxy is
//   on and its core is down, the proxy refuses the CONNECT: the request fails, it never goes direct.
import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import { Readable } from "node:stream";
import tls from "node:tls";

export interface Addr {
	host: string;
	port: number;
}
/** A session's pinned road: the machine's address, the token, the certificate's sha256 (hex, lower case). */
export interface Link {
	addr: Addr;
	token: string;
	fp: string;
}
export interface RoadOptions {
	signal?: AbortSignal;
	timeoutMs?: number;
	/** The proxy every outside request goes through (the app's proxy), or null; default: the server's current one. */
	proxy?: () => string | null;
}

export class RoadError extends Error {
	constructor(
		readonly why: "pin" | "hello" | "net" | "proxy" | "timeout" | "cancelled",
		message: string,
	) {
		super(message);
		this.name = "RoadError";
	}
}

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|::1|\[::1\])$/i;
let defaultProxy: () => string | null = () => process.env.GZ_PROXY || null;
/** index.ts points this at net/proxy.ts `currentProxy` (kept out of here so the unit tests need no app modules). */
export function setProxySource(f: () => string | null): void {
	defaultProxy = f;
}

export const sha256Hex = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
const normFp = (s: string) => s.replace(/:/g, "").toLowerCase();

function aborted(signal?: AbortSignal) {
	if (signal?.aborted) throw new RoadError("cancelled", "Cancelled");
}

/**
 * A computer on this Mac's own network or its Tailscale net («My machine», §14.2): 10/8, 172.16/12, 192.168/16, the
 * 100.64/10 range Tailscale uses, link-local, IPv6 private ranges, *.local and *.ts.net. A proxy's exit cannot reach it, so
 * the road goes direct (it never leaves the Mac's networks).
 */
export function isNearHost(host: string): boolean {
	const h = host.replace(/^\[|\]$/g, "").toLowerCase();
	if (LOOPBACK.test(h)) return true;
	if (/\.(local|ts\.net|lan|home\.arpa)$/.test(h)) return true;
	const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
	if (m) {
		const [a, b] = [Number(m[1]), Number(m[2])];
		return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
	}
	return /^(fe8|fe9|fea|feb|fc|fd)/.test(h) && h.includes(":");
}

/** A TCP socket to `addr`: direct for loopback, a near computer and with no proxy, else through the proxy's CONNECT tunnel. */
function tcp(addr: Addr, o: RoadOptions): Promise<net.Socket> {
	aborted(o.signal);
	const proxy = isNearHost(addr.host) ? null : (o.proxy ?? defaultProxy)();
	const timeoutMs = o.timeoutMs ?? 20_000;
	return new Promise((resolve, reject) => {
		let done = false;
		const finish = (err: Error | null, s?: net.Socket) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			o.signal?.removeEventListener("abort", onAbort);
			if (err) {
				s?.destroy();
				reject(err);
			} else resolve(s as net.Socket);
		};
		const timer = setTimeout(() => finish(new RoadError("timeout", "The card did not answer")), timeoutMs);
		const onAbort = () => finish(new RoadError("cancelled", "Cancelled"));
		o.signal?.addEventListener("abort", onAbort, { once: true });
		if (!proxy) {
			const s = net.connect({ host: addr.host, port: addr.port });
			s.once("connect", () => finish(null, s));
			s.once("error", (e) => finish(new RoadError("net", `The card did not answer: ${(e as NodeJS.ErrnoException).code ?? e.message}`), s));
			return;
		}
		let p: URL;
		try {
			p = new URL(proxy);
		} catch {
			return finish(new RoadError("proxy", "The proxy address is wrong"));
		}
		const headers: Record<string, string> = { Host: `${addr.host}:${addr.port}` };
		if (p.username) headers["Proxy-Authorization"] = `Basic ${Buffer.from(`${decodeURIComponent(p.username)}:${decodeURIComponent(p.password)}`).toString("base64")}`;
		const req = http.request({
			method: "CONNECT",
			path: `${addr.host}:${addr.port}`,
			headers,
			// straight to the proxy (never a global agent: that one is the proxy's own agent)
			createConnection: () => net.connect({ host: p.hostname, port: Number(p.port || 80) }),
		});
		req.once("connect", (res, socket) => {
			if (res.statusCode !== 200) return finish(new RoadError("proxy", `The proxy did not open the road (${res.statusCode})`), socket);
			finish(null, socket);
		});
		req.once("error", (e) => finish(new RoadError("proxy", `The proxy did not open the road: ${(e as NodeJS.ErrnoException).code ?? e.message}`)));
		req.end();
	});
}

/** TLS over the TCP socket; resolves with the socket and the sha256 of the peer's certificate (DER). Nothing is written. */
export async function tlsOpen(addr: Addr, o: RoadOptions = {}): Promise<{ socket: tls.TLSSocket; fp: string }> {
	const raw = await tcp(addr, o);
	return new Promise((resolve, reject) => {
		// a self-signed certificate: no CA check here — the pin (or the keyed handshake) is the check
		const socket = tls.connect({ socket: raw, rejectUnauthorized: false, ...(net.isIP(addr.host) ? {} : { servername: addr.host }) });
		const timer = setTimeout(() => {
			socket.destroy();
			reject(new RoadError("timeout", "The card did not answer"));
		}, o.timeoutMs ?? 20_000);
		socket.once("secureConnect", () => {
			clearTimeout(timer);
			const cert = socket.getPeerCertificate(false) as { raw?: Buffer; fingerprint256?: string };
			const fp = cert?.raw ? sha256Hex(cert.raw) : cert?.fingerprint256 ? normFp(cert.fingerprint256) : "";
			if (!fp) {
				socket.destroy();
				return reject(new RoadError("pin", "The card showed no certificate"));
			}
			resolve({ socket, fp });
		});
		socket.once("error", (e: Error) => {
			clearTimeout(timer);
			reject(new RoadError("net", `The card did not answer: ${(e as NodeJS.ErrnoException).code ?? e.message}`));
		});
	});
}

export interface Answer {
	status: number;
	headers: http.IncomingHttpHeaders;
	body: Readable;
}

/** One HTTP/1.1 exchange on a socket that is already checked. */
function exchange(socket: tls.TLSSocket, addr: Addr, method: string, p: string, headers: Record<string, string>, body: Buffer | Readable | undefined, o: RoadOptions): Promise<Answer> {
	return new Promise((resolve, reject) => {
		let settled = false;
		const req = http.request({
			method,
			path: p,
			headers: { Host: `${addr.host}:${addr.port}`, Connection: "close", ...headers },
			createConnection: () => socket,
		});
		const idle = o.timeoutMs ?? 60_000;
		socket.setTimeout(idle, () => {
			socket.destroy(new RoadError("timeout", "The card did not answer"));
		});
		const onAbort = () => {
			socket.destroy(new RoadError("cancelled", "Cancelled"));
		};
		o.signal?.addEventListener("abort", onAbort, { once: true });
		req.once("response", (res) => {
			settled = true;
			res.once("close", () => o.signal?.removeEventListener("abort", onAbort));
			resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res });
		});
		req.once("error", (e) => {
			o.signal?.removeEventListener("abort", onAbort);
			if (settled) return;
			if (e instanceof RoadError) return reject(e);
			reject(new RoadError(o.signal?.aborted ? "cancelled" : "net", `The card did not answer: ${(e as NodeJS.ErrnoException).code ?? e.message}`));
		});
		if (body instanceof Readable) {
			body.once("error", (e) => req.destroy(e));
			body.pipe(req);
		} else req.end(body);
	});
}

export async function readAll(r: Readable, cap = 16 * 1024 * 1024): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let n = 0;
	for await (const c of r) {
		n += (c as Buffer).length;
		if (n > cap) {
			r.destroy();
			throw new RoadError("net", "The card sent far more than expected");
		}
		chunks.push(c as Buffer);
	}
	return Buffer.concat(chunks);
}

/**
 * The handshake: GET /hello?n=… with no token. Returns the pin when the certificate the machine reports is the one of
 * this socket and the keyed answer proves the machine holds `token`; throws RoadError("hello") otherwise.
 */
export async function hello(addr: Addr, token: string, o: RoadOptions = {}): Promise<{ fp: string; v?: string }> {
	const { socket, fp } = await tlsOpen(addr, o);
	const n = crypto.randomBytes(16).toString("hex");
	// k: which token this app holds, by 16 hex of its sha256 (reveals nothing of it) — a crew member's card answers with
	// that member's MAC (§14.3); a card of one's own ignores it
	const k = crypto.createHash("sha256").update(token).digest("hex").slice(0, 16);
	const ans = await exchange(socket, addr, "GET", `/hello?n=${n}&k=${k}`, { Accept: "application/json" }, undefined, o);
	const text = (await readAll(ans.body, 64 * 1024)).toString("utf8");
	let j: { v?: unknown; fp?: unknown; mac?: unknown } = {};
	try {
		j = JSON.parse(text);
	} catch {}
	if (ans.status !== 200 || typeof j.fp !== "string" || typeof j.mac !== "string") throw new RoadError("hello", "The card answered the handshake wrongly");
	const said = normFp(j.fp);
	if (said !== fp) throw new RoadError("hello", "The card's certificate is not the one it reports");
	const want = crypto.createHmac("sha256", token).update(n + said).digest();
	let got: Buffer;
	try {
		got = Buffer.from(j.mac, "hex");
	} catch {
		got = Buffer.alloc(0);
	}
	if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw new RoadError("hello", "The card does not hold this session's key");
	return { fp, v: typeof j.v === "string" ? j.v : j.v !== undefined ? String(j.v) : undefined };
}

/**
 * An authenticated request on the pinned road. The socket's certificate is checked against `link.fp` BEFORE the request
 * is made; a different certificate ends the socket with nothing written and throws RoadError("pin").
 */
export async function send(link: Link, method: string, p: string, o: RoadOptions & { headers?: Record<string, string>; body?: Buffer | string | Readable } = {}): Promise<Answer> {
	const { socket, fp } = await tlsOpen(link.addr, o);
	if (!link.fp || fp !== link.fp) {
		socket.destroy();
		throw new RoadError("pin", "The card's certificate changed");
	}
	const body = typeof o.body === "string" ? Buffer.from(o.body) : o.body;
	const headers: Record<string, string> = { ...(o.headers ?? {}), Authorization: `Bearer ${link.token}` };
	if (Buffer.isBuffer(body)) headers["Content-Length"] = String(body.length);
	return exchange(socket, link.addr, method, p, headers, body, o);
}

/** JSON in, JSON out, on the pinned road. Non-2xx → throws with `status`. */
export async function sendJson<T = Record<string, unknown>>(link: Link, method: string, p: string, body?: unknown, o: RoadOptions = {}): Promise<T> {
	const ans = await send(link, method, p, {
		...o,
		headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
	const text = (await readAll(ans.body)).toString("utf8");
	let j: unknown = {};
	try {
		j = text ? JSON.parse(text) : {};
	} catch {}
	if (ans.status < 200 || ans.status >= 300) throw Object.assign(new RoadError("net", `The card answered ${ans.status}`), { status: ans.status, body: j });
	return j as T;
}

/** The answer as a web Response (for `own()`); a 204 / 304 has no body. */
export function toResponse(ans: Answer): Response {
	const headers = new Headers();
	for (const [k, v] of Object.entries(ans.headers)) {
		if (v === undefined) continue;
		if (Array.isArray(v)) for (const x of v) headers.append(k, x);
		else headers.set(k, String(v));
	}
	const empty = ans.status === 204 || ans.status === 304 || ans.status < 200;
	if (empty) ans.body.resume();
	return new Response(empty ? null : (Readable.toWeb(ans.body) as unknown as ReadableStream), { status: ans.status, headers });
}
