// Which voice a speech model may speak with, as ONE rule for the pickers, the server and Claude's connector (27.11.2026):
//   · a ready voice of the model's platform, or a voice the user added for that platform — nothing else;
//   · a voice of another platform, an id nobody has, a voice that is gone: refused in one sentence that says what to do,
//     never spoken in a stand-in voice;
//   · what older builds saved and no platform has any more («clone», svc:…, fal-el:…, nothing at all) is not an error: it
//     is the model's first ready voice.
// Pure: no Node imports, no stores.
import type { FalModel } from "../fal/models";
import { firstVoiceOf, platformById, platformOf, platformOfVoice, readyVoiceOn, sharesVoices, type VoicePlatform, type VoicePlatformId, VOICE_PLATFORMS } from "./voice-platforms";
import { voiceDesignInfo } from "./voice-design";

/** One of «My voices» as the rule needs it: whose platform it was made for. */
export interface OwnVoice {
	name: string;
	platform: VoicePlatformId;
}

export type VoiceVerdict =
	| { ok: true; kind: "ready"; id: string; voice: string; name: string; platform: VoicePlatform; migrated: boolean }
	| { ok: true; kind: "look"; id: string; platform: VoicePlatform; migrated: false }
	| { ok: true; kind: "mine"; id: string; platform: VoicePlatform; migrated: false }
	| { ok: false; why: "no-platform" | "other-platform" | "gone" | "unknown"; message: string };

/** Ids older builds saved for voices no platform has: the clip's own «clone», a service's voice, ElevenLabs through fal. */
export const isLegacyVoice = (id: string | undefined | null): boolean => !id || id === "clone" || id.startsWith("svc:") || id.startsWith("fal-el:");

const RETIRED_PRESET_NAMES = new Set("Alicia Aria Roger Sarah Laura Charlie George Callum River Liam Charlotte Alice Matilda Will Jessica Eric Chris Brian Daniel Lily Bill Adam Bella Harry Wyatt Sawyer Baxter Caleb Finley Eldrin Kaelen Jade Elara Lawrence Florence Maisie Elowen Darian Talia Warren Eddie Determined_Man Friendly_Person Patient_Man Casual_Guy Deep_Voice_Man Elegant_Man Young_Knight Decent_Boy Lively_Girl Calm_Woman Exuberant_Girl Wise_Woman Inspirational_girl Sweet_Girl_2 Lovely_Girl Imposing_Manner Abbess".split(" "));

/** A voice as a person reads it in a sentence: the list's name for a ready voice, else the id without its prefix. */
const sayVoice = (id: string): string => platformOfVoice(id)?.voices.find((v) => v.id === id)?.name ?? id.replace(/^(mm|el|trend|local):/, "");

const offeredPlatforms = (modelId?: string) => {
	const current = platformOf(modelId);
	return current ? [current] : VOICE_PLATFORMS;
};

export const VOICE_REFUSALS = {
	noPlatform: (model: string, currentModelId?: string) => `${model} makes no voices. Choose a voice model: ${offeredPlatforms(currentModelId).map((platform) => platform.title).join(", ")}.`,
	otherPlatform: (voice: string, theirs: string, ours: string) => `«${voice}» is a ${theirs} voice. Switch the voice model to ${theirs}, or choose a ${ours} voice.`,
	otherPlatformAdd: (voice: string, theirs: string, ours: string) => `«${voice}» is a ${theirs} voice. Switch the voice model to ${theirs}, or add the voice again for ${ours}.`,
	gone: () => "This voice is no longer on this Mac. Choose another voice.",
	unknown: (voice: string, ours: string) => `${ours} has no voice «${voice}». Choose a voice from its list.`,
	untrained: (voice: string) => `«${voice}» has no trained voice. Add the voice again.`,
	language: (model: string, language: string) => `${model} has no ${language} language. Choose another language or another voice model.`,
	noModel: (id: string, currentModelId?: string) => `There is no voice model «${id}». Choose one of: ${offeredPlatforms(currentModelId).flatMap((platform) => platform.models).join(", ")}.`,
	noCloning: (platform: string) => `${platform} has no voice cloning. To add your voice, choose a voice model that has it.`,
	confirmPrice: (platform: string, price: string) => `Cloning a voice on ${platform} costs ${price}, once per voice. Confirm the price to go on.`,
	priceChanged: (platform: string, price: string) => `Cloning a voice on ${platform} now costs ${price}. Check the price and press the button again.`,
};

