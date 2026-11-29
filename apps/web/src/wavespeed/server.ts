// WaveSpeed (wavespeed.ai) for the server: the user's key, its prediction API (POST /api/v3/<model> → poll
// /api/v3/predictions/<id>/result), file uploads, the balance. Every request goes through the same proxied fetch as the
// other APIs (http.ts `call`), so the VPN and the tests' stand-in apply.
//
// The key: the app keeps it encrypted (GaziyavShell/modules/provider-keys.js) and hands it to this process as a message:
// never written in clear, never logged, never sent to the page. Facts from wavespeed.ai/docs (22.11.2026): the answer is
// {code, message, data}; a task is `created | processing | completed | failed`, its files are `data.outputs`; a task can
// be deleted but not stopped once it runs; uploads are a ticket (POST /media/uploads) and a PUT of the bytes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CancelledError, StudioError, throwIfAborted } from "@/studio/server/errors";
import { call, download, sleep, uploadSeconds } from "@/studio/server/http";
import { vpnShort } from "@/net/proxy";
import { paidMap } from "@/ai/paid-jobs";
import { clearEmpty, noteEmpty } from "@/ai/empty";
import { studioHome } from "@/studio/server/settings";

const API = "https://api.wavespeed.ai/api/v3";
export const WAVESPEED_LLM = "https://llm.wavespeed.ai/v1";
const SERVICE = "WaveSpeed";
// (read when used, not when this file loads: the unit tests set it per file — http.ts has the same rule)
const TEST = () => process.env.STUDIO_TEST === "1";

// ───────────────────────── the key ─────────────────────────

type Holder = { __gaziyavWsKey?: string | null; __gaziyavWsListening?: boolean; __gaziyavWsKeyChanged?: () => void };
const g = globalThis as Holder;

export function listenForWavespeedKey() {
	const port = (process as unknown as { parentPort?: { on: (e: string, f: (m: unknown) => void) => void; postMessage: (m: unknown) => void } }).parentPort;
	if (!port || g.__gaziyavWsListening) return;
	g.__gaziyavWsListening = true;
	port.on("message", (m) => {
		const d = ((m as { data?: unknown })?.data ?? m) as { type?: string; provider?: string; key?: unknown };
		if (d?.type === "provider-key" && d.provider === "wavespeed") {
			const next = typeof d.key === "string" && d.key.trim() ? d.key.trim() : null;
			const changed = next !== g.__gaziyavWsKey;
			if (changed) clearEmpty("wavespeed");
			g.__gaziyavWsKey = next;
			// a new key: the list of models is read again with it (wavespeed/gen-catalog.ts)
			if (changed) g.__gaziyavWsKeyChanged?.();
		}
	});
	port.postMessage({ type: "provider-key-request", provider: "wavespeed" });
}

export function wavespeedKey(): string | null {
	listenForWavespeedKey();
	return g.__gaziyavWsKey || null;
}

export const wavespeedHint = (): string | null => {
	const k = wavespeedKey();
	return k ? `…${k.slice(-4)}` : null;
};

export function wavespeedAuth(): Record<string, string> {
	const k = wavespeedKey();
	if (!k) throw new StudioError("Add your WaveSpeed key first: Settings → Services.");
	return { Authorization: `Bearer ${k}` };
}

// ───────────────────────── answers ─────────────────────────

type Answer<T> = { code?: number; message?: string; msg?: string; error?: string; data?: T };

/** WaveSpeed's own sentences, whole: errors.ts adds no «can't reach the site» to them. */
const said = (text: string, transient = false) => new StudioError(text, { plain: true, transient });

