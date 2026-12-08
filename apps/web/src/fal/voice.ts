// Qwen3 TTS on Modal: preset voices and sample-based «My voices», with no standalone clone-training call.
import crypto from "node:crypto";
import fs from "node:fs";
import { provider } from "@/ai/provider";
import { MODAL_TTS } from "@/modal/models";
import { acceptedModalVoice, quoteModalReservation } from "@/modal/provider";
import { StudioError } from "@/studio/server/errors";
import { probe } from "@/studio/server/media";
import { findTool, reason, run } from "@/studio/server/tools";
import { WS_SPEECH_MAX_CHARS, wsSpeechRequest } from "../wavespeed/catalog";
import { requireWavespeedPrice, uploadToWavespeed, wavespeedAccountMark, wavespeedHasAttempt, wavespeedHasInputAttempt } from "../wavespeed/server";
import { OWN_TTS, platformOf, sharesVoices, speechUsd, type VoicePlatform, type VoicePlatformId } from "../wavespeed/voice-platforms";
import { judgeVoice, VOICE_REFUSALS } from "../wavespeed/voice-rules";
import { langByWord, languagesOf, takesLanguage } from "./model-voices";
import { apiOf, type FalModel, falModel } from "./models";
import { modelFor, type RunOptions } from "./server";

export function speechModel(id?: unknown): FalModel {
	if (id === OWN_TTS) {
		const current = falModel(MODAL_TTS);
		if (current) return { ...current, id: OWN_TTS };
	}
	const model = id === undefined || id === null || id === "" ? modelFor("tts") : falModel(String(id));
	if (!model || model.task !== "tts" || !platformOf(model.id)) throw new StudioError(VOICE_REFUSALS.noModel(String(id ?? "").slice(0, 80), modelFor("tts").id));
	return model;
}

export function speechLanguage(model: FalModel, language: string | undefined): string | undefined {
	const word = String(language ?? "").trim();
	if (!word || word.toLowerCase() === "auto") return undefined;
	const lang = langByWord(word);
	if (!takesLanguage(model.id)) return lang?.code;
	if (!lang || !languagesOf(model.id).some((l) => l.code === lang.code)) throw new StudioError(VOICE_REFUSALS.language(model.title, lang?.en ?? word.slice(0, 40)));
	return lang.code;
}

export interface MineVoice {
	path: string;
	text: string;
	name: string;
	platform: VoicePlatformId;
	voiceId?: string;
}

export interface PickedVoice {
	id: string;
	name: string;
	platform: VoicePlatform;
	voice?: string;
	mine?: MineVoice;
}

export function pickVoice(voiceId: string | undefined, model: FalModel, o: { mine?: MineVoice | null; look?: { speaker: string; name: string } | null } = {}): PickedVoice {
	const platform = platformOf(model.id);
	// The retired hosted picker saved the same nine Qwen speakers without the established `own:` prefix.
	const legacy = platform && voiceId && !voiceId.includes(":") ? platform.voices.find((v) => v.id === `own:${voiceId}`) : undefined;
	if (legacy && platform) return { id: legacy.id, name: legacy.name, platform, voice: legacy.voice };
	const verdict = judgeVoice(voiceId, model, { own: o.mine ? { name: o.mine.name, platform: o.mine.platform } : null, look: !!o.look });
	if (!verdict.ok) throw new StudioError(verdict.message);
	if (verdict.kind === "mine") {
		const mine = o.mine as MineVoice;
		if (verdict.platform.clone?.kind === "trained" && !mine.voiceId) throw new StudioError(VOICE_REFUSALS.untrained(mine.name));
		return { id: verdict.id, name: mine.name, platform: verdict.platform, mine };
	}
	if (verdict.kind === "look") {
		const speaker = verdict.platform.voices.find((v) => v.id === o.look?.speaker || v.id === `own:${o.look?.speaker}`);
		if (!speaker) throw new StudioError(VOICE_REFUSALS.unknown(o.look?.name ?? verdict.id, verdict.platform.title));
		return { id: verdict.id, name: o.look?.name ?? speaker.name, platform: verdict.platform, voice: speaker.voice };
	}
	return { id: verdict.id, name: verdict.name, platform: verdict.platform, voice: verdict.voice };
}

