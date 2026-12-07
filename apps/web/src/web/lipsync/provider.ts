// The browser's only generative-media transport: relative, same-origin Gaziyav Modal proxy routes. Modal tokens,
// STUDIO_KEY and provider credentials never enter this module, and no provider host is ever contacted by the page.
import { keyForHttp, SENTENCES, WebLipError, type SentenceKey } from "./sentences";

export const API = "/api/modal";
/** Compatibility name for callers that used to build queue urls. It is a local path, not a provider origin. */
export const QUEUE = `${API}/jobs`;

export type Output = "image" | "video" | "audio";

export interface QueuedRequest {
	endpoint: string;
	requestId: string;
	statusUrl: string;
	responseUrl: string;
	cancelUrl: string;
}

export type QueueState =
	| { state: "queued"; position?: number }
	| { state: "working"; progress?: number; stage?: string }
	| { state: "done" }
	| { state: "failed"; error: string; refused: boolean }
	| { state: "stopped"; status: string };

export interface ProviderOptions {
	fetch?: typeof fetch;
	/** Tests only: map an already validated local proxy path to the stand-in server. */
	route?: (url: string) => string;
}

export interface SubmitOptions {
	resumeKey?: string;
	output?: Output;
}

const localRoute = (url: string): boolean => url === API || url.startsWith(`${API}/`);
const assertLocal = (url: string) => {
	if (!localRoute(url)) throw new WebLipError("web.model_app_only", "Only the same-origin Modal proxy is allowed in the browser.");
};

export const outputFor = (endpoint: string): Output => (/tts|speech|voice/.test(endpoint) ? "audio" : /video|lipsync|sync/.test(endpoint) ? "video" : "image");

/** The proxy response becomes a fully local request handle; no backend status or file urls cross this seam. */
export function queued(endpoint: string, j: { request_id?: string }): QueuedRequest {
	if (!j.request_id || !/^[\w-]+$/.test(j.request_id)) throw new WebLipError("web.failed", "no request id");
	const base = `${QUEUE}/${j.request_id}`;
	return { endpoint, requestId: j.request_id, statusUrl: `${base}/status`, responseUrl: base, cancelUrl: `${base}/cancel` };
}

const REFUSED = /content_policy_violation|model_moderated|content polic|safety (filter|checker|check)|flagged|nsfw|moderat/i;

/** The proxy's status JSON → the state both browser job engines already follow. */
export function readStatus(s: { status?: string; queue_position?: number; progress?: number; stage?: string; error?: string; error_type?: string }): QueueState {
	const state = String(s.status ?? "").toUpperCase();
	if (state === "IN_QUEUE") return { state: "queued", ...(Number(s.queue_position) > 0 ? { position: Number(s.queue_position) } : {}) };
	if (state === "IN_PROGRESS") return { state: "working", ...(typeof s.progress === "number" ? { progress: s.progress } : {}), ...(s.stage ? { stage: s.stage } : {}) };
	if (state === "COMPLETED") return s.error ? { state: "failed", error: String(s.error), refused: REFUSED.test(`${s.error} ${s.error_type ?? ""}`) } : { state: "done" };
	return { state: "stopped", status: state.toLowerCase() || "unknown" };
}

export function createProvider(o: ProviderOptions = {}) {
	const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
	const route = o.route ?? ((u: string) => u);

	async function call(url: string, init: RequestInit & { headers?: Record<string, string> } = {}, signal?: AbortSignal): Promise<Response> {
		assertLocal(url);
		let res: Response;
		try {
			const method = (init.method ?? "GET").toUpperCase();
			res = await doFetch(route(url), {
				...init,
				headers: { ...(method !== "GET" ? { "X-Studio": "1" } : {}), ...(init.headers ?? {}) },
				signal,
				credentials: "same-origin",
				referrerPolicy: "same-origin",
			});
		} catch (error) {
			if ((error as Error)?.name === "AbortError") throw error;
			throw new WebLipError("web.network", String((error as Error)?.message ?? error));
		}
		if (!res.ok) {
			const text = await res.text().catch(() => "");
			let body: { error?: unknown; detail?: unknown; errorKey?: unknown } = {};
			try { body = JSON.parse(text) as typeof body; } catch {}
			const named = typeof body.errorKey === "string" && body.errorKey in SENTENCES ? body.errorKey as SentenceKey : undefined;
			throw new WebLipError(named ?? keyForHttp(res.status, text), String(body.error ?? body.detail ?? `HTTP ${res.status}`).slice(0, 500));
		}
		return res;
	}

	return {
		/** Raw bytes go only to the local proxy; the response is a Modal handle, never a signed CDN url. */
		async upload(blob: Blob, fileName: string, signal?: AbortSignal): Promise<string> {
			const type = blob.type || "application/octet-stream";
			const url = `${API}/upload?name=${encodeURIComponent(fileName)}`;
			const res = await call(url, { method: "POST", headers: { "Content-Type": type }, body: blob }, signal);
			const body = (await res.json().catch(() => ({}))) as { url?: unknown };
			if (typeof body.url !== "string" || !body.url.startsWith("modal-file:")) throw new WebLipError("web.failed", "no Modal upload handle");
			return body.url;
		},

		async submit(endpoint: string, input: Record<string, unknown>, signal?: AbortSignal, options: SubmitOptions = {}): Promise<QueuedRequest> {
			const res = await call(QUEUE, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ endpoint, input, output: options.output ?? outputFor(endpoint), ...(options.resumeKey ? { resumeKey: options.resumeKey } : {}) }),
			}, signal);
			return queued(endpoint, (await res.json().catch(() => ({}))) as { request_id?: string });
		},

		async status(req: QueuedRequest, signal?: AbortSignal): Promise<QueueState> {
			const res = await call(req.statusUrl, { method: "GET" }, signal);
			return readStatus((await res.json().catch(() => ({}))) as Record<string, never>);
		},

		async answer<T = Record<string, unknown>>(req: QueuedRequest, signal?: AbortSignal): Promise<T> {
			return (await (await call(req.responseUrl, { method: "GET" }, signal)).json()) as T;
		},

		async cancel(req: QueuedRequest): Promise<void> {
			await call(req.cancelUrl, { method: "POST" }).then((r) => r.body?.cancel()).catch(() => {});
		},

		/** Escape hatch retained for account checks: still restricted to this proxy, never an arbitrary provider url. */
		request: (url: string, init: RequestInit & { headers?: Record<string, string> }, signal?: AbortSignal) => call(url, init, signal),

		async statusConnection(): Promise<{ connected: boolean; name: string; error?: string }> {
			const res = await call(`${API}/status`, { method: "GET" });
			return (await res.json()) as { connected: boolean; name: string; error?: string };
		},

		async checkConnection(): Promise<{ ok: boolean; error?: string }> {
			const res = await call(`${API}/check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
			return (await res.json()) as { ok: boolean; error?: string };
		},

		/** A result handle is downloaded through the proxy; old external result urls are deliberately not followed. */
		async download(url: unknown, signal?: AbortSignal, output: Output = "image"): Promise<Blob> {
			if (typeof url !== "string" || !/^modal-result:[\w-]+\/\d+$/.test(url)) throw new WebLipError("web.no_file", "not a Modal result handle", true);
			try {
				return await (await call(`${API}/download`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ url, output }),
				}, signal)).blob();
			} catch (error) {
				if ((error as Error)?.name === "AbortError") throw error;
				throw new WebLipError("web.no_file", String((error as WebLipError).details ?? ""), true);
			}
		},
	};
}

export type Provider = ReturnType<typeof createProvider>;
