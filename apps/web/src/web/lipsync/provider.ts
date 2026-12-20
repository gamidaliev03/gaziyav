// Direct browser-to-WaveSpeed HTTPS transport (https://api.wavespeed.ai/api/v3).
// The user's BYOK WaveSpeed API key stays in browser localStorage and is sent ONLY to api.wavespeed.ai —
// never to third-party domains, output CDN URLs, or redirects.
import { API_ORIGIN, isProviderUrl, mayCarryKey } from "./hosts";
import { keyHint, readKey } from "./key";
import { keyForHttp, WebLipError } from "./sentences";

export const API = `${API_ORIGIN}/api/v3`;
export const QUEUE = `${API}/predictions`;

export type Output = "image" | "video" | "audio" | "text";

export interface QueuedRequest {
	endpoint: string;
	requestId: string;
	statusUrl: string;
	responseUrl: string;
	cancelUrl: string;
	/** Cached completed outputs from the final poll so answer() does not need an extra round-trip. */
	outputs?: unknown[];
}

export type QueueState =
	| { state: "queued"; position?: number }
	| { state: "working"; progress?: number; stage?: string }
	| { state: "done" }
	| { state: "failed"; error: string; refused: boolean }
	| { state: "stopped"; status: string };

export interface ProviderOptions {
	fetch?: typeof fetch;
	/** Tests only: rewrite https:// URLs to a local stand-in server. */
	route?: (url: string) => string;
	/** Custom key reader (tests). Defaults to localStorage readKey(). */
	getKey?: () => string | null;
}

export interface SubmitOptions {
	resumeKey?: string;
	output?: Output;
}

export const outputFor = (endpoint: string): Output =>
	/any-llm|llm|chat/.test(endpoint) ? "text" : /tts|speech|voice/.test(endpoint) ? "audio" : /video|lipsync|sync/.test(endpoint) ? "video" : "image";

const REFUSED = /content_policy_violation|model_moderated|content polic|safety (filter|checker|check)|flagged|nsfw|moderat/i;

export function queued(endpoint: string, j: { id?: string; request_id?: string }): QueuedRequest {
	const id = j.id ?? j.request_id;
	if (!id || !/^[a-zA-Z0-9_-]{1,180}$/.test(id)) throw new WebLipError("web.failed", "WaveSpeed did not return a valid prediction id.");
	const resultUrl = `${QUEUE}/${encodeURIComponent(id)}/result`;
	return {
		endpoint,
		requestId: id,
		statusUrl: resultUrl,
		responseUrl: resultUrl,
		cancelUrl: `${QUEUE}/${encodeURIComponent(id)}/cancel`,
	};
}

/** Map WaveSpeed prediction status JSON to our unified QueueState. */
export function readStatus(s: { status?: string; queue_position?: number; progress?: number; stage?: string; error?: string; message?: string }): QueueState {
	const state = String(s.status ?? "").toLowerCase();
	if (state === "created" || state === "queued" || state === "pending" || state === "in_queue") {
		return { state: "queued", ...(Number(s.queue_position) > 0 ? { position: Number(s.queue_position) } : {}) };
	}
	if (state === "processing" || state === "running" || state === "in_progress") {
		return { state: "working", ...(typeof s.progress === "number" ? { progress: s.progress } : {}), ...(s.stage ? { stage: s.stage } : {}) };
	}
	if (state === "completed" || state === "succeeded") {
		const err = s.error;
		return err ? { state: "failed", error: String(err), refused: REFUSED.test(String(err)) } : { state: "done" };
	}
	if (state === "failed") {
		const err = String(s.error || s.message || "WaveSpeed job failed");
		return { state: "failed", error: err, refused: REFUSED.test(err) };
	}
	if (state === "cancelled" || state === "canceled" || state === "timeout" || state === "deleted") {
		return { state: "stopped", status: state };
	}
	return { state: "working" };
}