function failure(status: number, code: number | undefined, text: string): StudioError {
	if (status === 401 || code === 401) {
		clearEmpty("wavespeed");
		return said("WaveSpeed didn't accept the key. Check it in Settings → Services.");
	}
	if (status === 402 || code === 402 || /insufficient|not enough|balance|top.?up|credit/i.test(text)) {
		// remembered for 15 min: price_plan says WaveSpeed is empty, Claude's paid steps on it stop first (ai/empty.ts)
		noteEmpty("wavespeed");
		// `empty`: nothing was charged, so the same request may go to kie.ai instead (cloud/server.ts)
		return Object.assign(said("WaveSpeed: the balance is empty. Top it up on wavespeed.ai, then press Retry. Nothing was charged."), { empty: true });
	}
	if (code === 1200 || /moderation|sensitive|policy/i.test(text)) return said(`WaveSpeed's content filter refused this: ${text || "the content was flagged"}. Change the description or the picture and press Retry. Nothing was charged.`);
	if (code === 1402) return said("WaveSpeed couldn't open a file it was sent. Press Retry.", true);
	if (status === 400 || status === 422 || (code !== undefined && code >= 1400 && code < 1500)) return said(`WaveSpeed didn't accept these settings: ${text || "invalid input"}.`);
	return said(`WaveSpeed: ${text || `error ${code ?? status}`}.`, status >= 500 || (code ?? 0) >= 5000 || status === 429);
}

/**
 * One request: 429 and 5xx wait and go again; a dropped connection too when `again` says a repeat can't create a second
 * job. `submit` (the POST that bills): only what surely did nothing is repeated (http.ts «submit»).
 */
async function ask<T>(url: string, init: RequestInit, o: { signal?: AbortSignal; again?: boolean; submit?: boolean; timeout?: number }): Promise<T | undefined> {
	for (let attempt = 1; ; attempt++) {
		throwIfAborted(o.signal);
		const wait = (TEST() ? 80 : 1500) * 2 ** Math.min(attempt, 5);
		let j: Answer<T>;
		try {
			const res = await call(url, init, { service: SERVICE, signal: o.signal, timeout: o.timeout ?? 60, retry: o.submit ? "submit" : "none" });
			j = (await res.json()) as Answer<T>;
		} catch (error) {
			throwIfAborted(o.signal);
			const m = /Details: HTTP (\d{3})/.exec((error as Error).message ?? "");
			const status = m ? Number(m[1]) : 0;
			if (status === 401 || status === 402) throw failure(status, undefined, "");
			if (!o.submit && attempt < 6 && (status === 429 || status >= 500 || (o.again && !status))) {
				await sleep(wait, o.signal);
				continue;
			}
			throw error;
		}
		if (j.code === 200 || j.code === 0 || (j.code === undefined && j.data !== undefined)) return j.data;
		if (j.code === 429 && attempt < 8) {
			await sleep(wait, o.signal);
			continue;
		}
		throw failure(0, j.code, String(j.message ?? j.msg ?? j.error ?? ""));
	}
}

// ───────────────────────── files ─────────────────────────

const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".webm": "video/webm", ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac" };
const uploads = new Map<string, { url: string; at: number }>();

/** The first `download_url` anywhere in an answer (the ticket's own shape is read defensively). */
function downloadUrl(v: unknown): string | undefined {
	if (!v || typeof v !== "object") return undefined;
	const o = v as Record<string, unknown>;
	if (typeof o.download_url === "string") return o.download_url;
	for (const x of Object.values(o)) {
		const u = downloadUrl(x);
		if (u) return u;
	}
	return undefined;
}

