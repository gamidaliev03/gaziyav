// «My voices»: the voices the user added with «＋ Add voice», each from 10–30 s of someone's speech and each for ONE voice
// platform (Qwen3 TTS: it speaks from the sample, free; MiniMax: trained once for $1.60, said and confirmed before it is
// paid). Each keeps its sample and what the sample says in Application Support/Gaziyav/Voices — for good: the pipeline's
// working files are cleared after two days, and a voice added last week must still speak. Nothing here runs by itself.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { supportDir } from "@/platform/paths";
import { StudioError } from "./errors";
import { getFile, workDir } from "./files";
import { type Job, startJob } from "./jobs";
import { hearSpeech } from "./voiceover";
import { engineStatus } from "@/transcribe/server/whisper";
import { provider } from "@/ai/provider";
import { trainVoice } from "@/fal/voice";
import { usd } from "@/fal/models";
import { modelFor } from "@/fal/server";
import { isPlatformId, platformById, platformOf, type VoicePlatformId } from "@/wavespeed/voice-platforms";
import { VOICE_REFUSALS } from "@/wavespeed/voice-rules";
import { probe, voiceSample } from "./media";
import { findTool, reason, run } from "./tools";

export interface MyVoice {
	/** `local:<id>`: what voice pickers and voice-overs use. */
	id: string;
	name: string;
	/** Seconds since 2001-01-01, as the Swift app wrote them. */
	createdAt: number;
	/** What the sample says (the model clones the voice from the sample and these words). */
	text: string;
	/** The sample, a file in the Voices folder. */
	file: string;
	/** Seconds of speech in the sample. */
	seconds: number;
	/**
	 * The voice platform the voice was made for: a voice belongs to ONE platform and is offered only in the lists of that
	 * platform's models. Qwen reads the sample at every line (free); MiniMax trains a voice once (`voiceId`, $1.60).
	 */
	platform?: VoicePlatformId;
	/** The same, as the 22.11 build wrote it (read, never written any more). A voice with neither is a Qwen one. */
	family?: "qwen" | "minimax";
	/** A trained voice's id on WaveSpeed (MiniMax). */
	voiceId?: string;
	/** What training it cost, in dollars. */
	paidUsd?: number;
}

/** The platform a saved voice belongs to (older records: `family`, or nothing = Qwen). */
export const platformOfSaved = (v: Pick<MyVoice, "platform" | "family">): VoicePlatformId => (isPlatformId(v.platform) ? v.platform : v.family === "minimax" ? "minimax" : "qwen");

/** At least this much speech makes a voice that sounds like the person; the sample keeps up to 30 s. */
export const MIN_SAMPLE = 8;
export const MAX_SAMPLE = 30;
const APPLE_EPOCH = 978307200;

export const voicesDir = () => path.join(supportDir(), "Voices");
const indexFile = () => path.join(voicesDir(), "voices.json");

function readIndex(): MyVoice[] {
	try {
		const list = JSON.parse(fs.readFileSync(indexFile(), "utf8"));
		return Array.isArray(list) ? list.filter((v) => typeof v?.id === "string" && v.id.startsWith("local:") && typeof v.file === "string") : [];
	} catch {
		return [];
	}
}