/** Normalize WaveSpeed outputs[] into the structured response shape expected by image/video/voice/lipsync engines. */
function normalizeOutputs(outputs: unknown[], output: Output): Record<string, unknown> {
	const urls = outputs.filter((u): u is string => typeof u === "string" && /^https?:\/\//i.test(u));
	const first = urls[0];
	if (output === "audio") return { urls, audio: first ? { url: first } : undefined };
	if (output === "video") return { urls, video: first ? { url: first } : undefined };
	if (output === "text") {
		const raw = outputs[0];
		const text = typeof raw === "string" ? raw : typeof (raw as { text?: unknown })?.text === "string" ? String((raw as { text: string }).text) : "";
		return { text, outputs };
	}
	return {
		urls,
		image: first ? { url: first } : undefined,
		images: urls.map((url) => ({ url })),
	};
}

export function createProvider(o: ProviderOptions = {}) {
	const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
	const route = o.route ?? ((u: string) => u);
	const getKey = o.getKey ?? (() => readKey());

	let cachedBalance: { key: string; value: number | null; at: number } | null = null;
	let cachedStatus: { key: string; ok: boolean; balance: number | null; error?: string; at: number } | null = null;

	async function callApi<T = Record<string, unknown>>(
		url: string,
		init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {},
		signal?: AbortSignal,
		overrideKey?: string,
	): Promise<T> {
		if (!mayCarryKey(url)) throw new WebLipError("web.model_app_only", "Credentials are sent strictly to api.wavespeed.ai.");
		const key = (overrideKey ?? getKey() ?? "").trim();
		if (!key) throw new WebLipError("web.no_key");
		const headers: Record<string, string> = { Authorization: `Bearer ${key}`, ...(init.headers ?? {}) };
		let res: Response;
		try {
			res = await doFetch(route(url), {
				...init,
				headers,
				signal,
				credentials: "omit",
				cache: "no-store",
				redirect: "error",
				referrerPolicy: "no-referrer",
			});
		} catch (error) {
			if ((error as Error)?.name === "AbortError") throw error;
			throw new WebLipError("web.network", String((error as Error)?.message ?? error));
		}
		const text = await res.text().catch(() => "");
		let parsed: { code?: number; message?: string; error?: string; data?: T } & Record<string, unknown> = {};
		try {
			parsed = JSON.parse(text) as typeof parsed;
		} catch {}
		if (!res.ok) {
			const msg = String(parsed.message ?? parsed.error ?? text ?? `HTTP ${res.status}`).slice(0, 500);
			throw new WebLipError(keyForHttp(res.status, msg), msg);
		}
		if (typeof parsed.code === "number" && parsed.code !== 200 && parsed.code !== 0) {
			const msg = String(parsed.message ?? parsed.error ?? `WaveSpeed code ${parsed.code}`).slice(0, 500);
			throw new WebLipError(keyForHttp(parsed.code, msg), msg);
		}
		return (parsed.data !== undefined ? parsed.data : parsed) as T;
	}

	async function fetchBalance(signal?: AbortSignal, overrideKey?: string): Promise<number | null> {
		const key = (overrideKey ?? getKey() ?? "").trim();
		if (!key) return null;
		const data = await callApi<{ balance?: unknown }>(`${API}/balance`, { method: "GET" }, signal, key);
		const bal = typeof data?.balance === "number" && Number.isFinite(data.balance) ? data.balance : null;
		if (!overrideKey) cachedBalance = { key, value: bal, at: Date.now() };
		return bal;
	}

	return {
		hasKey: () => Boolean(getKey()),
		keyHint: () => keyHint(getKey()),

		/** Upload a local Blob/File directly to WaveSpeed binary upload and return its HTTPS download_url. */
		async upload(blob: Blob, fileName: string, signal?: AbortSignal): Promise<string> {
			const form = new FormData();
			const ext = fileName.match(/\.[a-z0-9]{1,6}$/i)?.[0] ?? "";
			const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, "_") || `upload${ext || ".bin"}`;
			form.set("file", blob, safe);
			const data = await callApi<{ download_url?: string }>(`${API}/media/upload/binary`, { method: "POST", body: form }, signal);
			if (typeof data?.download_url !== "string" || !/^https:\/\//i.test(data.download_url)) {
				throw new WebLipError("web.failed", "WaveSpeed upload did not return a download URL.");
			}
			return data.download_url;
		},

		async submit(endpoint: string, input: Record<string, unknown>, signal?: AbortSignal, _options: SubmitOptions = {}): Promise<QueuedRequest> {
			const cleanPath = endpoint.replace(/^\/+/, "");
			if (!cleanPath || cleanPath.includes("..") || /^https?:/i.test(cleanPath)) {
				throw new WebLipError("web.bad_model", `Invalid WaveSpeed endpoint: ${endpoint}`);
			}
			const data = await callApi<{ id?: string; request_id?: string; outputs?: unknown[]; status?: string }>(
				`${API}/${cleanPath}`,
				{ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
				signal,
			);
			const req = queued(cleanPath, data);
			if (data.status === "completed" && Array.isArray(data.outputs)) {
				req.outputs = data.outputs;
			}
			return req;
		},

		async status(req: QueuedRequest, signal?: AbortSignal): Promise<QueueState> {
			if (req.outputs?.length) return { state: "done" };
			const data = await callApi<{ status?: string; progress?: number; error?: string; message?: string; outputs?: unknown[] }>(
				req.statusUrl,
				{ method: "GET" },
				signal,
			);
			const state = readStatus(data);
			if (state.state === "done" && Array.isArray(data.outputs)) {
				req.outputs = data.outputs;
			}
			return state;
		},

		async answer<T = Record<string, unknown>>(req: QueuedRequest, signal?: AbortSignal): Promise<T> {
			let outputs = req.outputs;
			if (!outputs) {
				const data = await callApi<{ outputs?: unknown[] }>(req.responseUrl, { method: "GET" }, signal);
				outputs = Array.isArray(data.outputs) ? data.outputs : [];
				req.outputs = outputs;
			}
			return normalizeOutputs(outputs, outputFor(req.endpoint)) as T;
		},

		async cancel(req: QueuedRequest): Promise<void> {
			await callApi(req.cancelUrl, { method: "POST" }).catch(() => {});
		},

		request: (url: string, init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}, signal?: AbortSignal) => callApi(url, init, signal),

		async balance(signal?: AbortSignal, force = false): Promise<number | null> {
			const key = getKey();
			if (!key) return null;
			if (!force && cachedBalance && cachedBalance.key === key && Date.now() - cachedBalance.at < 30_000) {
				return cachedBalance.value;
			}
			return fetchBalance(signal);
		},

		async statusConnection(): Promise<{ connected: boolean; backend: "wavespeed"; name: string; balance: number | null; hint: string | null; error?: string }> {
			const key = getKey();
			if (!key) {
				return { connected: false, backend: "wavespeed", name: "WaveSpeed", balance: null, hint: null, error: "Connect your WaveSpeed API key in Settings → Services." };
			}
			const ttl = cachedStatus?.ok ? 60_000 : 10_000;
			if (cachedStatus && cachedStatus.key === key && Date.now() - cachedStatus.at < ttl) {
				return {
					connected: cachedStatus.ok,
					backend: "wavespeed",
					name: "WaveSpeed",
					balance: cachedStatus.balance,
					hint: keyHint(key),
					...(cachedStatus.error ? { error: cachedStatus.error } : {}),
				};
			}
			try {
				const bal = await fetchBalance();
				cachedStatus = { key, ok: true, balance: bal, at: Date.now() };
				return { connected: true, backend: "wavespeed", name: "WaveSpeed", balance: bal, hint: keyHint(key) };
			} catch (error) {
				const msg = error instanceof WebLipError ? error.details || error.key : (error as Error)?.message || "WaveSpeed rejected this key.";
				cachedStatus = { key, ok: false, balance: null, error: msg, at: Date.now() };
				return { connected: false, backend: "wavespeed", name: "WaveSpeed", balance: null, hint: keyHint(key), error: msg };
			}
		},

		async checkConnection(candidateKey?: string): Promise<{ ok: boolean; balance?: number | null; error?: string }> {
			const key = (candidateKey ?? getKey() ?? "").trim();
			if (!key) return { ok: false, error: "Paste your WaveSpeed API key first." };
			try {
				const bal = await fetchBalance(undefined, key);
				cachedStatus = { key, ok: true, balance: bal, at: Date.now() };
				return { ok: true, balance: bal };
			} catch (error) {
				const msg = error instanceof WebLipError ? error.details || error.key : (error as Error)?.message || "Could not verify WaveSpeed key.";
				cachedStatus = { key, ok: false, balance: null, error: msg, at: Date.now() };
				return { ok: false, error: msg };
			}
		},

		/** Download a WaveSpeed result URL directly over HTTPS without sending any Authorization header. */
		async download(url: unknown, signal?: AbortSignal, _output: Output = "image"): Promise<Blob> {
			if (typeof url !== "string" || !/^https:\/\//i.test(url)) {
				throw new WebLipError("web.no_file", "Invalid WaveSpeed output URL.", true);
			}
			if (!isProviderUrl(url)) {
				throw new WebLipError("web.no_file", `Unexpected WaveSpeed output host: ${url}`, true);
			}
			try {
				const res = await doFetch(route(url), {
					method: "GET",
					signal,
					credentials: "omit",
					cache: "no-store",
					referrerPolicy: "no-referrer",
				});
				if (!res.ok) throw new WebLipError("web.no_file", `HTTP ${res.status}`, true);
				return await res.blob();
			} catch (error) {
				if ((error as Error)?.name === "AbortError") throw error;
				if (error instanceof WebLipError) throw error;
				throw new WebLipError("web.no_file", String((error as Error)?.message ?? error), true);
			}
		},

		/** Run a WaveSpeed LLM completion via wavespeed-ai/any-llm (used by AI Editor chat, ScriptButton & prompt tools). */
		async llm(opts: {
			model: string;
			system?: string;
			prompt: string;
			temperature?: number;
			maxTokens?: number;
			timeoutMs?: number;
			signal?: AbortSignal;
		}): Promise<string> {
			const deadline = Date.now() + Math.max(5_000, opts.timeoutMs ?? 90_000);
			const req = await this.submit(
				"wavespeed-ai/any-llm",
				{
					model: opts.model,
					prompt: opts.prompt,
					...(opts.system ? { system_prompt: opts.system } : {}),
					temperature: opts.temperature ?? 0.35,
					max_tokens: opts.maxTokens ?? 3500,
				},
				opts.signal,
				{ output: "text" },
			);
			for (let attempt = 0; attempt < 50; attempt++) {
				if (opts.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
				const st = await this.status(req, opts.signal);
				if (st.state === "done") {
					const ans = await this.answer<{ text?: string }>(req, opts.signal);
					return String(ans.text ?? "").trim();
				}
				if (st.state === "failed") {
					throw new WebLipError(st.refused ? "web.refused" : "web.failed", st.error);
				}
				if (st.state === "stopped") {
					throw new WebLipError("web.cancelled", st.status);
				}
				const remaining = deadline - Date.now();
				if (remaining <= 0) {
					void this.cancel(req);
					throw new WebLipError("web.network", "WaveSpeed LLM timed out after 90 s. Please try again.");
				}
				const delay = Math.min(remaining, attempt < 6 ? 800 : attempt < 18 ? 1500 : 2500);
				await new Promise<void>((resolve, reject) => {
					const stop = () => {
						clearTimeout(timer);
						reject(new DOMException("Cancelled", "AbortError"));
					};
					const timer = setTimeout(() => {
						opts.signal?.removeEventListener("abort", stop);
						resolve();
					}, delay);
					opts.signal?.addEventListener("abort", stop, { once: true });
				});
			}
			void this.cancel(req);
			throw new WebLipError("web.network", "WaveSpeed LLM timed out after 90 s. Please try again.");
		},
	};
}

export type Provider = ReturnType<typeof createProvider>;
