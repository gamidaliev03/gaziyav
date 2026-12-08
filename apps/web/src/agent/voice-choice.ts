// The chat's voices: Claude gets exactly the voices the app's picker offers under a speech model — the ready voices of the
// model's platform (wavespeed/voice-platforms.ts), the looks where the platform has them, and the voices the user added
// for that platform — and a voice it names is judged by the very rule the server judges it by (wavespeed/voice-rules.ts):
// a voice of another platform, an unknown name or a voice that is gone is refused in the same sentence, never spoken in a
// stand-in voice (the owner's Vietnamese voice-over, 21.11: a name typed from memory was taken silently and spoken by
// another voice). No voice of another platform is listed, none switches the model by itself: a call that wants another
// platform's voice names that platform's model for itself (`model`).
import type { FalModel } from "@/fal/models";
import { LANGS, type Lang, languagesOf } from "@/fal/model-voices";
import { studioApi } from "@/studio/client/api";
import { useStudioStore } from "@/studio/client/studio-store";
import { TREND_VOICES } from "@/trending/voices";
import { isPlatformId, platformOf, platformOfVoice, sharesVoices, type VoicePlatform, type VoicePlatformId, VOICE_PLATFORMS } from "@/wavespeed/voice-platforms";
import { isLegacyVoice, judgeVoice } from "@/wavespeed/voice-rules";

export interface VoiceChoice {
	/** What generate {kind:"voice", speaker} takes (the picker's card id). */
	id: string;
	name: string;
	kind: "ready" | "look" | "mine";
	note?: string;
}

/** A language by ISO code, English or Russian name, or MiniMax's boost name («vi», «Vietnamese», «вьетнамский»). */
export function langOf(word: unknown): Lang | undefined {
	const w = String(word ?? "").trim().toLowerCase();
	if (!w || w === "auto") return undefined;
	return LANGS.find((l) => l.code === w || l.en.toLowerCase() === w || l.ru.toLowerCase() === w || l.boost.toLowerCase() === w) ?? LANGS.find((l) => w.length > 3 && (l.en.toLowerCase().startsWith(w.slice(0, 5)) || l.ru.toLowerCase().startsWith(w.slice(0, 5))));
}

type Saved = { id: string; name: string; platform: VoicePlatformId };
/** «My voices» as the page's server state lists them (a record of an older build without a platform is a Qwen voice). */
const savedVoices = (): Saved[] => (useStudioStore.getState().server?.voices ?? []).map((v) => ({ id: v.id, name: v.name, platform: isPlatformId(v.platform) ? v.platform : "qwen" }));

/** «My voices» are read once when a call comes before any voice list was opened in the app. */
export async function ensureSavedVoices(): Promise<void> {
	if (useStudioStore.getState().server) return;
	await studioApi
		.state()
		.then((s) => useStudioStore.getState().setServer(s))
		.catch(() => {});
}

/** Voice Changer uses local reference audio, regardless of the cloud model selected for text-to-speech. */
export async function speechToSpeechVoices(query: string): Promise<string> {
	await ensureSavedVoices();
	const server = useStudioStore.getState().server;
	if (!server) throw new Error("The local voice library is unavailable. Open the desktop editor and retry.");
	const search = query.trim().toLowerCase();
	const voices = server.voices.map((v) => ({ id: `my:${v.id}`, name: v.name }));
	const hits = voices.filter((v) => `${v.name} ${v.id}`.toLowerCase().includes(search));
	if (!voices.length) return "No saved voices yet. In Audio → Voice changer choose Add voice and save a reference recording.";
	if (!hits.length) return "No saved voice matches that name. Leave query empty to list saved voices.";
	const limit = 60;
	const more = hits.length > limit ? " More matches are available. Narrow the query by name." : "";
	return `Saved voices for speech-to-speech on this Mac: ${JSON.stringify(hits.slice(0, limit))}.${more} Use edit {ops:[{op:"ai_effect", id:"<clip id>", kind:"voice_changer", params:{voice:"<listed id>"}}]}.`;
}

const readyOf = (platform: VoicePlatform): VoiceChoice[] => platform.voices.map((v) => ({ id: v.id, name: v.name, kind: "ready", ...(v.tone ? { note: v.tone } : {}) }));

