// Voices on WaveSpeed, by the voice model's platform (wavespeed/voice-platforms.ts): Qwen3 TTS, MiniMax or ElevenLabs.
// A job speaks with a ready voice of the picked model's platform, or with a voice the user added for that platform
// («＋ Add voice»: Qwen reads the sample at every line, MiniMax speaks with the voice trained once). Nothing is cloned by a
// voice job, no voice stands in for another, and no model stands in for the picked one: what doesn't fit is refused in
// one sentence before anything is sent (wavespeed/voice-rules.ts).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { provider } from "@/ai/provider";
import { StudioError } from "@/studio/server/errors";
import { freeSpeech, freeSpeechTakesOver } from "@/studio/server/free-speech";
import { probe } from "@/studio/server/media";
import { readyVoice } from "@/studio/server/ready-voices";
import { studioHome } from "@/studio/server/settings";
import { findTool, reason, run } from "@/studio/server/tools";
import { WS_SPEECH_MAX_CHARS, wsCloneVoiceId, wsMinimaxCloneInput, wsSpeechRequest } from "../wavespeed/catalog";
import { platformOf, sharesVoices, speechUsd, type VoicePlatform, type VoicePlatformId } from "../wavespeed/voice-platforms";
import { judgeVoice, VOICE_REFUSALS } from "../wavespeed/voice-rules";
import { langByWord, languagesOf, takesLanguage } from "./model-voices";
import { type FalModel, falModel } from "./models";
import { liveUnitPrice, modelFor, type RunOptions } from "./server";

// ───────────────────────── which model, which language, which voice ─────────────────────────

/** The speech model of a job: the picked one, or the one a call names for itself (a speech model of the list, nothing else). */
export function speechModel(id?: unknown): FalModel {
	if (id === undefined || id === null || id === "") return modelFor("tts");
	const model = falModel(String(id));
	if (!model || model.task !== "tts" || !platformOf(model.id)) throw new StudioError(VOICE_REFUSALS.noModel(String(id).slice(0, 80)));
	return model;
}

/**
 * The language a job asks for as an ISO code (undefined: the model's own detection). A language the model's own list
 * doesn't have is refused here; a model with no language field (ElevenLabs) reads any language from the text.
 */
export function speechLanguage(model: FalModel, language: string | undefined): string | undefined {
	const word = String(language ?? "").trim();
	if (!word || word.toLowerCase() === "auto") return undefined;
	const lang = langByWord(word);
	if (!takesLanguage(model.id)) return lang?.code;
	if (!lang || !languagesOf(model.id).some((l) => l.code === lang.code)) throw new StudioError(VOICE_REFUSALS.language(model.title, lang?.en ?? word.slice(0, 40)));
	return lang.code;
}

/** One of «My voices» as a job needs it (studio/server/my-voices.ts myVoice). */
export interface MineVoice {
	path: string;
	text: string;
	name: string;
	platform: VoicePlatformId;
	voiceId?: string;
}

export interface PickedVoice {
	/** The id the job really speaks with (what an older build saved became the model's first ready voice). */
	id: string;
	name: string;
	platform: VoicePlatform;
	/** A ready voice: what the model's voice field gets. */
	voice?: string;
	/** One of «My voices», made for this platform. */
	mine?: MineVoice;
}

/**
 * The voice of a job under its speech model, or a refusal in words (nothing was sent, nothing charged): a voice of another
 * platform, an id no list has, a voice that is gone or was never trained.
 */
