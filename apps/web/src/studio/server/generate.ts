// AI → Text to speech: a voice-over from text on the picked voice model (WaveSpeed: Qwen3 TTS, MiniMax or ElevenLabs) — one
// job with progress and Cancel; the result is a plain file the editor imports into Media. A ready voice of the model
// speaks as it is; one of «My voices» speaks where it was added for the model's platform; a trending look is a ready voice
// plus its sound. A voice of another platform, an unknown id or a language the model lacks is refused before the job.
import path from "node:path";
import { provider } from "@/ai/provider";
import { myVoiceFor, pickVoice, speak, speechLanguage, speechModel } from "@/fal/voice";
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

const clean = (text: unknown, max: number) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * A voice-over from text: a ready voice of the speech model, a trending voice (a ready voice + its sound) or one of «My
 * voices» (`local:<id>`, added for the model's platform). `model`: a speech model for this call only (Claude's connector);
 * without it the picked one speaks.
 */
export function startGenerateVoice(body: { text?: string; speaker?: string; style?: string; lang?: string; trend?: string; model?: string; ui?: string }) {
	const text = String(body.text ?? "").trim().slice(0, WS_SPEECH_MAX_CHARS);
	if (!text) throw new StudioError("Type what the voice should say.");
	const model = speechModel(body.model);
	// a look by its own field, or as the picker names it (`trend:<id>`)
	const lookId = body.trend ? String(body.trend) : String(body.speaker ?? "").startsWith("trend:") ? String(body.speaker).slice(6) : "";
	const trend = lookId ? trendVoice(lookId) : null;
	const asked = lookId ? `trend:${lookId}` : body.speaker === undefined || body.speaker === null ? undefined : String(body.speaker);
	const voice = pickVoice(asked, model, { mine: lookId ? null : myVoice(asked), look: trend ? { speaker: trend.speaker, name: trend.name } : null });
	const mine = voice.mine;
	const style = trend ? trend.style : clean(body.style, 40) || undefined;
	// The language picked beside the voice wins; «Auto» (or none) = the text's own (Cyrillic → Russian, else the model's detection)
	const picked = speechLanguage(model, clean(body.lang, 20));
	const lang = picked ?? (/[а-яё]/i.test(text) ? "ru" : "");
	// The text as a person says it: no emoji or link mumble, «3,5 млн» and «50%» as words.
	const say = speechText(text, lang === "ru" ? "russian" : "english");
	// what the clip was made with, kept in its name and in the job's answer (the connector reads it)
	const made = { model: model.title, modelId: model.id, voice: voice.id, voiceName: voice.name, language: lang || "auto" };
	return startJob("generate-voice", [{ id: "voice", title: `Voicing the text on ${provider(model.api).label}`, timeout: 1800 }], async (job: Job) =>
		job.step("voice", async (signal) => {
			const work = workDir();
			try {
				// A trending look is treated after the speech (voice-fx writes WAV): the speech goes to a work file first.
				const out = newFile(trend ? "Voice-over.wav" : "Voice-over.m4a");
				const spoken = trend ? path.join(work.dir, "speech.wav") : out.path;
				let sent = voice.voice ?? "";
				if (mine) {
					try {
						sent = await myVoiceFor(mine, model, { signal });
					} catch (error) {
						// no money / no key: the money-free voice speaks in the sample instead (speak below)
						if (signal.aborted || !freeSpeechTakesOver(error)) throw error;
						sent = "";
					}
				}
				const { cost, note } = await speak({ text: say, voiceId: sent, cloned: !!mine, referenceText: mine?.text, language: lang || undefined, style, out: spoken, model, ...(mine ? { sample: { path: mine.path, text: mine.text ?? "" } } : {}) }, { signal, onStatus: (t) => job.detail("voice", t), onProgress: (p) => job.progress("voice", p) });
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
