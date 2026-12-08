// Voice-over for the lipsync and the dub, on the picked voice model (WaveSpeed: Qwen3 TTS, MiniMax or ElevenLabs): the text
// in a ready voice of that model, or in a voice the user added for its platform. Nothing is cloned here, and a voice that
// is not of the model's platform is refused in words before the job starts (fal/voice.ts pickVoice). The result's word
// timings come from the bundled Whisper (on this Mac).
import path from "node:path";
import { recognize } from "@/transcribe/server/whisper";
import { provider } from "@/ai/provider";
import { myVoiceFor, pickVoice, quoteVoiceOver, speak, speechLanguage, speechModel } from "@/fal/voice";
import { StudioError } from "./errors";
import { newFile, workDir } from "./files";
import { type Job, startJob } from "./jobs";
import { probe } from "./media";
import type { Segment } from "./pipeline";
import { loadSettings } from "./settings";
import { applyTrendVoice } from "./voice-fx";
import { trendVoice } from "@/trending/voices";
import { myVoice } from "./my-voices";
import { speechText } from "./speech-text";
import { findTool, reason, run } from "./tools";
import { voiceDesignInfo } from "@/wavespeed/voice-design";
import { detectSpeechLanguage, SPEECH_LANGUAGE_NAMES } from "@/fal/speech-language";