export function pickVoice(voiceId: string | undefined, model: FalModel, o: { mine?: MineVoice | null; look?: { speaker: string; name: string } | null } = {}): PickedVoice {
	const verdict = judgeVoice(voiceId, model, { own: o.mine ? { name: o.mine.name, platform: o.mine.platform } : null, look: !!o.look });
	if (!verdict.ok) throw new StudioError(verdict.message);
	if (verdict.kind === "mine") {
		const mine = o.mine as MineVoice;
		if (verdict.platform.clone?.kind === "trained" && !mine.voiceId) throw new StudioError(VOICE_REFUSALS.untrained(mine.name));
		return { id: verdict.id, name: mine.name, platform: verdict.platform, mine };
	}
	if (verdict.kind === "look") {
		const speaker = verdict.platform.voices.find((v) => v.id === o.look?.speaker);
		if (!speaker) throw new StudioError(VOICE_REFUSALS.unknown(o.look?.name ?? verdict.id, verdict.platform.title));
		return { id: verdict.id, name: o.look?.name ?? speaker.name, platform: verdict.platform, voice: speaker.voice };
	}
	return { id: verdict.id, name: verdict.name, platform: verdict.platform, voice: verdict.voice };
}

// ───────────────────────── what WaveSpeed keeps for a sample ─────────────────────────

interface Kept {
	/** MiniMax: the trained voice's id; Qwen: the sample's link on WaveSpeed's storage. */
	voiceId: string;
	/** ms: when it was made and when it last spoke. */
	at: number;
	used: number;
}

const keptFile = () => path.join(studioHome(), "fal-voices.json");

function readKept(): Record<string, Kept> {
	try {
		const j = JSON.parse(fs.readFileSync(keptFile(), "utf8"));
		return j && typeof j === "object" ? j : {};
	} catch {
		return {};
	}
}

function writeKept(all: Record<string, Kept>) {
	fs.mkdirSync(studioHome(), { recursive: true });
	fs.writeFileSync(keptFile(), JSON.stringify(all, null, 1), { mode: 0o600 });
}

const sampleHash = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 32);

/** A sample's link is kept less than a day (WaveSpeed's storage is not for ever); a trained voice 6 days after it last spoke. */
const keptFor = (key: string) => (key.startsWith("qwen") ? 20 * 3600 * 1000 : 6 * 24 * 3600 * 1000);

/** A sample of at least 10 s (MiniMax's minimum): a shorter one is played twice in a row. */
async function longEnough(sample: string, dir: string, signal?: AbortSignal): Promise<string> {
	const { duration } = await probe(sample, signal);
	if (duration >= 10.2) return sample;
	if (duration < 3) throw new StudioError("The voice sample is too short to clone: take at least 10 s of the person speaking.");
	const out = path.join(dir, "sample-10s.m4a");
	const loops = Math.ceil(10.5 / duration);
	const r = await run(findTool("ffmpeg"), ["-y", "-v", "error", "-stream_loop", String(loops), "-i", sample, "-t", "11", "-ac", "1", "-c:a", "aac", "-b:a", "128k", out], { timeout: 120, signal });
	if (r.status !== 0) throw new StudioError(`Couldn't prepare the voice sample: ${reason(r)}`);
	return out;
}

/**
 * Trains a voice from a sample on a platform that trains (MiniMax, $1.60): the ONE paid clone call of the app, made only
 * by «＋ Add voice» (studio/server/my-voices.ts startVoiceClone) after the price was confirmed. The same sample asked again
 * while its voice still lives is that voice, never paid twice. Returns the voice id and what was paid now.
 */
export async function trainVoice(sample: string, dir: string, platform: VoicePlatform, o: RunOptions & { speechModelId?: string } = {}): Promise<{ voiceId: string; cost: number }> {
	const clone = platform.clone;
	if (!clone || clone.kind !== "trained") throw new StudioError(VOICE_REFUSALS.noCloning(platform.title));
	const hash = sampleHash(sample);
	const key = `${platform.id}:${hash}`;
	const all = readKept();
	const known = all[key];
	if (known && Date.now() - known.used < keptFor(key)) return { voiceId: known.voiceId, cost: 0 };
	const api = provider("wavespeed");
	if (!api.hasKey()) throw new StudioError("Add your WaveSpeed key first: Settings → Services.");
	o.onStatus?.("taking the voice from the sample");
	const file = await longEnough(sample, dir, o.signal);
	const url = await api.upload(file, o.signal);
	const voiceId = wsCloneVoiceId(hash);
	const { speechModelId, ...runOptions } = o;
	await api.run(clone.endpoint, wsMinimaxCloneInput(url, voiceId, speechModelId), "audio", { expectSeconds: 25, ...runOptions, resumeKey: key });
	api.spend("clone", clone.usd);
	all[key] = { voiceId, at: Date.now(), used: Date.now() };
	writeKept(all);
	return { voiceId, cost: clone.usd };
}

