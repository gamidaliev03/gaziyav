// Browser answers for Voice-over, My Voices, Settings, Voice Quotes, and WaveSpeed LLM Scripts (/api/studio/* & /api/voice-sample/*).
import { elevenPreview } from "@/wavespeed/eleven-previews";
import { chosenModel, type FalTask } from "@/fal/models";
import { speechUsd } from "@/wavespeed/voice-platforms";
import type { PublicSettings } from "@/studio/server/settings";
import { type ScriptAction, writeScript } from "@/studio/shared/script";
import { failure, json, jsonBody, matches, pageLang, type Route } from "../answer";
import type { WebAiAdapter } from "../lipsync/adapter";
import { readBrowserLlm } from "../lipsync/key";
import type { Provider } from "../lipsync/provider";
import { type Lang, WebLipError } from "../lipsync/sentences";
import type { WebVoice } from "./engine";
import { publicVoice, type VoiceStore } from "./store";

const MADE_CACHE = "gaziyav-voice-samples";
const KEYS = { backend: "wavespeed" as const, modal: false, fal: false, wavespeed: true, kie: false, argo: false } as const;

const ROUTES: Route[] = [
	["GET", /^\/api\/studio\/settings$/],
	["POST", /^\/api\/studio\/settings$/],
	["POST", /^\/api\/studio\/voices\/(rename|delete)$/],
	["POST", /^\/api\/studio\/jobs\/(generate-voice|voice-clone)$/],
	["POST", /^\/api\/studio\/quote\/generate-voice$/],
	["POST", /^\/api\/studio\/ai\/script$/],
	["POST", /^\/api\/studio\/prewarm\/voice$/],
	["GET", /^\/api\/voice-sample\/[^/]+$/],
	["POST", /^\/api\/voice-sample\/[^/]+$/],
];

export function browserSettings(hasKey: boolean, choices: Partial<Record<FalTask, string>>): PublicSettings {
	return {
		speechSpeed: 1,
		deepseekModel: readBrowserLlm(),
		agentProvider: hasKey ? "wavespeed" : "",
		agentModels: {},
		agentBaseUrl: "",
		sampleLength: 30,
		denoise: true,
		libraryFolder: "",
		youtubeBrowser: "",
		backgroundLargeModels: false,
		falModels: choices as Record<string, string>,
		aiApi: "wavespeed",
		kieModels: {},
		lipsyncPipeline: {},
		agent: hasKey,
		brain: null,
	};
}

export function createVoiceAdapter(
	voice: WebVoice,
	voices: VoiceStore,
	d: {
		hasKey: () => boolean;
		choices: () => Partial<Record<FalTask, string>>;
		provider?: Provider;
		lang?: () => Lang;
	},
): WebAiAdapter {
	const lang = d.lang ?? pageLang;
	const state = async () => ({
		settings: browserSettings(d.hasKey(), d.choices()),
		voices: (await voices.list()).map(publicVoice),
		tools: { ffmpeg: false, ytdlp: false, browsers: [] as string[] },
	});
	return {
		handles: (path, method) => matches(ROUTES, path, method),
		async answer(path, init) {
			const parts = path.split("?")[0].split("/").slice(2);
			const route = parts.slice(1).join("/");
			const method = (init?.method ?? "GET").toUpperCase();
			try {
				if (parts[0] === "voice-sample") {
					const id = decodeURIComponent(parts[1] ?? "");
					if (id === "kept") {
						const cache = await caches.open(MADE_CACHE);
						return json({
							ids: (await cache.keys()).map((r) => decodeURIComponent(new URL(r.url).pathname.split("/").pop() ?? "").replace(/^made:/, "")),
						});
					}
					if (/^made:[\w:./|-]{2,200}$/.test(id)) {
						const cache = await caches.open(MADE_CACHE);
						const key = `/api/voice-sample/${encodeURIComponent(id)}`;
						if (method === "POST") {
							const blob = init?.body instanceof Blob ? init.body : new Blob([init?.body as BlobPart]);
							await cache.put(key, new Response(blob, { headers: { "Content-Type": blob.type || "audio/mp4" } }));
							return json({ ok: true });
						}
						const hit = await cache.match(key);
						return hit ?? json({ error: "No sample for this voice" }, 404);
					}
					if (/^el:[A-Za-z]{2,20}$/.test(id)) {
						const el = await elevenPreview(id.slice(3));
						return el ? new Response(el, { headers: { "Content-Type": "audio/mpeg" } }) : json({ error: "No sample for this voice" }, 404);
					}
					const mine = /^local:[\w-]{1,64}$/.test(id) ? await voices.sample(id) : null;
					return mine ? new Response(mine.blob, { headers: { "Content-Type": mine.blob.type || "audio/wav" } }) : json({ error: "No sample for this voice" }, 404);
				}
				if (route === "settings") return json(await state());
				if (route === "prewarm/voice") return json({ started: false });
				const body = await jsonBody<Record<string, unknown>>(init);
				if (route === "quote/generate-voice") {
					const text = String(body.text ?? "").trim();
					const model = chosenModel("tts", d.choices(), KEYS);
					const usd = text ? speechUsd(model, text.length) : 0;
					return json({ usd, estimated: true, cached: false, forecast: null });
				}
				if (route === "ai/script") {
					if (!d.hasKey() || !d.provider) throw new WebLipError("web.no_key");
					const provider = d.provider;
					const text = await writeScript(
						{
							chat: ({ system, user, temperature, maxTokens, signal }) =>
								provider.llm({
									model: readBrowserLlm(),
									system,
									prompt: user,
									temperature,
									maxTokens,
									signal,
								}),
						},
						{
							action: body.action as ScriptAction,
							current: String(body.current ?? ""),
							seconds: Number(body.seconds) || 10,
							context: String(body.context ?? ""),
							signal: init?.signal ?? undefined,
						},
						(msg) => new WebLipError("web.llm_text", msg),
					);
					return json({ text });
				}
				if (route === "voices/rename") return await voices.rename(String(body.id), String(body.name ?? "").trim() || "Voice"), json(await state());
				if (route === "voices/delete") return await voices.remove(String(body.id)), json(await state());
				if (route === "jobs/generate-voice") return json(await voice.startGenerateVoice(body));
				if (route === "jobs/voice-clone") return json(await voice.startVoiceClone(body));
				return json({ error: "Unknown request" }, 404);
			} catch (error) {
				return failure(error, lang());
			}
		},
	};
}