/** Every voice the picker offers under this speech model: the voices added for its platform, its looks, its ready voices. */
export function voiceChoices(model: Pick<FalModel, "id">): VoiceChoice[] {
	const platform = platformOf(model.id);
	if (!platform) return [];
	return [
		...savedVoices().filter((v) => sharesVoices(v.platform, platform.id)).map((v): VoiceChoice => ({ id: v.id, name: v.name, kind: "mine", note: "my voice" })),
		...readyOf(platform),
	];
}

/** The first ready voice of a model (what a call without a speaker speaks with). */
export const firstChoice = (model: Pick<FalModel, "id">): VoiceChoice | undefined => voiceChoices(model).find((v) => v.kind === "ready");

/** Whether the model speaks that language: by its own language list, or any language where it has no language field (ElevenLabs). */
export const speaks = (lang: Lang, model: Pick<FalModel, "id">): boolean => {
	const langs = languagesOf(model.id);
	return !langs.length ? !!platformOf(model.id) : langs.some((l) => l.code === lang.code);
};

const norm = (s: string) => s.toLowerCase().replace(/^(mm:|el:|trend:|local:)/, "").replace(/[\s_-]+/g, "");
/** Edit distance, for «the nearest real names». */
function distance(a: string, b: string): number {
	const d = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let prev = d[0];
		d[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const tmp = d[j];
			d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = tmp;
		}
	}
	return d[b.length];
}

/** The voice a name means in a list: the card id, a model's own id without the prefix (Calm_Woman, Roger), or a name. */
export function findVoice(list: VoiceChoice[], said: string): VoiceChoice | undefined {
	const s = said.trim();
	const n = norm(s);
	return list.find((v) => v.id === s) ?? list.find((v) => v.id.slice(v.id.indexOf(":") + 1) === s) ?? list.find((v) => norm(v.id) === n) ?? list.find((v) => norm(v.name) === n);
}

/** The nearest real voices to a name that isn't one. */
export function nearest(list: VoiceChoice[], said: string, n = 6): VoiceChoice[] {
	const s = norm(said);
	const scored = list.map((v) => ({ v, d: Math.min(distance(s, norm(v.id)), distance(s, norm(v.name))) / Math.max(4, s.length) }));
	const near = scored.filter((x) => x.d < 0.5).sort((a, b) => a.d - b.d).map((x) => x.v);
	return [...new Set([...near, ...list.filter((v) => v.kind === "ready").slice(0, 4)])].slice(0, n);
}

export const line = (v: VoiceChoice) => `${v.id}${v.name !== v.id || v.note ? ` (${[v.name !== v.id ? v.name : "", v.note ?? ""].filter(Boolean).join(", ")})` : ""}`;

/**
 * The voice a call names, under a speech model: the choice, or the refusal — the server's own sentence
 * (wavespeed/voice-rules.ts), with what Claude passes instead: the model of that voice's platform for this call, or the
 * nearest voices of this one. An empty name, or what older builds saved, is the model's first ready voice.
 */
export function chooseVoice(said: string, model: Pick<FalModel, "id" | "title">): { choice: VoiceChoice } | { error: string } {
	const list = voiceChoices(model);
	if (isLegacyVoice(said.trim())) {
		const first = judgeVoice(undefined, model);
		return first.ok ? { choice: { id: first.id, name: first.kind === "ready" ? first.name : first.id, kind: "ready" } } : { error: first.message };
	}
	const hit = findVoice(list, said);
	if (hit) return { choice: hit };
	// the same name in another platform's lists (a ready voice, or one of My voices made for it): the id the rule judges
	const elsewhere = VOICE_PLATFORMS.filter((p) => p.id !== platformOf(model.id)?.id).flatMap((p) => [...readyOf(p), ...savedVoices().filter((v) => v.platform === p.id && !sharesVoices(v.platform, platformOf(model.id)?.id)).map((v): VoiceChoice => ({ id: v.id, name: v.name, kind: "mine" }))]);
	const other = findVoice(elsewhere, said);
	const id = other?.id ?? said.trim();
	const own = savedVoices().find((v) => v.id === id);
	const verdict = judgeVoice(id, model, { own: own ? { name: own.name, platform: own.platform } : null, look: id.startsWith("trend:") && TREND_VOICES.some((v) => `trend:${v.id}` === id) });
	if (verdict.ok) return { choice: { id: verdict.id, name: verdict.kind === "ready" ? verdict.name : id, kind: verdict.kind } };
	const theirs = own ? VOICE_PLATFORMS.find((p) => p.id === own.platform) : (platformOfVoice(id) ?? (id.startsWith("trend:") ? VOICE_PLATFORMS.find((p) => p.looks) : undefined));
	if (verdict.why === "other-platform" && theirs) return { error: `${verdict.message} For this call only: model:"${theirs.models[0]}".` };
	if (verdict.why === "unknown") return { error: `${verdict.message} Nearest: ${nearest(list, said).map(line).join(" · ")}. All of them: find_content {kind:"voice"}.` };
	return { error: verdict.message };
}