function touchKept(voiceId: string) {
	const all = readKept();
	let changed = false;
	for (const c of Object.values(all))
		if (c.voiceId === voiceId) {
			c.used = Date.now();
			changed = true;
		}
	if (changed) writeKept(all);
}

/**
 * One of «My voices» as its platform's speech model is sent it: Qwen reads the sample at every line (its link on
 * WaveSpeed's storage, sent once a day at most), MiniMax speaks with the voice trained once. The voice was judged before
 * (pickVoice): it is of this model's platform.
 */
export async function myVoiceFor(mine: MineVoice, model: FalModel, o: { signal?: AbortSignal } = {}): Promise<string> {
	const platform = platformOf(model.id);
	// a voice added for Qwen speaks on the own card's Qwen too (sharesVoices): compared by the id alone it was refused
	// there with «Qwen3 TTS · own card has no voice cloning» (1.0.74)
	if (!platform?.clone || !sharesVoices(mine.platform, platform.id)) throw new StudioError(VOICE_REFUSALS.noCloning(platform?.title ?? model.title));
	if (platform.clone.kind === "trained") {
		if (!mine.voiceId) throw new StudioError(VOICE_REFUSALS.untrained(mine.name));
		return mine.voiceId;
	}
	// the own card: the sample goes with the job by its hash (the own provider's upload is its handle, no service)
	if (platform.id === "own") return provider("own").upload(mine.path, o.signal);
	const api = provider("wavespeed");
	// no key at all: the money-free voice speaks in the sample (speak() catches this line)
	if (!api.hasKey()) throw new StudioError("no key for the voice");
	const key = `${platform.id}:${sampleHash(mine.path)}`;
	const all = readKept();
	const known = all[key];
	if (known && Date.now() - known.at < keptFor(key)) return known.voiceId;
	const link = await api.upload(mine.path, o.signal);
	all[key] = { voiceId: link, at: Date.now(), used: Date.now() };
	writeKept(all);
	return link;
}

// ───────────────────────── speech ─────────────────────────

export interface SpeakInput {
	text: string;
	/** A ready voice as the model names it, a trained voice id, or (Qwen, an added voice) the sample's link. */
	voiceId: string;
	/** The voice is one the user added for this model's platform. */
	cloned?: boolean;
	/** What the added voice's sample says (Qwen follows it closer with the words). */
	referenceText?: string;
	/** ISO code or a language name; else the model's own detection. */
	language?: string;
	/** ready-voices.ts styles: energetic / calm / serious / neutral (or free words for a ready voice). */
	style?: string;
	speed?: number;
	/** Where the speech goes: AAC in .m4a, or 16-bit WAV in .wav. */
	out: string;
	/** The voice's own recording and its words (an added voice's sample): the money-free voice speaks in it. */
	sample?: { path: string; text: string };
	/** The speech model of this job (default: the picked one). */
	model?: FalModel;
}

/** The app's recording of a ready voice (only Qwen's nine have one), by the name the model knows the voice by. */
function recordingOf(model: FalModel, voiceId: string, style: string | undefined): { path: string; text: string } | undefined {
	const id = platformOf(model.id)?.voices.find((v) => v.voice === voiceId)?.id;
	const r = id && /^[a-z_]+$/.test(id) ? readyVoice(id, style ?? "neutral") : null;
	return r ? { path: r.ref, text: r.text } : undefined;
}

