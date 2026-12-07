// A stand-in for Vast.ai (docs/OWN-GPU.md §4, §13) with its REST as the API reference gives it (28.11.2026):
//   POST /api/v0/bundles/ (search: offers with Vast's own field names, cut from its public search) · PUT /api/v0/asks/<id>/
//   → {success, new_contract} · GET /api/v0/instances/<id>/ → {instances:{actual_status, public_ipaddr, ports, label…}} ·
//   GET /api/v0/instances/ → {instances:[…]} · DELETE /api/v0/instances/<id>/ · GET /api/v0/users/current/ → {balance, credit}
// Mounted on fake-fal.mjs's port (STUDIO_FAKE_NET takes one address, so the app reaches it as /console.vast.ai/…), or on a
// port of its own for unit tests (startFakeVast()). Nothing is rented, nothing is paid, nothing leaves the Mac.
// On rent it STARTS a worker on this Mac on loopback: package B's GaziyavShell/test/fake-gpu-worker.mjs when it exists
// (its `startFakeGpuWorker({ env, port })` → { port, close }), else the small stand-in of the worker's API below
// (startMiniWorker: §5 bootstrap + §6 handshake + §9 API in its --fake shape), and ends it on destroy. The worker returns
// itself through GZ_FAKE_DESTROY_URL (this stand-in's /api/v0/fake/self-destroy/<id>), as on a real host with its key.
//   const vast = mountFakeVast(fal); vast.log, vast.instances (Map id → record), vast.balance, vast.destroyed (ids)
//   vast.mode.taken = 1      the next rent answers 410 «no longer available» (someone took the card first)
//   vast.mode.exit = 1       the next instance goes «exited» instead of «running»
//   vast.mode.bootMs = 1500  how long an instance stays «loading» before it runs (slow host: a large number)
//   vast.mode.destroyFail = 1  the next destroy answers 500 once
//   vast.mode.limit = 2      the next 2 requests answer 429
//   vast.mode.balance = 0.4  set the balance; it goes down with every running instance's $/h by the wall clock
//   vast.mode.key = false    every keyed request answers 401 (Vast's «invalid_api_key»)
//   vast.mode.deny = ["list"] the calls this key may not make answer 403 as a scoped key's refusal: any of user, search,
//                            rent, show, list (both list versions), destroy
//   vast.mode.v0List = false the deprecated v0 list answers 410 (only the CLI's v1 list works)
//   vast.mode.limitText = 2  the next 2 requests answer 429 in plain text, no Retry-After (docs «Rate Limits and Errors»)
//   vast.mode.money = "credit" | "balance"  which field carries the money (the other one is 0)
// Real shapes (docs.vast.ai, the CLI): no Authorization → 403 {"success":false,"error":"auth_error","msg":"This action
// requires login."}; the v1 list pages by 25 with `next_token`; instance rows carry extra_env as pairs, ssh_host, ports
// with an IPv4 and an IPv6 entry, start_date in seconds.
//   vast.kill(id)            the host dies: the worker ends, the instance turns «offline»
//   vast.leftover(label)     an instance this stand-in already runs with that label (the sweep must destroy it)
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

export const FAKE_VAST_KEY = "fake-vast-key-0123456789abcdef0123";
const HOSTS = /^console\.vast\.ai$/;

/** Offers with Vast's field names and values cut from its public search (28.11.2026), ids made up; 7003, 7006 and 7008
 * charge for traffic (never rented: the owner, 28.11), the rest are free-traffic lines as the app now rents only those. */
