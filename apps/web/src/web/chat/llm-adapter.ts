// WaveSpeed LLM adapter for browser text/title/caption-style/translation endpoints:
//   POST /api/text/titles          → { hook, cta }
//   POST /api/text/caption-style   → { style }
//   POST /api/captions/translate   → { lines }
import { USER_PREFIX } from "@/presets/user-presets";
import { linesFromAnswer, TRANSLATE_SYSTEM } from "@/subtitles/translate-prompt";
import { CAPTION_STYLE_SYSTEM, captionStyleFromAnswer, parseModelJson } from "@/subtitles/user-style";
import { failure, json, jsonBody, matches, pageLang, type Route } from "../answer";
import type { WebAiAdapter } from "../lipsync/adapter";
import { readBrowserLlm } from "../lipsync/key";
import type { Provider } from "../lipsync/provider";
import { type Lang, WebLipError } from "../lipsync/sentences";

const ROUTES: Route[] = [
	["POST", /^\/api\/text\/titles$/],
	["POST", /^\/api\/text\/caption-style$/],
	["POST", /^\/api\/captions\/translate$/],
];

const TITLES_SYSTEM = `Write a short opening hook title and a short closing call-to-action title for this video transcript.
Return ONLY JSON: {"hook":"...","cta":"..."}.
Rules:
- Same language as the transcript.
- hook: 2–6 punchy words, no quotes, no emojis, no labels.
- cta: 2–6 concise words, natural and relevant to the topic. Never ask to like/subscribe.`;

function parseTitles(raw: string): { hook: string; cta: string } {
	const parsed = parseModelJson(raw) as { hook?: unknown; cta?: unknown } | null;
	const hook = typeof parsed?.hook === "string" ? parsed.hook.trim().slice(0, 120) : "";
	const cta = typeof parsed?.cta === "string" ? parsed.cta.trim().slice(0, 120) : "";
	if (!hook || !cta) throw new WebLipError("web.llm_text", "Could not parse hook/cta titles.");
	return { hook, cta };
}

export function createLlmAdapter(provider: Provider, lang: () => Lang = pageLang): WebAiAdapter {
	return {
		handles: (path, method) => matches(ROUTES, path, method),
		async answer(path, init) {
			const clean = path.split("?")[0];
			try {
				if (!provider.hasKey()) {
					return json({
						error: lang() === "ru"
							? "WaveSpeed isn't connected — подключите API-ключ WaveSpeed в Настройки → Сервисы."
							: "WaveSpeed isn't connected — connect your WaveSpeed API key in Settings → Services.",
					});
				}
				const model = readBrowserLlm();
				const body = await jsonBody<Record<string, unknown>>(init);
				const signal = init?.signal ?? undefined;

				if (clean === "/api/text/titles") {
					const speech = typeof body.speech === "string" ? body.speech.trim() : "";
					if (speech.split(/\s+/).filter(Boolean).length < 3) {
						return json({ error: "Add captions with at least three words to write titles." });
					}
					const raw = await provider.llm({
						model,
						system: TITLES_SYSTEM,
						prompt: `Transcript:\n${speech.slice(0, 6000)}`,
						temperature: 0.7,
						maxTokens: 400,
						signal,
					});
					return json(parseTitles(raw));
				}

				if (clean === "/api/text/caption-style") {
					const description = typeof body.description === "string" ? body.description.trim().slice(0, 500) : "";
					if (!description) return json({ error: "Describe the captions you want." });
					const id = `${USER_PREFIX}${crypto.randomUUID()}` as const;
					const raw = await provider.llm({
						model,
						system: CAPTION_STYLE_SYSTEM,
						prompt: description,
						temperature: 0.75,
						maxTokens: 600,
						signal,
					});
					return json({ style: captionStyleFromAnswer({ answer: parseModelJson(raw), id, description }) });
				}

				if (clean === "/api/captions/translate") {
					const to = typeof body.to === "string" ? body.to.trim().slice(0, 40) : "";
					const lines = Array.isArray(body.lines) ? body.lines.map((line) => String(line ?? "").slice(0, 500)).slice(0, 2000) : [];
					if (!to || lines.length === 0) return json({ error: "Nothing to translate." });
					const out: string[] = [];
					for (let start = 0; start < lines.length; start += 100) {
						const part = lines.slice(start, start + 100);
						const raw = await provider.llm({
							model,
							system: TRANSLATE_SYSTEM,
							prompt: JSON.stringify({ to, lines: part }),
							temperature: 0.25,
							maxTokens: 4000,
							signal,
						});
						out.push(...linesFromAnswer(parseModelJson(raw), part));
					}
					return json({ lines: out });
				}

				return json({ error: "Unknown LLM request" }, 404);
			} catch (error) {
				return failure(error, lang());
			}
		},
	};
}
