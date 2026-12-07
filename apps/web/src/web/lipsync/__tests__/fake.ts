// In-process stand-in for the same-origin Modal proxy and the page's media. Every request is recorded; no network,
// credential or paid API is involved.
import type { Media, Probe } from "../media";

export const KEY = "legacy-browser-key-that-must-be-forgotten";

export interface Call {
	method: string;
	url: string;
	auth: string | null;
	body?: unknown;
}

interface FakeJob {
	endpoint: string;
	input: Record<string, unknown>;
	output: "image" | "video" | "audio";
	resumeKey?: string;
	polls: number;
	cancelled: boolean;
}

export function fakeProvider() {
	const calls: Call[] = [];
	const files = new Map<string, Blob>();
	const jobs = new Map<string, FakeJob>();
	const idempotency = new Map<string, string>();
	const mode = { polls: 2, failNext: 0, failDownload: 0, hang: false, connected: true };
	let n = 0;
	const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });
	const request = (id: string, endpoint: string) => ({ request_id: id, endpoint, status_url: `/api/modal/jobs/${id}/status`, response_url: `/api/modal/jobs/${id}`, cancel_url: `/api/modal/jobs/${id}/cancel` });
	files.set("speech.wav", new Blob([JSON.stringify({ d: 3.2, a: true })], { type: "audio/wav" }));
	files.set("result.mp4", new Blob([JSON.stringify({ d: 3.2, v: true, a: true })], { type: "video/mp4" }));
	files.set("picture.png", new Blob(["picture"], { type: "image/png" }));

	const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		if (mode.hang) return new Promise<Response>(() => {});
		const u = new URL(String(input), "http://page.test");
		const headers = (init.headers ?? {}) as Record<string, string>;
		const method = (init.method ?? "GET").toUpperCase();
		let body: unknown = init.body;
		if (typeof init.body === "string") {
			try { body = JSON.parse(init.body); } catch {}
		}
		calls.push({ method, url: `${u.pathname}${u.search}`, auth: headers.Authorization ?? null, body });
		if (u.origin !== "http://page.test" || !u.pathname.startsWith("/api/modal/")) return json({ error: "external provider access is forbidden" }, 403);
		if (method !== "GET" && headers["X-Studio"] !== "1") return json({ error: "missing editor marker" }, 403);
		if (u.pathname === "/api/modal/status") return json({ connected: mode.connected, name: "Gaziyav Modal", ...(mode.connected ? {} : { error: "not configured" }) });
		if (u.pathname === "/api/modal/check") return json({ ok: mode.connected });
		if (u.pathname === "/api/modal/upload" && method === "POST") {
			if (!mode.connected) return json({ error: "not configured", errorKey: "web.no_key" }, 503);
			const handle = `modal-file:uploads/${++n}-${u.searchParams.get("name") ?? "file.bin"}`;
			files.set(handle, init.body as Blob);
			return json({ url: handle });
		}
		if (u.pathname === "/api/modal/jobs" && method === "POST") {
			if (!mode.connected) return json({ error: "not configured", errorKey: "web.no_key" }, 503);
			const b = body as { endpoint: string; input: Record<string, unknown>; output: FakeJob["output"]; resumeKey?: string };
			const held = b.resumeKey ? idempotency.get(b.resumeKey) : undefined;
			if (held) return json(request(held, jobs.get(held)?.endpoint ?? b.endpoint));
			const id = `req-${++n}`;
			jobs.set(id, { endpoint: b.endpoint, input: b.input, output: b.output, resumeKey: b.resumeKey, polls: 0, cancelled: false });
			if (b.resumeKey) idempotency.set(b.resumeKey, id);
			return json(request(id, b.endpoint));
		}
		let match = /^\/api\/modal\/jobs\/([\w-]+)\/status$/.exec(u.pathname);
		if (match) {
			const job = jobs.get(match[1]);
			if (!job) return json({ status: "NOT_FOUND" });
			if (job.cancelled) return json({ status: "CANCELLED" });
			job.polls++;
			if (job.polls === 1) return json({ status: "IN_QUEUE", queue_position: 1 });
			if (job.polls <= mode.polls) return json({ status: "IN_PROGRESS", progress: Math.min(0.9, job.polls / (mode.polls + 1)), stage: "mock Modal worker" });
			if (mode.failNext > 0) return mode.failNext--, json({ status: "COMPLETED", error: "Stand-in failure", error_type: "internal_error" });
			return json({ status: "COMPLETED", progress: 1 });
		}
		match = /^\/api\/modal\/jobs\/([\w-]+)\/cancel$/.exec(u.pathname);
		if (match) {
			const job = jobs.get(match[1]);
			if (job) job.cancelled = true;
			return json({ cancelled: !!job });
		}
		match = /^\/api\/modal\/jobs\/([\w-]+)$/.exec(u.pathname);
		if (match) {
			const job = jobs.get(match[1]);
			if (!job) return json({ error: "unknown job" }, 404);
			const url = `modal-result:${match[1]}/0`;
			return json(job.output === "audio" ? { audio: { url } } : job.output === "video" ? { video: { url } } : { images: [{ url }] });
		}
		if (u.pathname === "/api/modal/download" && method === "POST") {
			if (mode.failDownload > 0) return mode.failDownload--, json({ detail: "unavailable" }, 503);
			const b = body as { url: string; output: FakeJob["output"] };
			const id = /^modal-result:([\w-]+)\/\d+$/.exec(b.url)?.[1];
			if (!id || !jobs.has(id)) return json({ error: "not found" }, 404);
			const name = b.output === "audio" ? "speech.wav" : b.output === "video" ? "result.mp4" : "picture.png";
			const file = files.get(name) as Blob;
			return new Response(file, { headers: { "Content-Type": file.type } });
		}
		return json({ error: `${method} ${u.pathname}` }, 404);
	}) as typeof globalThis.fetch;
	const submits = (re: RegExp) => calls.filter((c) => c.method === "POST" && c.url === "/api/modal/jobs" && re.test(String((c.body as { endpoint?: string })?.endpoint ?? ""))).length;
	return { fetch, calls, files, jobs, mode, submits };
}