export function sampleOffers() {
	const row = (id, gpu, ram, dph, down, downCost, disk, rel, dc, geo, hours, host) => ({
		id,
		ask_contract_id: id,
		gpu_name: gpu,
		num_gpus: 1,
		gpu_ram: ram,
		gpu_total_ram: ram,
		dph_total: dph,
		dph_base: dph * 0.99,
		inet_down: down,
		inet_up: down * 0.6,
		inet_down_cost: downCost,
		inet_up_cost: downCost,
		disk_space: disk,
		reliability: rel,
		reliability2: rel,
		hosting_type: dc ? 1 : 0,
		geolocation: geo,
		duration: hours * 3600,
		direct_port_count: 124,
		verification: "verified",
		rentable: true,
		rented: false,
		is_bid: false,
		host_id: host,
		machine_id: host * 10 + 1,
		storage_cost: 0.3333,
		cuda_max_good: 13,
		static_ip: false,
	});
	return [
		row(7001, "RTX 5090", 32607, 0.62, 2508.2, 0, 452.75, 0.9967, true, "Alberta, CA", 4415, 45028),
		row(7002, "RTX 5090", 32607, 0.71, 2078.7, 0, 2989.5, 0.9978, true, "Alberta, CA", 2951, 58675),
		row(7003, "RTX 5090", 32607, 0.995, 9274.1, 0.012, 373.6, 0.9894, true, "Czechia, CZ", 821, 61448),
		row(7004, "RTX 5090", 32607, 0.594, 285.3, 0, 512, 0.9947, false, "Taiwan, TW", 1171, 30344),
		row(7005, "RTX 5090", 32607, 0.66, 1900, 0, 800, 0.991, false, "Poland, PL", 900, 30501),
		row(7006, "RTX 4090", 24564, 0.938, 2157.5, 0.0326, 1114.75, 0.9972, true, "Maryland, US", 6654, 60163),
		row(7007, "RTX 4090", 24564, 0.39, 1200, 0, 400, 0.993, true, "Hungary, HU", 1075, 61697),
		row(7008, "RTX PRO 6000 WS", 97887, 1.924, 14041.6, 0.0117, 206.8, 0.9877, true, "Czechia, CZ", 527, 61486),
		row(7009, "RTX PRO 6000 S", 97887, 2.273, 9175.2, 0, 486.3, 0.9925, true, "Czechia, CZ", 5885, 59340),
	];
}