/** Kept for the legacy server seam: Modal has sample-based voices, not a separate paid training operation. */
export async function trainVoice(_sample: string, _dir: string, platform: VoicePlatform, _o: RunOptions & { speechModelId?: string } = {}): Promise<{ voiceId: string; cost: number }> {
	throw new StudioError(`${platform.title} on Modal reads a saved voice sample for each speech job; standalone voice training is not available.`);
}

export async function myVoiceFor(mine: MineVoice, model: FalModel, o: { signal?: AbortSignal } = {}): Promise<string> {
	const platform = platformOf(model.id);
	if (!platform?.clone || platform.clone.kind !== "sample" || !sharesVoices(mine.platform, platform.id)) throw new StudioError(VOICE_REFUSALS.noCloning(platform?.title ?? model.title));
	const api = provider(apiOf(model));
	if (!api.hasKey()) throw new StudioError(`Connect ${api.label} first: Settings → Services.`);
	return api.upload(mine.path, o.signal);
}

export interface SpeakInput {
	text: string;
	/** A Qwen speaker name, or the uploaded Modal sample handle for one of «My voices». */
	voiceId: string;
	cloned?: boolean;
	referenceText?: string;
	language?: string;
	style?: string;
	speed?: number;
	out: string;
	sample?: { path: string; text: string };
	model?: FalModel;
}

/**
 * The key of a speech job that speaks from a sample: the sample's own content, not the handle it was uploaded as.
 * The handle is new after every restart, so a key made of it would name a different job each time and the same line
 * would be paid for again; this one names the same job, and the paid job it names is kept on disk.
 */
function speechKey(model: FalModel, text: string, sample: string | undefined): string | undefined {
	if (!sample) return undefined;
	let content = "";
	try {
		content = crypto.createHash("sha256").update(fs.readFileSync(sample)).digest("hex");
	} catch {
		return undefined;
	}
	const said = crypto.createHash("sha256").update(text).digest("hex").slice(0, 32);
	return `voice:${model.id}:${content.slice(0, 32)}:${said}`;
}

export async function speak(s: SpeakInput, o: RunOptions = {}): Promise<{ seconds: number; cost: number; note?: string }> {
	const model = s.model ?? speechModel();
	const platform = platformOf(model.id);
	if (!platform) throw new StudioError(VOICE_REFUSALS.noPlatform(model.title, modelFor("tts").id));
	const text = s.text.trim();
	if (!text) throw new StudioError("Type what the voice should say.");
	if (Array.from(text).length > WS_SPEECH_MAX_CHARS) throw new StudioError("The text is too long for one voice. Split it into shorter parts.");
	const api = provider(apiOf(model));
	if (!api.hasKey()) throw new StudioError(`Connect ${api.label} first: Settings → Services.`);
	const localSample = model.api === "wavespeed" && s.cloned && !s.voiceId ? s.sample?.path : undefined;
	if (!s.voiceId && !localSample) throw new StudioError("Choose a voice first.");
	o.onStatus?.(`voicing on ${api.label}`);
	const iso = langByWord(s.language)?.code ?? (/[а-яё]/i.test(text) ? "ru" : undefined);
	const req = wsSpeechRequest(model, { text, voice: s.voiceId, cloned: s.cloned, referenceText: s.referenceText, iso, style: s.style, speed: s.speed });
	// The caller's own key wins; without one, a voice that speaks from a sample is named by the sample's content.
	const resumeKey = o.resumeKey ?? speechKey(model, text, s.sample?.path);
	let approvedMaxUsd = o.approvedMaxUsd;
	let expectedAccount = o.expectedAccount;
	let liveUsd: number | undefined;
	let resumeOnly = o.resumeOnly;
	let resumeJobId = o.resumeJobId;
	if (model.api === "wavespeed") {
		expectedAccount ??= wavespeedAccountMark() ?? undefined;
		if (!expectedAccount) throw new StudioError("Connect WaveSpeed first: Settings → Services.");
		resumeOnly ||= !!o.resumeJobId || (resumeKey ? wavespeedHasAttempt(req.endpoint, resumeKey) : wavespeedHasInputAttempt(req.endpoint, req.input));
		if (!resumeOnly) {
			if (localSample) req.input.audio = await uploadToWavespeed(localSample, o.signal, expectedAccount);
			liveUsd = await requireWavespeedPrice(req.endpoint, req.input, o.signal, expectedAccount);
		}
	} else if (model.api === "modal" && approvedMaxUsd != null) {
		const accepted = acceptedModalVoice(req.endpoint, req.input, resumeKey);
		if (accepted) {
			resumeJobId = accepted.id;
			resumeOnly = true;
			expectedAccount ??= accepted.account;
		} else {
			const quote = await quoteModalReservation(req.endpoint, "audio", req.input, undefined, o.signal);
			if (expectedAccount && expectedAccount !== quote.account) throw new StudioError("The Modal workspace changed. Check the price before submitting.", { plain: true });
			liveUsd = quote.usd;
			expectedAccount = quote.account;
		}
	}
	if (approvedMaxUsd != null && !resumeOnly) {
		const usd = liveUsd ?? speechUsd(model, Array.from(text).length);
		if (usd > approvedMaxUsd + 1e-9) throw new StudioError(`Voice needs a budget of $${usd.toFixed(4)}.`, {
			key: "voice.over_limit", vars: { usd, max: approvedMaxUsd },
		});
		approvedMaxUsd = usd;
	}
	const r = await api.run(req.endpoint, req.input, "audio", {
		expectSeconds: req.expectSeconds, ...o, approvedMaxUsd, expectedAccount, resumeOnly, resumeJobId, ...(resumeKey ? { resumeKey } : {}),
	});
	const cost = r.usd ?? liveUsd ?? speechUsd(model, Array.from(text).length);
	api.spend("tts", cost, r.job);
	const raw = `${s.out}.download`;
	try {
		await api.save(r.audio?.url, raw, o.signal);
		const wav = s.out.toLowerCase().endsWith(".wav");
		const done = await run(findTool("ffmpeg"), ["-y", "-v", "error", "-i", raw, "-vn", "-ac", "1", ...(wav ? ["-ar", "48000", "-c:a", "pcm_s16le"] : ["-c:a", "aac", "-b:a", "160k"]), s.out], { timeout: 300, signal: o.signal });
		if (done.status !== 0) throw new StudioError(`Couldn't save the voice: ${reason(done)}`);
	} finally {
		fs.rmSync(raw, { force: true });
	}
	return { seconds: (await probe(s.out, o.signal)).duration, cost };
}