/** Test media: a blob is JSON {d: seconds, v: has video, a: has sound}; preparing a span gives {d: length}. */
export async function readFake(blob: Blob): Promise<{ d: number; v?: boolean; a?: boolean; hdr?: boolean }> {
	try {
		return JSON.parse(await blob.text());
	} catch {
		return { d: 0 };
	}
}

export const fakeMedia: Media = {
	async probe(blob): Promise<Probe> {
		const f = await readFake(blob);
		return { duration: f.d, hasVideo: !!f.v, hasAudio: !!f.a, width: 1080, height: 1920, fps: 30, hdr: !!f.hdr };
	},
	async prepareSpan(blob, start, length) {
		const f = await readFake(blob);
		const d = Math.min(f.d, start + length) - start;
		return { file: new Blob([JSON.stringify({ d, v: true, a: true, from: start })], { type: "video/mp4" }), info: { duration: f.d, hasVideo: true, hasAudio: true, width: 1080, height: 1920, fps: 30, hdr: false } };
	},
	async voiceSample(blob, start, length) {
		const f = await readFake(blob);
		return { file: new Blob([JSON.stringify({ d: Math.min(f.d - start, length), a: true })], { type: "audio/wav" }), seconds: Math.min(f.d - start, length) };
	},
};

export const clip = (seconds: number, name = "talk.mp4") => new File([JSON.stringify({ d: seconds, v: true, a: true })], name, { type: "video/mp4", lastModified: 1 });
export const sound = (seconds: number, name = "voice.m4a") => new File([JSON.stringify({ d: seconds, a: true })], name, { type: "audio/mp4", lastModified: 1 });