function writeIndex(list: MyVoice[]) {
	fs.mkdirSync(voicesDir(), { recursive: true });
	const tmp = `${indexFile()}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
	fs.renameSync(tmp, indexFile());
}

/** «My voices» whose sample is on this Mac, newest first. */
export function loadVoices(): MyVoice[] {
	return readIndex()
		.filter((v) => fs.existsSync(path.join(voicesDir(), v.file)))
		.sort((a, b) => b.createdAt - a.createdAt);
}

/** What the page sees of «My voices» (no paths). */
export type SavedVoice = Pick<MyVoice, "id" | "name" | "createdAt" | "seconds"> & { platform: VoicePlatformId };
export const publicVoices = (): SavedVoice[] => loadVoices().map((v) => ({ id: v.id, name: v.name, createdAt: v.createdAt, seconds: v.seconds, platform: platformOfSaved(v) }));

/** The sample and its words of one of «My voices» (`local:<id>`), or null. */
export function myVoice(id: string | undefined): { path: string; text: string; name: string; platform: VoicePlatformId; voiceId?: string } | null {
	const v = id ? readIndex().find((x) => x.id === id) : undefined;
	const file = v ? path.join(voicesDir(), v.file) : "";
	// a trained voice (its id at the service) needs no transcript; a voice that speaks from its sample does
	return v && (v.text || v.voiceId || v.platform === "wavespeed-qwen") && fs.existsSync(file) ? { path: file, text: v.text, name: v.name, platform: platformOfSaved(v), ...(v.voiceId ? { voiceId: v.voiceId } : {}) } : null;
}

/** Keeps a sample (any audio file) as one of «My voices». */
export function saveVoice(sample: string, text: string, name: string, seconds: number, own: Pick<MyVoice, "platform" | "voiceId" | "paidUsd"> = {}): MyVoice {
	const key = crypto.randomBytes(6).toString("hex");
	const file = `${key}.wav`;
	fs.mkdirSync(voicesDir(), { recursive: true });
	fs.copyFileSync(sample, path.join(voicesDir(), file));
	const voice: MyVoice = { id: `local:${key}`, name: name.trim().slice(0, 60) || "My voice", createdAt: Date.now() / 1000 - APPLE_EPOCH, text, file, seconds, ...(own.platform ? { platform: own.platform } : {}), ...(own.voiceId ? { voiceId: own.voiceId } : {}), ...(own.paidUsd ? { paidUsd: own.paidUsd } : {}) };
	writeIndex([voice, ...readIndex()]);
	return voice;
}

export function removeVoice(id: string) {
	const list = readIndex();
	const gone = list.find((v) => v.id === id);
	if (gone) fs.rmSync(path.join(voicesDir(), gone.file), { force: true });
	writeIndex(list.filter((v) => v.id !== id));
}

export function renameVoice(id: string, name: string) {
	writeIndex(readIndex().map((v) => (v.id === id ? { ...v, name: name.trim().slice(0, 60) || v.name } : v)));
}

/** The refusal of a voice clone asked without the consent tick (the dialog's own words). */
export const CONSENT_LINE = "Confirm this is your voice, or the person agreed to have it cloned.";

/**
 * «＋ Add voice»: up to 30 s of speech from a recording or from a clip's own file (from `start`, `length` seconds of it),
 * heard for its words and kept in «My voices» for ONE platform — the one named, else the picked voice model's.
 * Refused before anything runs: a platform that can't clone; a paid clone whose price the page did not confirm
 * (`confirmUsd` must be the very price of the table, so a stale page can't spend a newer price); a paid clone with no key.
 * Less than 8 s of speech is refused before the paid step: the voice wouldn't sound like the person.
 */
export function startVoiceClone(body: { fileId?: string; start?: number; length?: number; name?: string; platform?: string; confirmUsd?: number; consent?: boolean }) {
	// A voice made from a real person's sample needs their right to it, checked HERE for every caller — the dialog's tick,
	// a script, the connector (docs/OWN-GPU.md §2 «Content»; owngpu-safety.md §4.2: it was the dialog's alone)
	if (body.consent !== true) throw new StudioError(CONSENT_LINE);
	const picked = modelFor("tts");
	const platform = (body.platform ? platformById(String(body.platform)) : platformOf(picked.id)) ?? null;
	if (!platform) throw new StudioError(VOICE_REFUSALS.noPlatform(body.platform ? String(body.platform).slice(0, 40) : picked.title, picked.id));
	const clone = platform.clone;
	if (!clone) throw new StudioError(VOICE_REFUSALS.noCloning(platform.title));
	if (clone.usd > 0) {
		const confirmed = Number(body.confirmUsd);
		if (body.confirmUsd === undefined || body.confirmUsd === null || !Number.isFinite(confirmed)) throw new StudioError(VOICE_REFUSALS.confirmPrice(platform.title, usd(clone.usd)));
		if (Math.abs(confirmed - clone.usd) > 0.0001) throw new StudioError(VOICE_REFUSALS.priceChanged(platform.title, usd(clone.usd)));
		if (!provider("modal").hasKey()) throw new StudioError("Connect Modal first: Settings → Services.");
	}
	const src = getFile(String(body.fileId ?? ""));
	const start = Math.max(0, Number(body.start) || 0);
	const length = Number(body.length) > 0 ? Math.min(MAX_SAMPLE, Number(body.length)) : MAX_SAMPLE;
	// a file named by an id (a Media copy «2cb18801-cec0-…») is no name: the voice reads «Мой голос N» in the list
	const fromFile = src.name.replace(/\.[^.]+$/, "");
	const name = String(body.name ?? "").trim() || (/^[0-9a-f]{8}-[0-9a-f]{4}-|^[0-9a-f]{12,}$/i.test(fromFile) ? "" : fromFile) || "My voice";
	// the preview after training is spoken on the picked model when it is of this platform, else on the platform's first
	const speechModelId = platformOf(picked.id)?.id === platform.id ? picked.id : platform.models[0];
	// A platform that trains the voice from its sound alone (MiniMax) needs no transcript. When the offline speech model
	// is not on this Mac yet the «hearing» step is left out for it and the sample is judged by its length: «Add voice»
	// stopped there on «The offline speech model is not downloaded yet» (28.11). A platform that speaks from the sample
	// (Qwen) sends the sample's words with every line, so there the step stays and says what is missing.
	const hears = (platform.id !== "wavespeed-qwen" && clone.kind !== "trained") || engineStatus().available;
	return startJob(
		"voice-clone",
		[
			{ id: "sample", title: "Taking the voice sample", timeout: 300 },
			...(hears ? [{ id: "words", title: "Hearing what it says", timeout: 600 }] : []),
			...(clone.kind === "trained" ? [{ id: "clone", title: "Training the voice on Modal", timeout: 900 }] : []),
		],
		async (job: Job) => {
			const work = workDir();
			try {
				const wav = await job.step("sample", async (signal) => {
					const m4a = path.join(work.dir, "sample.m4a");
					await voiceSample(src.path, start, length, m4a, signal);
					const out = path.join(work.dir, "sample.wav");
					const r = await run(findTool("ffmpeg"), ["-y", "-v", "error", "-i", m4a, "-ac", "1", "-ar", "24000", out], { timeout: 120, signal });
					if (r.status !== 0) throw new StudioError(`Couldn't prepare the voice sample: ${reason(r)}`);
					return out;
				});
				let text = "";
				let seconds = 0;
				if (hears) {
					const heard = await job.step("words", (signal) => hearSpeech(wav, work.dir, job, "words", signal));
					const words = heard.words.filter((w) => w.text.trim());
					text = words.map((w) => w.text.trim()).join(" ").replace(/\s+([,.!?;:…])/g, "$1").trim();
					seconds = words.length ? words[words.length - 1].end - words[0].start : 0;
				} else {
					seconds = (await probe(wav)).duration || 0;
				}
				if (seconds < MIN_SAMPLE) {
					throw new StudioError(
						seconds < 1
							? "No speech found in this recording — use 10–30 s of one person talking."
							: `Only ${seconds.toFixed(0)} s of speech here — use 10–30 s of one person talking, so the voice sounds like them.`,
					);
				}
				let voiceId: string | undefined;
				let cost = 0;
				if (clone.kind === "trained") {
					const made = await job.step("clone", (signal) => trainVoice(wav, work.dir, platform, { signal, onStatus: (t) => job.detail("clone", t), speechModelId }));
					voiceId = made.voiceId;
					cost = made.cost;
					job.charge(cost);
				}
				const voice = saveVoice(wav, text, name, Math.min(MAX_SAMPLE, seconds), { platform: platform.id, ...(voiceId ? { voiceId } : {}), ...(cost ? { paidUsd: cost } : {}) });
				return { voice: { id: voice.id, name: voice.name, createdAt: voice.createdAt, seconds: voice.seconds, platform: platform.id }, charged: cost };
			} finally {
				work.dispose();
			}
		},
	);
}