/** find_content {kind:"voice", query}: the voices of the chosen speech model (by gender / name words), and its languages. */
export async function voiceListing(query: string, chosen: FalModel, saved: Array<{ name: string; speaker: string }>, others0?: FalModel[]): Promise<string> {
	await ensureSavedVoices();
	const platform = platformOf(chosen.id);
	if (!platform) {
		const none = judgeVoice(undefined, chosen);
		return none.ok ? "" : none.message;
	}
	const list = voiceChoices(chosen);
	const words = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
	const lang = words.map(langOf).find(Boolean);
	const rest = words.filter((w) => !langOf(w));
	const gender = rest.find((w) => /^(wom|fem|girl|lady|жен|дев)/.test(w)) ? /woman|girl|lady|female/i : rest.find((w) => /^(man|male|guy|boy|муж|пар)/.test(w)) ? /\bman\b|guy|boy|\bmale/i : null;
	const other = rest.filter((w) => !/^(wom|fem|girl|lady|жен|дев|man|male|guy|boy|муж|пар|voice|голос)/.test(w));
	const langs = languagesOf(chosen.id);
	const head = `Speech model in use: ${chosen.title} (${chosen.id}), a ${platform.title} model — ${langs.length ? `speaks ${langs.map((l) => l.code).join(", ")}` : "reads the language from the text (no language field)"}. Only ${platform.title} voices speak on it.`;
	const alternatives = (others0 ?? []).filter((model) => model.api === chosen.api && model.id !== chosen.id && platformOf(model.id));
	const how = `generate {kind:"voice", text, speaker:"<id>"${langs.length ? ', language:"<code>"' : ""}}.${alternatives.length ? " Other voice models: " + alternatives.map((model) => model.title + " (" + model.id + ")").join(", ") + "." : ""}`;
	if (lang && !speaks(lang, chosen)) {
		// never a dead end: the models of the Voice service that speak it, with their voices (a call without model:
		// and without a speaker goes to the first of them by itself)
		const able = alternatives.filter((m) => speaks(lang, m));
		if (!able.length) return `${head}\n${chosen.title} has no ${lang.en} language, and no other voice model here speaks it. ${how}`;
		const m = able[0];
		const voices = voiceChoices(m).filter((v) => v.kind === "ready");
		return `${head}\n${chosen.title} has no ${lang.en} language. ${lang.en} (${lang.code}) speaks on ${able.map((x) => `${x.title} (${x.id})`).slice(0, 3).join(", ")}: generate {kind:"voice", text, language:"${lang.code}"} goes there by itself; with a voice: model:"${m.id}", speaker one of: ${voices.slice(0, 60).map(line).join(" · ")}.`;
	}
	let hits = list;
	if (gender) hits = hits.filter((v) => gender.test(`${v.id} ${v.name} ${v.note ?? ""}`));
	if (other.length) hits = hits.filter((v) => other.some((w) => `${v.id} ${v.name} ${v.note ?? ""}`.toLowerCase().includes(w)));
	if (!hits.length) return `${head}\nNo voice for «${query}». ${how}`;
	return `${head}\n${lang ? `${lang.en} (${lang.code}), any of: ` : ""}${hits.slice(0, 60).map(line).join(" · ")}${hits.length > 60 ? ` · … ${hits.length - 60} more (add a word: woman, man, a name)` : ""}${saved.length ? `\nSaved names: ${saved.map((v) => `${v.name}=${v.speaker}`).join(", ")}` : ""}\n${how}`;
}
