// AI → Text to speech: a voice-over from text on the picked voice model (WaveSpeed: Qwen3 TTS, MiniMax or ElevenLabs) — one
// job with progress and Cancel; the result is a plain file the editor imports into Media. A ready voice of the model
// speaks as it is; one of «My voices» speaks where it was added for the model's platform; a trending look is a ready voice
// plus its sound. A voice of another platform, an unknown id or a language the model lacks is refused before the job.
import path from "node:path";
import { provider } from "@/ai/provider";
import { myVoiceFor, pickVoice, quoteVoiceOver, speak, speechLanguage, speechModel } from "@/fal/voice";
import { StudioError } from "./errors";
import { newFile, workDir } from "./files";
import { type Job, startJob } from "./jobs";
import { probe } from "./media";
import { myVoice } from "./my-voices";
import { speechText } from "./speech-text";
import { applyTrendVoice } from "./voice-fx";
import { trendVoice } from "@/trending/voices";
import { langByCode } from "@/fal/model-voices";
import { WS_SPEECH_MAX_CHARS } from "@/wavespeed/catalog";
import { freeSpeechTakesOver } from "./free-speech";
import { voiceInstruction } from "./voiceover";
import { detectSpeechLanguage, SPEECH_LANGUAGE_NAMES } from "@/fal/speech-language";

const clean = (text: unknown, max: number) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The voice's own instruction (its VoiceDesign description and the text's language) AND the style the user typed, as one
 * sentence. The typed words used to be dropped whenever a language was known — which is always for real text — so the
 * Style field did nothing.
 */
export function speechStyle(o: { voiceInstruction?: string; typed?: string }): string | undefined {
	const lines = [o.voiceInstruction, o.typed ? clean(o.typed, 40) : undefined].filter((line): line is string => !!line && !!line.trim());
	return lines.length ? lines.map((line) => line.replace(/[.;]\s*$/, "")).join(". ") : undefined;
}

/**
 * A voice-over from text: a ready voice of the speech model, a trending voice (a ready voice + its sound) or one of «My
 * voices» (`local:<id>`, added for the model's platform). `model`: a speech model for this call only (Claude's connector);
 * without it the picked one speaks.
 */
interface VoiceGeneration {
	text?: string;
	speaker?: string;
	style?: string;
	lang?: string;
	trend?: string;
	model?: string;
	ui?: string;
	takeId?: string;
	newTake?: boolean;
	maxUsd?: number;
	expectedAccount?: string;
}

function prepareVoice(body: VoiceGeneration) {
	const text = String(body.text ?? "").trim();
	if (!text) throw new StudioError("Type what the voice should say.");
	if (Array.from(text).length > WS_SPEECH_MAX_CHARS) throw new StudioError("The text is too long for one voice. Split it into shorter parts.");
	const model = speechModel(body.model);
	const api = provider(model.api);
	if (!api.hasKey()) throw new StudioError(`Connect ${api.label} first: Settings → Services.`);
	// a look by its own field, or as the picker names it (`trend:<id>`)
	const lookId = body.trend ? String(body.trend) : String(body.speaker ?? "").startsWith("trend:") ? String(body.speaker).slice(6) : "";
	const trend = lookId ? trendVoice(lookId) : null;
	const asked = lookId ? `trend:${lookId}` : body.speaker === undefined || body.speaker === null ? undefined : String(body.speaker);
	const voice = pickVoice(asked, model, { mine: lookId ? null : myVoice(asked), look: trend ? { speaker: trend.speaker, name: trend.name } : null });
	const mine = voice.mine;
	// The chosen language wins; Auto follows the text, including all languages supported by Qwen.
	const picked = speechLanguage(model, clean(body.lang, 20));
	const lang = picked ?? detectSpeechLanguage(text) ?? "";
	const style = speechStyle({ voiceInstruction: voiceInstruction({ voiceId: voice.id, trendStyle: trend?.style, language: lang }), typed: clean(body.style, 40) });
	// The text as a person says it: no emoji or link mumble, «3,5 млн» and «50%» as words.
	const say = speechText(text, SPEECH_LANGUAGE_NAMES[lang] ?? "english");
	return { model, api, trend, voice, mine, lang, style, say };
}