/** A local file on WaveSpeed's storage (the models read their inputs from a link). */
export async function uploadToWavespeed(file: string, signal?: AbortSignal): Promise<string> {
	const st = fs.statSync(file);
	const key = crypto.createHash("sha1").update(`${file}:${st.size}:${st.mtimeMs}`).digest("hex");
	const hit = uploads.get(key);
	if (hit && Date.now() - hit.at < 3 * 3600 * 1000) return hit.url;
	const ext = path.extname(file).toLowerCase();
	const name = `gz_${crypto.randomBytes(5).toString("hex")}${ext || ".bin"}`;
	const headers = { ...wavespeedAuth(), "Content-Type": "application/json" };
	const ticket = await ask<{ upload?: { method?: string; url?: string; headers?: Record<string, string> } } & Record<string, unknown>>(`${API}/media/uploads`, { method: "POST", headers, body: JSON.stringify({ filename: name, size: st.size, content_type: TYPES[ext] }) }, { signal, submit: true });
	const target = ticket?.upload;
	if (!target?.url) throw new StudioError("WaveSpeed didn't take the file. Press Retry.", { plain: true });
	await call(target.url, { method: target.method || "PUT", headers: { ...(target.headers ?? {}), ...(target.headers?.["Content-Type"] || target.headers?.["content-type"] ? {} : { "Content-Type": TYPES[ext] ?? "application/octet-stream" }) }, body: await fs.promises.readFile(file) }, { service: SERVICE, signal, timeout: uploadSeconds(st.size), retry: "submit" });
	const url = downloadUrl(ticket);
	if (!url) throw new StudioError("WaveSpeed didn't keep the file. Press Retry.", { plain: true });
	uploads.set(key, { url, at: Date.now() });
	return url;
}

// ───────────────────────── predictions ─────────────────────────

export interface WsRun {
	signal?: AbortSignal;
	onStatus?: (text: string) => void;
	onProgress?: (p: number) => void;
	expectSeconds?: number;
	timeoutSeconds?: number;
	/** Names a job whose input holds per-run links, for a Retry. */
	resumeKey?: string;
}

interface Prediction {
	id?: string;
	status?: string;
	outputs?: unknown[];
	error?: string;
	code?: number;
}

export interface WsResult {
	urls: string[];
	/** Dollars WaveSpeed really charged, when it says (it does not: the catalog's price stands). */
	usd?: number;
}

/** Paid predictions whose file isn't on this Mac yet: Retry comes back to them (the same rule as kie.ai's). */
type Paid = { taskId: string; at: number; urls: string[]; following?: boolean; result?: WsResult };
const paid = paidMap<Paid>("wavespeed");