/** Text → speech file. Returns its length and the price. */
export async function speak(s: SpeakInput, o: RunOptions = {}): Promise<{ seconds: number; cost: number; note?: string }> {
	const model = s.model ?? modelFor("tts");
	// The money-free voice (studio/server/free-speech.ts: the on-device voice model, else the Mac's own) when the paid one is
	// refused for an empty balance or has no key: the job goes on, and its one line says so.
	const free = async () => {
		const sample = s.sample ?? recordingOf(model, s.voiceId, s.style);
		const f = await freeSpeech({ text: s.text.trim().slice(0, WS_SPEECH_MAX_CHARS), language: s.language, out: s.out, signal: o.signal, sample });
		o.onStatus?.(f.line);
		return { seconds: f.seconds, cost: 0, note: f.line };
	};
	try {
		return await paidSpeak({ ...s, model }, o);
	} catch (error) {
		if (o.signal?.aborted || !freeSpeechTakesOver(error)) throw error;
		return free();
	}
}

async function paidSpeak(s: SpeakInput & { model: FalModel }, o: RunOptions): Promise<{ seconds: number; cost: number }> {
	const model = s.model;
	const platform = platformOf(model.id);
	if (!platform) throw new StudioError(VOICE_REFUSALS.noPlatform(model.title));
	const text = s.text.trim().slice(0, WS_SPEECH_MAX_CHARS);
	if (!text) throw new StudioError("Type what the voice should say.");
	const api = provider(model.api);
	// no key for the voice's API at all: the money-free voice speaks (speak() catches this line)
	if (!api.hasKey()) throw new StudioError("no key for the voice");
	if (!s.voiceId) throw new StudioError("no key for the voice");
	o.onStatus?.(`voicing on ${api.label}`);
	// the language asked for, else Russian for Cyrillic words, else the model's own detection
	const iso = langByWord(s.language)?.code ?? (/[а-яё]/i.test(text) ? "ru" : undefined);
	const req = wsSpeechRequest(model, { text, voice: s.voiceId, cloned: s.cloned, referenceText: s.referenceText, iso, style: s.style, speed: s.speed });
	const r = await api.run(req.endpoint, req.input, "audio", { expectSeconds: req.expectSeconds, ...o });
	if (s.cloned && platform.clone?.kind === "trained") touchKept(s.voiceId);
	const raw = `${s.out}.download`;
	try {
		await api.save(r.audio?.url, raw, o.signal);
		// One format for every model (Qwen sends WAV, MiniMax and ElevenLabs MP3): AAC .m4a, or WAV for the voice effects.
		const wav = s.out.toLowerCase().endsWith(".wav");
		const done = await run(findTool("ffmpeg"), ["-y", "-v", "error", "-i", raw, "-vn", "-ac", "1", ...(wav ? ["-ar", "48000", "-c:a", "pcm_s16le"] : ["-c:a", "aac", "-b:a", "160k"]), s.out], { timeout: 300, signal: o.signal });
		if (done.status !== 0) throw new StudioError(`Couldn't save the voice: ${reason(done)}`);
	} finally {
		fs.rmSync(raw, { force: true });
	}
	// The ledger holds the price the button showed (the same table, the platform's minimum charge included).
	const cost = speechUsd(model, text.length, model.api ? model.usd : liveUnitPrice(model));
	api.spend("tts", cost);
	return { seconds: (await probe(s.out, o.signal)).duration, cost };
}

/**
 * What a voice-over will cost before it runs: the speech on the picked voice model, by characters. Nothing else: a voice
 * job never clones (the second argument is what older callers passed for a clone fee; it adds nothing).
 */
export function voicePrice(chars: number, _clone?: boolean): number {
	const tts = modelFor("tts");
	return speechUsd(tts, chars, tts.api ? tts.usd : liveUnitPrice(tts));
}