/** A tiny real PNG (8×8, one colour), what the stand-in worker «generates». */
function tinyPng(seed = 0) {
	const crcTable = Array.from({ length: 256 }, (_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c >>> 0;
	});
	const crc = (buf) => {
		let c = 0xffffffff;
		for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const td = Buffer.concat([Buffer.from(type), data]);
		const c = Buffer.alloc(4);
		c.writeUInt32BE(crc(td));
		return Buffer.concat([len, td, c]);
	};
	const w = 8;
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(w, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	const rows = [];
	for (let y = 0; y < w; y++) rows.push(Buffer.from([0, ...Array.from({ length: w }, () => [(seed * 40) & 255, 120, 200]).flat()]));
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

/** A self-signed certificate made the way the bootstrap makes it (openssl), and its sha256 (DER, hex). */
export function makeCert(dir) {
	fs.mkdirSync(dir, { recursive: true });
	const key = path.join(dir, "key.pem");
	const cert = path.join(dir, "cert.pem");
	execFileSync("openssl", ["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", key], { stdio: "ignore" });
	execFileSync("openssl", ["req", "-new", "-x509", "-key", key, "-out", cert, "-days", "2", "-subj", "/CN=gz-fake-worker"], { stdio: "ignore" });
	const pem = fs.readFileSync(cert, "utf8");
	const fp = crypto.createHash("sha256").update(new crypto.X509Certificate(pem).raw).digest("hex");
	return { key: fs.readFileSync(key), cert: pem, fp };
}

const readBody = (req) =>
	new Promise((resolve, reject) => {
		const chunks = [];
		req.on("data", (c) => chunks.push(c));
		req.on("end", () => resolve(Buffer.concat(chunks)));
		req.on("error", reject);
	});

/**
 * The worker's API in its --fake shape (docs/OWN-GPU.md §5, §6, §9) on loopback: the bootstrap's /hello and one PUT
 * /bundle, then /v1/*. Lease and max clocks as on the machine: no renewal within the lease and no job → it calls
 * GZ_FAKE_DESTROY_URL and stops. `w.mode`: wrongMac (the handshake's mac is wrong), dropPut (the next PUT of a file is
 * cut after half its bytes), dropOut (the next result download is cut after half), noReady (health never says ready),
 * destroy ("rest" | "none": what health reports), jobMs, packMs, readyMs, oom (the next job fails «out of memory»),
 * myMachine («My machine», §14.2: the worker its owner started — no bundle to take, no clock, release only wipes; the
 * result has `invite`, the line the app's field takes).
 * @param {{ env: Record<string, string>, port?: number, dir?: string, mode?: Record<string, unknown> }} o
 */
export async function startMiniWorker({ env, port = 0, dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-gpu-")), mode: m = {} } = {}) {
	const mode = { wrongMac: false, dropPut: false, dropOut: false, noReady: false, destroy: "rest", jobMs: 1200, packMs: 900, readyMs: 400, oom: false, myMachine: false, ...m };
	if (mode.myMachine) mode.destroy = "none";
	const token = env.GZ_TOKEN;
	const lease = Number(env.GZ_LEASE_SECONDS || 600) * 1000;
	const maxMs = Number(env.GZ_MAX_SECONDS || 8 * 3600) * 1000;
	const tls = makeCert(dir);
	const started = Date.now();
	const state = {
		bundle: false,
		readyAt: 0,
		leaseUntil: started + lease,
		maxUntil: started + maxMs,
		destroyed: false,
		destroyedBy: "",
		requests: [],
		unauthorized: 0,
		packs: {},
		files: new Map(), // sha → Buffer (partial or whole)
		whole: new Set(),
		jobs: new Map(), // id → job
		keys: new Map(), // key → id
	};
	let n = 0;
	const json = (res, status, body, headers = {}) => {
		res.writeHead(status, { "Content-Type": "application/json", ...headers });
		res.end(JSON.stringify(body));
	};
	const running = () => [...state.jobs.values()].some((j) => j.status === "running" || j.status === "waiting" || j.status === "loading");
	const selfDestroy = async (why) => {
		if (state.destroyed) return;
		state.destroyed = true;
		state.destroyedBy = why;
		clearInterval(clock);
		if (env.GZ_FAKE_DESTROY_URL) {
			await fetch(env.GZ_FAKE_DESTROY_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ why }) }).catch(() => {});
		}
		server.close();
		server.closeAllConnections?.();
	};
	if (mode.myMachine) {
		state.bundle = true;
		state.readyAt = started + mode.readyMs;
	}
	const clock = setInterval(() => {
		if (mode.myMachine) return;
		const now = Date.now();
		if (now > state.maxUntil) void selfDestroy("max");
		else if (now > state.leaseUntil && !running()) void selfDestroy("lease");
	}, 200);
	clock.unref?.();
	const tick = () => {
		const now = Date.now();
		for (const [name, p] of Object.entries(state.packs)) {
			if (p.state === "fetching") {
				p.done = Math.min(p.total, Math.round(((now - p.at) / mode.packMs) * p.total));
				if (p.done >= p.total) p.state = "ready";
			}
		}
		for (const j of state.jobs.values()) {
			if (j.status === "waiting" && now - j.at > 150) j.status = "running";
			if (j.status === "running") {
				j.progress = Math.min(1, (now - j.at) / mode.jobMs);
				if (j.oom) {
					j.status = "failed";
					j.error = "out of memory";
				} else if (j.progress >= 1) {
					const bytes = tinyPng(j.n);
					j.out = [bytes];
					j.status = "done";
					j.outputs = [{ n: 0, bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), mime: "image/png" }];
					j.gpuSeconds = mode.jobMs / 1000;
					j.endedAt = now;
				}
			}
		}
	};
	const server = https.createServer({ key: tls.key, cert: tls.cert }, async (req, res) => {
		const url = new URL(req.url, "https://x");
		const p = url.pathname;
		const authed = req.headers.authorization === `Bearer ${token}`;
		state.requests.push({ method: req.method, path: p, authed, at: Date.now() });
		tick();
		if (p === "/hello" && req.method === "GET") {
			const nonce = url.searchParams.get("n") ?? "";
			const mac = crypto.createHmac("sha256", mode.wrongMac ? "not-the-token" : token).update(nonce + tls.fp).digest("hex");
			return json(res, 200, { v: "fake-1", fp: tls.fp, mac });
		}
		if (!authed) {
			state.unauthorized++;
			return json(res, 401, { error: "unauthorized" });
		}
		// before the app's first lease call, any keyed request counts (the bootstrap's rule); after it, only the lease does
		if (!state.explicitLease) state.leaseUntil = Math.max(state.leaseUntil, Date.now() + lease);
		if (p === "/bundle" && req.method === "PUT") {
			const body = await readBody(req);
			const sha = crypto.createHash("sha256").update(body).digest("hex");
			if (state.bundle) return json(res, 409, { error: "bundle already taken" });
			if (env.GZ_BUNDLE_SHA256 && sha !== env.GZ_BUNDLE_SHA256) return json(res, 422, { error: "bundle hash" });
			state.bundle = true;
			state.readyAt = Date.now() + mode.readyMs;
			return json(res, 200, { ok: true });
		}
		if (!state.bundle) return json(res, 503, { error: "no worker yet" });
		if (p === "/v1/health") {
			return json(res, 200, {
				ready: !mode.noReady && Date.now() >= state.readyAt,
				v: "fake-1",
				gpu: "RTX 5090",
				vramMb: 32607,
				destroy: mode.destroy,
				leaseUntil: state.leaseUntil,
				maxUntil: state.maxUntil,
				packs: state.packs,
				loaded: [],
				queue: [...state.jobs.values()].filter((j) => j.status === "waiting").length,
				busySeconds: 0,
			});
		}
		if (p === "/v1/lease" && req.method === "POST") {
			const b = JSON.parse((await readBody(req)).toString() || "{}");
			state.leaseUntil = Date.now() + Math.max(10, Number(b.seconds) || 600) * 1000;
			state.explicitLease = true;
			return json(res, 200, { until: state.leaseUntil });
		}
		if (p === "/v1/models") {
			return json(res, 200, {
				models: [
					{
						model_id: "own/z-image-turbo",
						name: "Z-Image Turbo",
						type: "text-to-image",
						base_price: 0,
						description: "quick pictures",
						api_schema: { api_schemas: [{ request_schema: { type: "object", properties: { prompt: { type: "string" }, size: { type: "string" }, seed: { type: "integer" } }, required: ["prompt"] } }] },
						own: { classes: ["fast"], packs: { fast: ["z-image-turbo"] }, downloadGb: { fast: 12 }, seconds: { fast: { base: 4, per: "image" } }, licence: { id: "apache-2.0", name: "Apache 2.0", url: "https://www.apache.org/licenses/LICENSE-2.0", needsTick: false }, quick: true, proven: false },
					},
				],
			});
		}
		if (p === "/v1/packs" && req.method === "POST") {
			const b = JSON.parse((await readBody(req)).toString() || "{}");
			for (const name of b.names ?? []) if (!state.packs[name] || state.packs[name].state === "failed") state.packs[name] = { state: "fetching", done: 0, total: 12_000_000_000, at: Date.now() };
			return json(res, 200, { ok: true });
		}
		const fm = /^\/v1\/files\/([0-9a-f]{64})$/.exec(p);
		if (fm) {
			const sha = fm[1];
			if (req.method === "HEAD") {
				if (state.whole.has(sha)) {
					res.writeHead(200, { "Content-Length": String(state.files.get(sha).length) });
					return res.end();
				}
				const have = state.files.get(sha)?.length ?? 0;
				res.writeHead(have ? 206 : 404, { "X-Have": String(have) });
				return res.end();
			}
			if (req.method === "PUT") {
				const range = /bytes (\d+)-(\d+)\/(\d+)/.exec(String(req.headers["content-range"] ?? ""));
				const total = range ? Number(range[3]) : Number(req.headers["content-length"] ?? 0);
				const start = range ? Number(range[1]) : 0;
				const prev = state.files.get(sha) ?? Buffer.alloc(0);
				if (start !== prev.length) return json(res, 416, { error: "range", have: prev.length });
				if (mode.dropPut) {
					mode.dropPut = false;
					// half the piece arrives, then the connection is cut
					const want = Number(req.headers["content-length"] ?? 0);
					let got = Buffer.alloc(0);
					req.on("data", (c) => {
						got = Buffer.concat([got, c]);
						if (got.length >= want / 2) {
							state.files.set(sha, Buffer.concat([prev, got.subarray(0, Math.floor(want / 2))]));
							req.socket.destroy();
						}
					});
					return;
				}
				const body = await readBody(req);
				const next = Buffer.concat([prev, body]);
				state.files.set(sha, next);
				if (next.length >= total) {
					const is = crypto.createHash("sha256").update(next).digest("hex");
					if (is !== sha) {
						state.files.delete(sha);
						return json(res, 409, { error: "hash" });
					}
					state.whole.add(sha);
				}
				return json(res, 200, { have: next.length });
			}
		}
		if (p === "/v1/jobs" && req.method === "POST") {
			const b = JSON.parse((await readBody(req)).toString() || "{}");
			if (b.key && state.keys.has(b.key)) return json(res, 200, { id: state.keys.get(b.key) });
			for (const v of Object.values(b.input ?? {})) {
				const f = typeof v === "string" && /^file:([0-9a-f]{64})$/.exec(v);
				if (f && !state.whole.has(f[1])) return json(res, 400, { error: `missing file ${f[1]}` });
			}
			const id = `j${++n}`;
			state.jobs.set(id, { id, n, model: b.model, input: b.input, status: "waiting", at: Date.now(), progress: 0, oom: mode.oom });
			mode.oom = false;
			if (b.key) state.keys.set(b.key, id);
			return json(res, 200, { id });
		}
		const jm = /^\/v1\/jobs\/([^/]+)(?:\/out\/(\d+))?$/.exec(p);
		if (jm) {
			const job = state.jobs.get(jm[1]);
			if (!job) return json(res, 404, { error: "no such job" });
			if (jm[2] !== undefined) {
				const bytes = job.out?.[Number(jm[2])];
				if (!bytes) return json(res, 404, { error: "no output" });
				const sha = crypto.createHash("sha256").update(bytes).digest("hex");
				const r = /bytes=(\d+)-/.exec(String(req.headers.range ?? ""));
				const from = r ? Number(r[1]) : 0;
				if (from >= bytes.length) {
					res.writeHead(416, { "X-Sha256": sha });
					return res.end();
				}
				const part = bytes.subarray(from);
				res.writeHead(from ? 206 : 200, { "Content-Type": "image/png", "Content-Length": String(part.length), "X-Sha256": sha, ...(from ? { "Content-Range": `bytes ${from}-${bytes.length - 1}/${bytes.length}` } : {}) });
				if (mode.dropOut) {
					mode.dropOut = false;
					res.write(part.subarray(0, Math.floor(part.length / 2)));
					return setTimeout(() => res.socket?.destroy(), 30);
				}
				return res.end(part);
			}
			if (req.method === "DELETE") {
				if (["waiting", "running", "loading"].includes(job.status)) job.status = "cancelled";
				return json(res, 200, { ok: true });
			}
			const { out: _o, oom: _m, ...view } = job;
			return json(res, 200, view);
		}
		if (p === "/v1/release" && req.method === "POST" && mode.myMachine) {
			state.files.clear();
			state.whole.clear();
			return json(res, 200, { ok: true, destroy: "none" });
		}
		if (p === "/v1/release" && req.method === "POST") {
			json(res, 200, { ok: true });
			setTimeout(() => void selfDestroy("release"), 20);
			return;
		}
		return json(res, 404, { error: "unknown" });
	});
	await new Promise((r) => server.listen(port, "127.0.0.1", r));
	const bound = server.address().port;
	return {
		port: bound,
		fp: tls.fp,
		...(mode.myMachine ? { invite: `gaziyav-machine://${token}@127.0.0.1:${bound}#${tls.fp}` } : {}),
		state,
		mode,
		close: () => {
			clearInterval(clock);
			server.closeAllConnections?.();
			return new Promise((r) => server.close(() => r()));
		},
	};
}