/**
 * The verdict on a voice id under a speech model. `own`: the saved voice behind a `local:` id (null: none with that id).
 * `looks`: whether the id names a real trending look (`trend:<id>`); the caller knows the looks.
 */
export function judgeVoice(voiceId: string | undefined | null, model: Pick<FalModel, "id" | "title">, o: { own?: OwnVoice | null; look?: boolean } = {}): VoiceVerdict {
	const platform = platformOf(model.id);
	if (!platform) return { ok: false, why: "no-platform", message: VOICE_REFUSALS.noPlatform(model.title) };
	const first = platform.voices[0];
	const migrateRetired = platform.id !== "wavespeed-qwen";
	if (!voiceId || (migrateRetired && isLegacyVoice(voiceId))) return { ok: true, kind: "ready", id: first.id, voice: first.voice, name: first.name, platform, migrated: true };
	const id = String(voiceId);
	const ready = readyVoiceOn(platform, id);
	if (ready) return { ok: true, kind: "ready", id: ready.id, voice: ready.voice, name: ready.name, platform, migrated: ready.id !== id };
	if (migrateRetired && RETIRED_PRESET_NAMES.has(id)) return { ok: true, kind: "ready", id: first.id, voice: first.voice, name: first.name, platform, migrated: true };
	if (id.startsWith("local:")) {
		if (!o.own) return { ok: false, why: "gone", message: VOICE_REFUSALS.gone() };
		if (!sharesVoices(o.own.platform, platform.id)) {
			const theirs = platformById(o.own.platform)?.title ?? o.own.platform;
			return { ok: false, why: "other-platform", message: (platform.clone ? VOICE_REFUSALS.otherPlatformAdd : VOICE_REFUSALS.otherPlatform)(o.own.name, theirs, platform.title) };
		}
		return { ok: true, kind: "mine", id, platform, migrated: false };
	}
	if (id.startsWith("trend:")) {
		if (!o.look) return { ok: false, why: "unknown", message: VOICE_REFUSALS.unknown(sayVoice(id), platform.title) };
		if (!platform.looks) {
			const theirs = VOICE_PLATFORMS.find((p) => p.looks)?.title ?? "";
			return { ok: false, why: "other-platform", message: VOICE_REFUSALS.otherPlatform(sayVoice(id), theirs, platform.title) };
		}
		return { ok: true, kind: "look", id, platform, migrated: false };
	}
	const designed = voiceDesignInfo(id);
	if (designed) return { ok: true, kind: "ready", id, voice: id, name: designed.name, platform, migrated: false };
	const theirs = platformOfVoice(id);
	if (theirs) return { ok: false, why: "other-platform", message: VOICE_REFUSALS.otherPlatform(sayVoice(id), theirs.title, platform.title) };
	return { ok: false, why: "unknown", message: VOICE_REFUSALS.unknown(sayVoice(id), platform.title) };
}

/**
 * The voice a draft holds once the voice model is `modelId`: the same voice where it belongs to that model's platform,
 * else the model's first ready voice (the page's rule when the model changes, and for what older builds saved).
 * `saved`: «My voices» with their platforms; undefined while the list is not read yet (then a `local:` voice is left alone).
 */
export function voiceForModel(voiceId: string | undefined | null, modelId: string, saved?: Array<{ id: string; platform: VoicePlatformId }>): string {
	const platform = platformOf(modelId);
	const first = firstVoiceOf(modelId);
	if (!platform || isLegacyVoice(voiceId)) return first;
	const id = String(voiceId);
	// the user's own sound (a file, the audio under the clip, a Media file) is not a voice of any model
	if (id === "file" || id === "timeline" || id.startsWith("media:")) return id;
	if (id.startsWith("local:")) {
		if (!saved) return id;
		return saved.some((v) => v.id === id && sharesVoices(v.platform, platform.id)) ? id : first;
	}
	if (id.startsWith("trend:")) return platform.looks ? id : first;
	if (voiceDesignInfo(id)) return id;
	return readyVoiceOn(platform, id)?.id ?? first;
}