async function toWav16k(input: string, dest: string, signal?: AbortSignal) {
	const r = await run(findTool("ffmpeg"), ["-y", "-v", "error", "-i", input, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", dest], { timeout: 300, signal });
	if (r.status !== 0) throw new StudioError(`Couldn't prepare the audio: ${reason(r)}`);
}

/** Whisper words of an audio file (any format). */
export async function hearSpeech(file: string, dir: string, job: Job, stage: string, signal: AbortSignal) {
	const wav = path.join(dir, `${path.basename(file)}.16k.wav`);
	await toWav16k(file, wav, signal);
	const { duration } = await probe(wav, signal);
	return recognize({ wav, outDir: dir, language: "auto", duration, signal, onProgress: (p) => job.progress(stage, p) });
}

/** The language speechText() expects («russian», «english»…) for an ISO code or the text itself. */
const ACCENT_LANGUAGES: Record<string, string> = { ru: "Russian", en: "English", de: "German", fr: "French", es: "Spanish", it: "Italian", pt: "Portuguese", ja: "Japanese", ko: "Korean", zh: "Chinese" };

export function voiceInstruction({ voiceId, trendStyle, language }: { voiceId: string; trendStyle?: string; language?: string }): string | undefined {
	if (trendStyle) return trendStyle;
	const target = language ? ACCENT_LANGUAGES[language.toLowerCase()] ?? language : undefined;
	const base = voiceDesignInfo(voiceId)?.instruct;
	if (!target) return base;
	const instruction = `Speak natural ${target} with clear pronunciation and its native accent.`;
	return base ? base.replace(/Speak natural [A-Za-z]+ with clear pronunciation\.$/, instruction) : instruction;
}

export async function quoteVoiceoverJob(o: { voiceId?: string; text: string; language?: string; model?: string; signal?: AbortSignal }) {
	const model = speechModel(o.model);
	const lang = speechLanguage(model, o.language) ?? detectSpeechLanguage(o.text);
	const text = speechText(o.text, SPEECH_LANGUAGE_NAMES[lang ?? "en"] ?? "english");
	const mine = myVoice(o.voiceId);
	if (model.api !== "wavespeed") return quoteVoiceOver({ model: model.id, text, voiceId: o.voiceId, cloned: !!mine, signal: o.signal });
	const trend = o.voiceId?.startsWith("trend:") ? trendVoice(o.voiceId.slice(6)) : null;
	const voice = pickVoice(o.voiceId, model, { mine, look: trend ? { speaker: trend.speaker, name: trend.name } : null });
	const style = voiceInstruction({ voiceId: voice.id, trendStyle: trend?.style, language: lang });
	return quoteVoiceOver({ model: model.id, text, voiceId: voice.voice, cloned: !!mine, sample: mine?.path, language: lang, style, signal: o.signal });
}

export function startVoiceoverJob({ source, voiceId, text, language, model: modelId, approvedMaxUsd, expectedAccount, assertConnection }: { source?: Segment; voiceId?: string; text: string; language?: string; model?: string; approvedMaxUsd?: number; expectedAccount?: string; assertConnection?: () => void }) {
	const model = speechModel(modelId);
	const api = provider(model.api);
	if (!api.hasKey()) throw new StudioError(`Connect ${api.label} first: Settings → Services.`);
	const asked = speechLanguage(model, language);
	// One of «My voices» (its sample is kept for good), a trending look (a ready voice + its sound) or a ready voice: of
	// the model's own platform, else refused here in one sentence — nothing is sent and nothing is charged.
	const trend = voiceId?.startsWith("trend:") ? trendVoice(voiceId.slice(6)) : null;
	const voice = pickVoice(voiceId, model, { mine: myVoice(voiceId), look: trend ? { speaker: trend.speaker, name: trend.name } : null });
	const mine = voice.mine;
	void source;
	const settings = loadSettings();
	return startJob(
		"voiceover",
		[
			{ id: "sample", title: "Choosing the voice", timeout: 900 },
			{ id: "speech", title: `Voicing on ${api.label}`, timeout: 900 },
			{ id: "words", title: "Timing the words", timeout: 600 },
		],
		async (job) => {
			const work = workDir();
			try {
				// What the model's voice field gets: a ready voice as its platform names it, or the added voice (made once by «Add voice»).
				const sent = await job.step("sample", async (signal) => {
					assertConnection?.();
					return mine && model.api !== "wavespeed" ? myVoiceFor(mine, model, { signal }) : (voice.voice ?? "");
				});
				// the language asked for (the dub), else Russian for Cyrillic words, else the model's own detection
				const lang = asked ?? detectSpeechLanguage(text);
				// The text as a person says it (no emoji or link mumble; «3,5 млн» as words).
				const say = speechText(text, SPEECH_LANGUAGE_NAMES[lang ?? "en"] ?? "english");
				// A trending look is treated after the speech (voice-fx writes WAV): the speech goes to a work file first.
				const out = newFile(trend ? "Voice.wav" : "Voice.m4a");
				const spoken = trend ? path.join(work.dir, "speech.wav") : out.path;
				await job.step("speech", async (signal) => {
					const { cost, note } = await speak(
						{ text: say, voiceId: sent, cloned: !!mine, referenceText: mine?.text, language: lang, style: voiceInstruction({ voiceId: voice.id, trendStyle: trend?.style, language: lang }), speed: settings.speechSpeed, out: spoken, model, ...(mine ? { sample: { path: mine.path, text: mine.text } } : {}) },
						{ signal, approvedMaxUsd, expectedAccount, assertConnection, onStatus: (t) => job.detail("speech", t), onProgress: (p) => job.progress("speech", p) },
					);
					job.charge(cost);
					if (note) job.detail("speech", note);
					if (trend) {
						job.detail("speech", trend.name);
						await applyTrendVoice(spoken, trend, out.path, signal);
					}
				});
				// Best effort: the voice is paid for by now, and a speech model that can't be fetched (offline, blocked) must not throw
				// it away. The words only time the subtitles; without them the clip's subtitles come from Whisper on the file later.
				const timed = await job.step("words", async (signal) =>
					hearSpeech(out.path, work.dir, job, "words", signal).catch((error) => {
						if (signal.aborted) throw error;
						// The voice is paid for by now and the words only time the subtitles: the reason is said, so the
						// missing timings are not silent.
						job.detail("words", `No word timings: ${(error as Error)?.message || String(error)}`);
						return null;
					}),
				);
				const { duration } = await probe(out.path);
				// the voice really used: what an older build saved came out as the model's first ready voice, and the draft learns it
				return { voiceId: voice.id, fileId: out.id, name: out.name, duration, words: timed?.words ?? [], text, voice: voice.name, model: model.title };
			} finally {
				work.dispose();
			}
		},
	);
}