export function quoteGenerateVoice(body: VoiceGeneration, signal?: AbortSignal) {
	const { model, voice, mine, lang, style, say } = prepareVoice(body);
	return quoteVoiceOver({ model: model.id, text: say, voiceId: voice.voice, cloned: !!mine, sample: mine?.path, language: lang, style, newTake: body.newTake === true, signal });
}

export function startGenerateVoice(body: VoiceGeneration) {
	const { model, api, trend, voice, mine, lang, style, say } = prepareVoice(body);
	if (body.maxUsd !== undefined && (typeof body.maxUsd !== "number" || !Number.isFinite(body.maxUsd) || body.maxUsd < 0)) throw new StudioError("Invalid approved voice budget.");
	if (body.expectedAccount !== undefined && (typeof body.expectedAccount !== "string" || !/^[0-9a-f]{64}$/i.test(body.expectedAccount))) throw new StudioError("Invalid voice account confirmation.");
	if ((model.api === "modal" || model.api === "wavespeed") && body.maxUsd === undefined) throw new StudioError("Check and confirm the price before generating a voice.");
	// what the clip was made with, kept in its name and in the job's answer (the connector reads it)
	const made = { model: model.title, modelId: model.id, voice: voice.id, voiceName: voice.name, language: lang || "auto" };
	const takeId = typeof body.takeId === "string" && /^[0-9a-f-]{36}$/i.test(body.takeId) ? body.takeId : "";
	return startJob("generate-voice", [{ id: "voice", title: `Voicing the text on ${api.label}`, timeout: 1800 }], async (job: Job) =>
		job.step("voice", async (signal) => {
			const work = workDir();
			try {
				// A trending look is treated after the speech (voice-fx writes WAV): the speech goes to a work file first.
				const out = newFile(trend ? "Voice-over.wav" : "Voice-over.m4a");
				const spoken = trend ? path.join(work.dir, "speech.wav") : out.path;
				let sent = voice.voice ?? "";
				if (mine && model.api !== "wavespeed") {
					try {
						sent = await myVoiceFor(mine, model, { signal });
					} catch (error) {
						// no money / no key: the money-free voice speaks in the sample instead (speak below)
						if (signal.aborted || !freeSpeechTakesOver(error)) throw error;
						sent = "";
					}
				}
				const { cost, note } = await speak({ text: say, voiceId: sent, cloned: !!mine, referenceText: mine?.text, language: lang || undefined, style, out: spoken, model, ...(mine ? { sample: { path: mine.path, text: mine.text ?? "" } } : {}) }, { signal, approvedMaxUsd: body.maxUsd, expectedAccount: body.expectedAccount, ...(takeId ? { resumeKey: `voice-take:${takeId}`, separateAttempt: true } : {}), onStatus: (t) => job.detail("voice", t), onProgress: (p) => job.progress("voice", p) });
				job.charge(cost);
				// the money-free voice spoke (the paid one was refused): its one line stays on the job
				if (note) job.detail("voice", note);
				if (trend) {
					job.detail("voice", trend.name);
					await applyTrendVoice(spoken, trend, out.path, signal);
				}
				const { duration } = await probe(out.path);
				const name = `${[voice.name, body.ui === "ru" ? langByCode(lang)?.ru : langByCode(lang)?.en, made.model.replace(/\s*\((preview|beta)\)\s*$/i, "")].filter(Boolean).join(" · ").replace(/[\\/:*?"<>|]+/g, " ").trim()}${path.extname(out.path)}`;
				return { fileId: out.id, name: voice.name ? name : out.name, duration, made, ...(note ? { free: true } : {}) };
			} finally {
				work.dispose();
			}
		}),
	);
}