const urlsOf = (outputs: unknown[] | undefined): string[] => (outputs ?? []).flatMap((o) => (typeof o === "string" && /^https?:\/\//.test(o) ? [o] : o && typeof o === "object" && typeof (o as { url?: unknown }).url === "string" ? [(o as { url: string }).url] : []));

/** One prediction, start to finish. */
export async function runWavespeed(model: string, input: Record<string, unknown>, o: WsRun = {}): Promise<WsResult> {
	throwIfAborted(o.signal);
	let key = o.resumeKey ?? crypto.createHash("sha1").update(`${model}\n${JSON.stringify(input)}`).digest("hex");
	const held = paid.get(key);
	if (held?.following) key = `${key}:${crypto.randomUUID()}`;
	const kept = held && !held.following && Date.now() - held.at < 3 * 3600 * 1000 ? held : undefined;
	if (kept?.result) {
		o.onProgress?.(1);
		return kept.result;
	}
	const headers = { ...wavespeedAuth(), "Content-Type": "application/json" };
	let taskId = kept?.taskId;
	if (!taskId) {
		o.onStatus?.("sending the job to WaveSpeed");
		const d = await ask<Prediction>(`${API}/${model}`, { method: "POST", headers, body: JSON.stringify(input) }, { signal: o.signal, submit: true });
		taskId = d?.id;
		if (!taskId) throw said("WaveSpeed didn't start the job. Press Retry.");
		clearEmpty("wavespeed");
		// a model that answers at once (sync outputs) needs no polling
		const now = urlsOf(d?.outputs);
		if (String(d?.status).toLowerCase() === "completed" && now.length) {
			const result: WsResult = { urls: now };
			paid.set(key, { taskId, at: Date.now(), urls: now, result });
			paid.save();
			o.onProgress?.(1);
			return result;
		}
	}
	if (kept) kept.following = true;
	else paid.set(key, { taskId, at: Date.now(), urls: [], following: true });
	const started = Date.now();
	const limit = (TEST() && Number(process.env.STUDIO_TEST_WS_LIMIT)) || (o.timeoutSeconds ?? 1800) * 1000;
	const expect = Math.max(5, o.expectSeconds ?? 60) * 1000;
	const step = TEST() ? 150 : 2500;
	let ran = false;
	let misses = 0;
	let lastMiss: unknown = null;
	try {
		for (;;) {
			throwIfAborted(o.signal);
			if (Date.now() - started > limit) {
				if (misses > 0 && lastMiss) throw lastMiss;
				const min = Math.max(1, Math.round(limit / 60000));
				if (ran) throw said(`WaveSpeed didn't finish within ${min} min. Press Retry to keep waiting for this job, or pick another model.`);
				paid.delete(key);
				throw said(`WaveSpeed never started this job: it stayed in its queue for ${min} min. Nothing was charged. Press Retry, or pick another model.`);
			}
			let r: Prediction | undefined;
			try {
				r = await ask<Prediction>(`${API}/predictions/${encodeURIComponent(taskId)}/result`, { headers: wavespeedAuth() }, { signal: o.signal, again: true });
				misses = 0;
			} catch (error) {
				throwIfAborted(o.signal);
				if (kept && error instanceof StudioError && /not found|\b404\b/i.test(error.message)) {
					paid.delete(key);
					return await runWavespeed(model, input, o);
				}
				if (!(error instanceof StudioError && error.transient) || ++misses > 60) throw error;
				lastMiss = error;
				o.onStatus?.(`waiting for WaveSpeed (${vpnShort() ?? "the connection dropped"}; the job keeps running there)`);
				await sleep(step * 2, o.signal);
				continue;
			}
			const state = String(r?.status ?? "").toLowerCase();
			if (state === "completed") {
				const urls = urlsOf(r?.outputs);
				if (!urls.length) {
					paid.delete(key);
					throw said("WaveSpeed finished without a file. Press Retry.");
				}
				const result: WsResult = { urls };
				Object.assign(paid.get(key) ?? {}, { result, urls });
				paid.save();
				o.onProgress?.(1);
				return result;
			}
			// (a job WaveSpeed cancelled, timed out or deleted is over too: it used to be polled until the limit)
			if (state === "failed" || state === "cancelled" || state === "canceled" || state === "timeout" || state === "deleted") {
				paid.delete(key);
				throw failure(0, r?.code, String(r?.error || "the job failed").replace(/[.\s]+$/, ""));
			}
			const waited = Math.round((Date.now() - started) / 1000);
			const for_ = waited < 60 ? `${waited} s` : `${Math.floor(waited / 60)} min ${waited % 60} s`;
			if (state === "processing") {
				ran = true;
				o.onStatus?.(`working on WaveSpeed · ${for_}`);
				o.onProgress?.(Math.min(0.95, 1 - Math.exp((-1.6 * (Date.now() - started)) / expect)));
			} else {
				o.onStatus?.(`waiting in the WaveSpeed queue · ${for_}`);
			}
			await sleep(step, o.signal);
		}
	} catch (error) {
		if (error instanceof CancelledError || o.signal?.aborted) throw new CancelledError();
		throw error;
	} finally {
		const job = paid.get(key);
		if (job) job.following = false;
	}
}

/** A finished file saved at once (WaveSpeed's links are temporary). */
export async function fetchWavespeedResult(url: unknown, dest: string, signal?: AbortSignal): Promise<string> {
	if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new StudioError("WaveSpeed finished without a file. Press Retry.", { plain: true });
	await download(url, dest, { signal, service: SERVICE });
	for (const [key, job] of paid) if (job.urls.includes(url)) paid.delete(key);
	return dest;
}

// ───────────────────────── the catalog and the price of a request ─────────────────────────

/** Every model WaveSpeed offers this key, as it lists them (id, type, base price, the inputs' schema). */
export async function wavespeedModels(signal?: AbortSignal): Promise<unknown[]> {
	const d = await ask<unknown>(`${API}/models`, { headers: wavespeedAuth() }, { signal, again: true, timeout: 60 });
	return Array.isArray(d) ? d : Array.isArray((d as { models?: unknown[] } | undefined)?.models) ? ((d as { models: unknown[] }).models) : [];
}

/**
 * WaveSpeed's own price of one request in US dollars: `payable` is what the account is charged (its discount applied),
 * `list` the price before it. Asked before a run; a request WaveSpeed can't price (its codes 4005–4007) is `null` — never
 * a guess, and never a mark that the balance is empty.
 */
export async function wavespeedPrice(modelId: string, input?: Record<string, unknown>, signal?: AbortSignal): Promise<{ payable: number; list: number } | null> {
	let j: Answer<{ price?: number; discounted_price?: number }>;
	try {
		const res = await call(`${API}/model/price`, { method: "POST", headers: { ...wavespeedAuth(), "Content-Type": "application/json" }, body: JSON.stringify({ model_id: modelId, ...(input ? { input } : {}) }) }, { service: SERVICE, signal, timeout: 20, retry: "none" });
		j = (await res.json()) as typeof j;
	} catch (error) {
		throwIfAborted(signal);
		if (/Details: HTTP 401/.test((error as Error).message ?? "")) throw failure(401, undefined, "");
		return null;
	}
	if (j.code === 401) throw failure(401, 401, "");
	const list = Number(j.data?.price);
	const payable = Number(j.data?.discounted_price ?? j.data?.price);
	if (!(j.code === 200 || j.code === 0 || j.code === undefined) || !Number.isFinite(payable) || payable < 0) return null;
	return { payable, list: Number.isFinite(list) ? list : payable };
}

// ───────────────────────── the balance, what was spent ─────────────────────────

/** The account balance in US dollars. */
export async function wavespeedBalance(): Promise<number> {
	const d = await ask<{ balance?: number }>(`${API}/balance`, { headers: wavespeedAuth() }, { again: true });
	return Number(d?.balance) || 0;
}

export async function checkWavespeedKey(): Promise<{ ok: true; balance: number } | { ok: false; error: string }> {
	if (!wavespeedKey()) return { ok: false, error: "No key yet. Paste your WaveSpeed key." };
	try {
		return { ok: true, balance: await wavespeedBalance() };
	} catch (error) {
		return { ok: false, error: (error as Error).message };
	}
}

const spendFile = () => path.join(studioHome(), "wavespeed-spend.json");

export function wavespeedSpent(): { total: number; byTask: Record<string, number> } {
	try {
		const j = JSON.parse(fs.readFileSync(spendFile(), "utf8"));
		return { total: Number(j.total) || 0, byTask: j.byTask && typeof j.byTask === "object" ? j.byTask : {} };
	} catch {
		return { total: 0, byTask: {} };
	}
}

export function addWavespeedSpend(task: string, usd: number) {
	if (!(usd > 0)) return;
	const s = wavespeedSpent();
	s.total += usd;
	s.byTask[task] = (s.byTask[task] ?? 0) + usd;
	fs.mkdirSync(studioHome(), { recursive: true });
	fs.writeFileSync(spendFile(), JSON.stringify(s), { mode: 0o600 });
}

// ───────────────────────── text (translate, scripts): the OpenAI-compatible LLM API ─────────────────────────

/** One chat completion on WaveSpeed's LLM API (billed by tokens to the same key). */
export async function wavespeedChat(model: string, messages: Array<{ role: string; content: string }>, o: { signal?: AbortSignal; temperature?: number } = {}): Promise<string> {
	const res = await call(`${WAVESPEED_LLM}/chat/completions`, { method: "POST", headers: { ...wavespeedAuth(), "Content-Type": "application/json" }, body: JSON.stringify({ model, messages, temperature: o.temperature ?? 0.2 }) }, { service: SERVICE, signal: o.signal, timeout: 120, retry: "none" });
	const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } };
	const text = j.choices?.[0]?.message?.content;
	if (typeof text !== "string" || !text.trim()) throw said(`WaveSpeed's language model sent no text${j.error?.message ? `: ${j.error.message}` : ""}. Press Retry.`);
	return text;
}