/** A local pre-flight can use this without uploading text or samples to a provider. */
export function voiceQuote(chars: number, model?: string): { usd: number; estimated: boolean } {
	const speech = speechModel(model);
	return { usd: speechUsd(speech, chars), estimated: speech.unit === "speech" };
}

export async function quoteVoiceOver(o: { model?: string; text: string; voiceId?: string; cloned: boolean; language?: string; style?: string; sample?: string; newTake?: boolean; signal?: AbortSignal }): Promise<{ usd: number; estimated: boolean; account?: string; cached?: boolean; forecast?: number | null }> {
	const model = speechModel(o.model);
	const req = wsSpeechRequest(model, { text: o.text, voice: o.voiceId || "default", cloned: o.cloned, iso: o.language, style: o.style });
	const resumeKey = speechKey(model, o.text, o.sample);
	if (model.api === "wavespeed") {
		const account = wavespeedAccountMark();
		if (!account) throw new StudioError("Connect WaveSpeed first: Settings → Services.");
		if (!o.newTake && (resumeKey ? wavespeedHasAttempt(req.endpoint, resumeKey) : wavespeedHasInputAttempt(req.endpoint, req.input))) {
			return { usd: 0, estimated: false, account, cached: true };
		}
		// Qwen clone prices the synthesized text; the saved donor recording stays local during preview.
		// At generation we quote again with the actual, pinned upload alongside the text.
		if (o.cloned) delete req.input.audio;
		return { usd: await requireWavespeedPrice(req.endpoint, req.input, o.signal, account), estimated: false, account };
	}
	if (model.api !== "modal") return voiceQuote(Array.from(o.text).length, model.id);
	const accepted = !o.newTake ? acceptedModalVoice(req.endpoint, req.input, resumeKey) : undefined;
	if (accepted) return { usd: 0, estimated: false, account: accepted.account, cached: true };
	const quote = await quoteModalReservation(req.endpoint, "audio", req.input, undefined, o.signal);
	return { ...quote, estimated: false };
}

/** Sample-based clones use the same speech quote without a separate training charge. */
export function voicePrice(chars: number, _clone?: boolean, model?: string): number {
	return voiceQuote(chars, model).usd;
}
