// Unified Browser AI seam mounting WaveSpeed BYOK across Account (/api/fal/*), Lipsync (/api/studio/*),
// AI Image & Video (/api/cloud/*), Voice-over & Voice Cloning (/api/studio/jobs/generate-voice, /api/voice-sample/*),
// and WaveSpeed LLM Scripts (/api/studio/ai/script).
import type { ReactNode } from "react";
import { createEngine } from "./engine";
import { CONNECT_HOSTS } from "./hosts";
import { forgetKey, keyHint, readKey, saveKey } from "./key";
import { browserMedia, type Media } from "./media";
import { indexedDbPark, type Park } from "./park";
import { createProvider, type Provider } from "./provider";
import { keyOf, type Lang, say, WebLipError } from "./sentences";
import { createGenerateAdapter, joinAdapters } from "../generate/adapter";
import { createGenerator } from "../generate/engine";
import { createAccount } from "../account/adapter";
import { createVoice } from "../voice/engine";
import { createVoiceAdapter } from "../voice/adapter";
import { voiceStore } from "../voice/store";
import { createLlmAdapter } from "../chat/llm-adapter";

export interface WebAiAdapter {
	handles: (path: string, method: string) => boolean;
	answer: (path: string, init: RequestInit | undefined, url: URL) => Promise<Response>;
	panel?: () => ReactNode;
}

const ROUTES: Array<[string, RegExp]> = [
	["POST", /^\/api\/studio\/upload$/],
	["POST", /^\/api\/studio\/preflight$/],
	["POST", /^\/api\/studio\/jobs\/(voiceover|lipsync)$/],
	["GET", /^\/api\/studio\/jobs\/[\w-]+$/],
	["DELETE", /^\/api\/studio\/jobs\/[\w-]+$/],
	["GET", /^\/api\/studio\/file\/[\w-]+$/],
	["DELETE", /^\/api\/studio\/file\/[\w-]+$/],
];

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

export interface WebLipsyncOptions {
	fetch?: typeof fetch;
	route?: (url: string) => string;
	getKey?: () => string | null;
	park?: Park;
	media?: Media;
	pollMs?: number;
	lang?: () => Lang;
	panel?: () => ReactNode;
}

let activeProvider: Provider | null = null;
/** Shared WaveSpeed provider instance for Settings → Services and the floating Browser AI Editor chat. */
export const browserWaveProvider = (): Provider => {
	activeProvider ??= createProvider();
	return activeProvider;
};

export function createWebLipsync(o: WebLipsyncOptions = {}) {
	const lang = o.lang ?? (() => (typeof document !== "undefined" && /^en/i.test(document.documentElement.lang) ? "en" : "ru"));
	const provider = createProvider({ fetch: o.fetch, route: o.route, getKey: o.getKey });
	activeProvider = provider;
	const account = createAccount({ provider, lang });
	const park = o.park ?? indexedDbPark();
	const voices = voiceStore(park);
	const hasKey = () => provider.hasKey();
	const media = o.media ?? browserMedia;
	const engine = createEngine({
		provider,
		park,
		media,
		hasKey,
		lang,
		pollMs: o.pollMs,
		myVoice: async (id) => {
			const sample = await voices.sample(id);
			return sample ? { blob: sample.blob, text: sample.voice.text, seconds: sample.voice.seconds, hash: sample.voice.hash } : null;
		},
	});
	const voice = createVoice({
		engine,
		provider,
		park,
		media,
		voices,
		hasKey,
		choices: account.choices,
	});
	const voiceAdapter = createVoiceAdapter(voice, voices, {
		hasKey,
		choices: account.choices,
		provider,
		lang,
	});
	const fail = (error: unknown, status = 400) => {
		const key = keyOf(error);
		return json({ error: say(key, lang()), errorKey: key }, status);
	};
	async function body<T>(init: RequestInit | undefined): Promise<T> {
		const b = init?.body;
		return (typeof b === "string" ? JSON.parse(b) : b instanceof Blob ? JSON.parse(await b.text()) : {}) as T;
	}
	const lipAdapter: WebAiAdapter = {
		handles: (path, method) => ROUTES.some(([m, re]) => m === method.toUpperCase() && re.test(path.split("?")[0])),
		async answer(path, init, url) {
			const method = (init?.method ?? "GET").toUpperCase();
			const tail = path.split("?")[0].split("/").slice(3);
			try {
				if (tail[0] === "upload") {
					const b = init?.body;
					if (!(b instanceof Blob)) throw new WebLipError("web.prepare", "no file");
					return json(await engine.upload(b, url.searchParams.get("name") ?? (b as File).name ?? "file"));
				}
				if (tail[0] === "preflight") return json(await engine.preflight(await body(init)));
				if (tail[0] === "jobs" && method === "POST") {
					return json(tail[1] === "voiceover" ? await engine.startVoiceover(await body(init)) : await engine.startLipsync(await body(init)));
				}
				if (tail[0] === "jobs" && method === "GET") {
					const s = await engine.job(tail[1]);
					return s ? json(s) : json({ error: `${say("web.unknown_job", lang())} (no longer known)` }, 404);
				}
				if (tail[0] === "jobs" && method === "DELETE") return json({ cancelled: await engine.cancel(tail[1]) });
				if (tail[0] === "file" && method === "GET") {
					const f = await engine.file(tail[1]);
					return f ? new Response(f.blob, { headers: { "Content-Type": f.type || "application/octet-stream" } }) : json({ error: say("web.no_file", lang()) }, 404);
				}
				if (tail[0] === "file" && method === "DELETE") return await engine.deleteFile(tail[1]), json({ ok: true });
				return json({ error: "not here" }, 404);
			} catch (error) {
				return fail(error);
			}
		},
		...(o.panel ? { panel: o.panel } : {}),
	};
	const llmAdapter = createLlmAdapter(provider, lang);
	const publicAdapter = joinAdapters(account.adapter, voiceAdapter, llmAdapter, lipAdapter);
	return {
		adapter: publicAdapter,
		account,
		engine,
		voice,
		voices,
		provider,
		park,
		hosts: CONNECT_HOSTS,
		key: { read: readKey, save: saveKey, forget: forgetKey, hint: () => keyHint(readKey()) },
	};
}