/**
 * The REAL worker in --fake mode (fake-gpu-worker.mjs) when this Mac has a Python 3.9+; else (no Command Line Tools)
 * the small stand-in below, so the harness still runs — said once on stderr.
 */
async function startWorker(env, workerMode) {
	const bPath = path.join(import.meta.dirname, "fake-gpu-worker.mjs");
	if (fs.existsSync(bPath)) {
		const b = await import(bPath);
		if (typeof b.startFakeGpuWorker === "function") {
			try {
				return await b.startFakeGpuWorker({ env, port: 0, mode: workerMode });
			} catch (error) {
				if (!/python3 3\.9\+ is needed|the worker is not at/.test(String(error?.message ?? error))) throw error;
				if (!startWorker.said) console.error(`[fake-vast] ${error.message}: the stand-in worker is used`);
				startWorker.said = true;
			}
		}
	}
	return startMiniWorker({ env, mode: workerMode });
}

/** The Vast REST handler; `self` is the stand-in's own base URL (for the worker's self-destroy call). */
function makeVast(self) {
	const log = [];
	const mode = { taken: 0, exit: 0, bootMs: 1500, destroyFail: 0, limit: 0, limitText: 0, key: true, worker: {}, balance: 5.0, deny: /** @type {string[]} */ ([]), v0List: true, money: "credit" };
	const offers = sampleOffers();
	const instances = new Map();
	const destroyed = [];
	let balance = mode.balance;
	let lastTick = Date.now();
	let next = 900000;
	const charge = () => {
		const now = Date.now();
		const dt = (now - lastTick) / 3600000;
		lastTick = now;
		for (const i of instances.values()) if (i.status === "running" || i.status === "loading") balance -= i.offer.dph_total * dt;
	};
	const json = (res, status, body) => {
		res.writeHead(status, { "Content-Type": "application/json" });
		res.end(JSON.stringify(body));
	};
	const view = (i) => ({
		id: Number(i.id),
		machine_id: Number(i.offer.machine_id ?? 0),
		num_gpus: 1,
		extra_env: Object.entries(i.env ?? {}).filter(([k]) => k !== "GZ_TOKEN").map(([k, v]) => [k, v]),
		ssh_host: "ssh1.vast.ai",
		ssh_port: 20000 + (Number(i.id) % 1000),
		verification: "verified",
		disk_space: i.disk ?? 100,
		label: i.label,
		actual_status: i.status === "loading" ? "loading" : i.status,
		intended_status: i.status === "stopped" ? "stopped" : "running",
		is_bid: !!i.bid,
		cur_state: i.status === "running" ? "running" : "stopped",
		public_ipaddr: i.status === "running" ? "127.0.0.1" : null,
		ports: i.status === "running" && i.worker ? { "8443/tcp": [{ HostIp: "0.0.0.0", HostPort: String(i.worker.port) }, { HostIp: "::", HostPort: String(i.worker.port) }] } : {},
		dph_total: i.offer.dph_total,
		gpu_name: i.offer.gpu_name,
		host_id: i.offer.host_id,
		start_date: i.created / 1000,
		image_uuid: i.image,
	});
	const end = async (i, why) => {
		if (i.ended) return;
		i.ended = true;
		await i.worker?.close?.().catch?.(() => {});
		i.status = why;
	};
	const boot = async (i) => {
		await new Promise((r) => setTimeout(r, mode.bootMs));
		if (i.ended) return;
		if (i.exit) {
			i.status = "exited";
			return;
		}
		i.worker = await startWorker({ ...i.env, GZ_FAKE_DESTROY_URL: `${self()}/api/v0/fake/self-destroy/${i.id}` }, mode.worker);
		i.status = "running";
	};
	const handle = async (req, res, host, p, url, body) => {
		charge();
		const entry = { method: req.method, path: p, at: Date.now(), auth: req.headers.authorization === `Bearer ${FAKE_VAST_KEY}` ? "key-ok" : req.headers.authorization ? "key-wrong" : "none" };
		log.push(entry);
		const sd = /^\/api\/v0\/fake\/self-destroy\/(\d+)$/.exec(p);
		if (sd) {
			const i = instances.get(sd[1]);
			if (i) {
				i.selfDestroyed = JSON.parse(body.toString() || "{}").why ?? "yes";
				instances.delete(i.id);
				destroyed.push({ id: i.id, by: "self", why: i.selfDestroyed, at: Date.now() });
				void end(i, "destroyed");
			}
			return json(res, 200, { success: true });
		}
		if (mode.limit > 0) {
			mode.limit--;
			return json(res, 429, { detail: "API requests too frequent endpoint threshold=4.5" });
		}
		if (mode.limitText > 0) {
			mode.limitText--;
			res.writeHead(429, { "Content-Type": "text/plain" });
			return res.end("API requests too frequent");
		}
		if (entry.auth === "none") return json(res, 403, { success: false, error: "auth_error", msg: "This action requires login." });
		if (entry.auth !== "key-ok" || !mode.key) return json(res, 401, { success: false, error: "invalid_api_key", msg: "Invalid API key" });
		entry.call = /^\/api\/v0\/users\/current\/?$/.test(p)
			? "user"
			: /^\/api\/v0\/bundles\/?$/.test(p)
				? "search"
				: /^\/api\/v0\/asks\//.test(p)
					? "rent"
					: /^\/api\/v[01]\/instances\/?$/.test(p)
						? "list"
						: /^\/api\/v0\/instances\/\d+\/?$/.test(p)
							? req.method === "DELETE"
								? "destroy"
								: "show"
							: "";
		if (entry.call && mode.deny.includes(entry.call)) return json(res, 403, { success: false, error: "auth_error", msg: "Your API key does not have permission to access this endpoint." });
		const money = Math.round(balance * 1000) / 1000;
		if (p === "/api/v0/users/current/" || p === "/api/v0/users/current") return json(res, 200, { id: 1, key_id: 7, sid: "s", ssh_key: "", balance: mode.money === "balance" ? money : 0, credit: mode.money === "balance" ? 0 : money, can_pay: true, has_billing: true, email: "test@example.invalid", api_key: "redacted-by-the-fake" });
		if ((p === "/api/v1/instances/" || p === "/api/v1/instances") && req.method === "GET") {
			const limit = Math.max(1, Math.min(25, Number(url.searchParams.get("limit")) || 25));
			const after = url.searchParams.get("after_token");
			const all = [...instances.values()].sort((a, b) => Number(a.id) - Number(b.id));
			const from = after ? Number(Buffer.from(after, "base64").toString("utf8")) : 0;
			const rest = all.filter((i) => Number(i.id) > from);
			const page = rest.slice(0, limit);
			return json(res, 200, { success: true, instances_found: page.length, total_instances: all.length, label_counts: {}, next_token: rest.length > page.length ? Buffer.from(String(page.at(-1).id)).toString("base64") : null, instances: page.map(view) });
		}
		if ((p === "/api/v0/bundles/" || p === "/api/v0/bundles") && req.method === "POST") {
			const q = JSON.parse(body.toString() || "{}");
			const taken = new Set([...instances.values()].map((i) => i.offer.id));
			const ok = (o) => {
				for (const [k, f] of Object.entries(q)) {
					if (!f || typeof f !== "object" || Array.isArray(f)) continue;
					const v = k === "datacenter" ? o.hosting_type === 1 : k === "verified" ? o.verification === "verified" : o[k];
					if (v === undefined) continue;
					if ("eq" in f && v !== f.eq) return false;
					if ("gte" in f && !(v >= f.gte)) return false;
					if ("lte" in f && !(v <= f.lte)) return false;
					if ("in" in f && !f.in.includes(v)) return false;
				}
				return true;
			};
			// the cheap seat (type "bid"): the same machines as interruptible offers, their least bid half the on-demand price
			const pool = q.type === "bid" ? offers.map((o) => ({ ...o, is_bid: true, min_bid: Math.round(o.dph_total * 0.5 * 1000) / 1000 })) : offers;
			return json(res, 200, { offers: pool.filter((o) => !taken.has(o.id) && ok({ ...o, dph_total: o.min_bid ?? o.dph_total })).sort((a, b) => (a.min_bid ?? a.dph_total) - (b.min_bid ?? b.dph_total)) });
		}
		const ask = /^\/api\/v0\/asks\/(\d+)\/?$/.exec(p);
		if (ask && req.method === "PUT") {
			const offer = offers.find((o) => String(o.id) === ask[1]);
			if (!offer || [...instances.values()].some((i) => i.offer.id === offer.id)) return json(res, 404, { success: false, error: "no_such_ask", msg: "Offer no longer available" });
			if (mode.taken > 0) {
				mode.taken--;
				return json(res, 410, { success: false, error: "no_such_ask", msg: "Offer no longer available" });
			}
			if (balance <= 0) return json(res, 402, { success: false, msg: "insufficient credit" });
			const b = JSON.parse(body.toString() || "{}");
			const id = String(++next);
			const env = {};
			for (const [k, v] of Object.entries(b.env ?? {})) if (!k.startsWith("-p ")) env[k] = v;
			const i = { id, offer, label: b.label, image: b.image, env, args: b.args, onstart: b.onstart, disk: b.disk, runtype: b.runtype, status: "loading", created: Date.now(), exit: mode.exit > 0, bid: typeof b.price === "number" ? b.price : null };
			if (mode.exit > 0) mode.exit--;
			instances.set(id, i);
			void boot(i);
			return json(res, 200, { success: true, new_contract: Number(id) });
		}
		const show = /^\/api\/v0\/instances\/(\d+)\/?$/.exec(p);
		if (show && req.method === "GET") {
			const i = instances.get(show[1]);
			if (!i) return json(res, 200, { instances: null });
			return json(res, 200, { instances: view(i) });
		}
		if ((p === "/api/v0/instances/" || p === "/api/v0/instances") && req.method === "GET") {
			if (!mode.v0List) return json(res, 410, { success: false, error: "deprecated", msg: "Use /api/v1/instances/." });
			return json(res, 200, { instances: [...instances.values()].map(view) });
		}
		if (show && req.method === "DELETE") {
			if (mode.destroyFail > 0) {
				mode.destroyFail--;
				return json(res, 500, { success: false, error: "server_error" });
			}
			const i = instances.get(show[1]);
			if (!i) return json(res, 404, { success: false, error: "no_such_instance" });
			instances.delete(i.id);
			destroyed.push({ id: i.id, by: "app", at: Date.now() });
			void end(i, "destroyed");
			return json(res, 200, { success: true });
		}
		return json(res, 404, { error: "unknown" });
	};
	return {
		handle,
		log,
		mode,
		offers,
		instances,
		destroyed,
		get balance() {
			charge();
			return balance;
		},
		set balance(v) {
			charge();
			balance = v;
		},
		/** An interruptible card is outbid: its worker ends and the instance turns «stopped» (it would bill its disk). */
		outbid: async (id) => {
			const i = instances.get(String(id));
			if (i) await end(i, "stopped");
		},
		/** The host dies: its worker ends, the instance turns «offline». */
		kill: async (id) => {
			const i = instances.get(String(id));
			if (i) await end(i, "offline");
		},
		/** An instance that already runs with this label (a machine left from an earlier run). */
		leftover: (label, offerId = 7005) => {
			const offer = offers.find((o) => o.id === offerId) ?? offers[0];
			const id = String(++next);
			instances.set(id, { id, offer, label, status: "running", created: Date.now(), env: {} });
			return id;
		},
		/** Ends every worker it started. */
		closeAll: async () => {
			for (const i of instances.values()) await end(i, "destroyed");
		},
	};
}

/** On fake-fal.mjs's port: the app is pointed at it by STUDIO_FAKE_NET (every outside request arrives as /<host>/<path>). */
export function mountFakeVast(fal) {
	const v = makeVast(() => `${fal.url}/console.vast.ai`);
	fal.mount({ hosts: HOSTS, handle: v.handle });
	return v;
}

/** On a port of its own (unit tests): `base` is what VastHost takes as its API root. */
export async function startFakeVast() {
	let url = "";
	const v = makeVast(() => `${url}/console.vast.ai`);
	const server = http.createServer(async (req, res) => {
		const u = new URL(req.url, "http://x");
		const [, host, ...rest] = u.pathname.split("/");
		const body = await readBody(req);
		if (!HOSTS.test(host)) {
			res.writeHead(404);
			return res.end();
		}
		return v.handle(req, res, host, `/${rest.join("/")}`, u, body);
	});
	await new Promise((r) => server.listen(0, "127.0.0.1", r));
	url = `http://127.0.0.1:${server.address().port}`;
	return Object.assign(v, {
		url,
		base: `${url}/console.vast.ai/api/v0`,
		close: async () => {
			await v.closeAll();
			server.closeAllConnections?.();
			await new Promise((r) => server.close(() => r()));
		},
	});
}