export function bridgeUploadXhr(adapter: WebAiAdapter, w: Window & typeof globalThis = window): void {
	const X = w.XMLHttpRequest as typeof XMLHttpRequest & { __gzWebLip?: boolean };
	if (!X || X.__gzWebLip) return;
	X.__gzWebLip = true;
	const open = X.prototype.open;
	const send = X.prototype.send;
	X.prototype.open = function (this: XMLHttpRequest & { __gzUrl?: URL }, method: string, url: string | URL, ...rest: unknown[]) {
		const u = new URL(String(url), w.location.href);
		const at = u.pathname.indexOf("/api/studio/upload");
		this.__gzUrl = method.toUpperCase() === "POST" && u.origin === w.location.origin && at >= 0 ? u : undefined;
		return (open as (...a: unknown[]) => void).call(this, method, url, ...(rest.length ? rest : [true]));
	} as typeof X.prototype.open;
	X.prototype.send = function (this: XMLHttpRequest & { __gzUrl?: URL }, payload?: Document | XMLHttpRequestBodyInit | null) {
		const u = this.__gzUrl;
		if (!u || !(payload instanceof Blob)) return send.call(this, payload as XMLHttpRequestBodyInit | null | undefined);
		const xhr = this;
		const done = (status: number, text: string) => {
			Object.defineProperty(xhr, "readyState", { value: 4, configurable: true });
			Object.defineProperty(xhr, "status", { value: status, configurable: true });
			Object.defineProperty(xhr, "responseText", { value: text, configurable: true });
			(xhr.upload.onprogress as ((e: ProgressEvent) => void) | null)?.(
				new ProgressEvent("progress", { lengthComputable: true, loaded: payload.size, total: payload.size }),
			);
			xhr.onload?.call(xhr, new ProgressEvent("load"));
			xhr.dispatchEvent(new Event("loadend"));
		};
		adapter
			.answer(u.pathname.slice(u.pathname.indexOf("/api/")), { method: "POST", body: payload }, u)
			.then(async (r) => done(r.status, await r.text()))
			.catch(() => xhr.onerror?.call(xhr, new ProgressEvent("error")));
	};
}

export function mountWebLipsync(register: (a: WebAiAdapter) => void, o: WebLipsyncOptions = {}) {
	const made = createWebLipsync(o);
	const media = o.media ?? browserMedia;
	const generator = createGenerator({
		provider: made.provider,
		park: made.park,
		hasKey: () => made.provider.hasKey(),
		connection: made.provider.statusConnection,
		seconds: async (blob) => (await media.probe(blob)).duration,
		pollMs: o.pollMs,
	});
	const adapter = joinAdapters(
		made.adapter,
		createGenerateAdapter(generator, {
			fileOfUpload: async (id) => (await made.engine.file(id))?.blob,
			cut: async (blob, kind, from, length) =>
				kind === "video" ? (await media.prepareSpan(blob, from, length)).file : (await media.voiceSample(blob, from, length)).file,
		}),
	);
	register(adapter);
	if (typeof window !== "undefined") bridgeUploadXhr(adapter);
	return { ...made, adapter, generator };
}
