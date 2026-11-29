// «Пример по первому ▶» (the coordinator, 28.11): a voice with no recording in the app and no public preview of its
// service (MiniMax's voices, ElevenLabs' non-premade presets, any voice added later) gets its sample on the first ▶: one
// short fixed line through the voice's own service on the user's key (the price is on the ▶ before the press), kept on
// this Mac for every project (Mac: <studio home>/voice-made-samples; browser edition: the page's Cache storage) and
// played. Every later press plays the kept file: nothing is paid again. Nothing lands in Media or on the timeline.
import { create } from "zustand";
import { followJob } from "@/studio/client/api";
import { platformOf, speechUsd, WS_SPEECH_MODELS } from "@/wavespeed/voice-platforms";

/** The fixed line a made sample says, in the interface's language. */
export const SAMPLE_LINE: Record<"en" | "ru", string> = { en: "Hi! This is how my voice sounds.", ru: "Привет! Вот так звучит мой голос." };

/** The URL a made sample plays from (GET serves the kept file; POST keeps one). */
// keyed by the voice model too: one service's sample never plays for another's voice of the same name (the owner, 28.11)
export const sampleKey = (voiceId: string, modelId: string) => `${modelId}|${voiceId}`;
export const madeSampleUrl = (voiceId: string, modelId = "") => `/api/voice-sample/${encodeURIComponent(`made:${modelId ? sampleKey(voiceId, modelId) : voiceId}`)}`;

/** What the first ▶ costs on this speech model (null: not a per-character service — the own card, paid by its minutes). */
export function samplePrice(modelId: string, lang: "en" | "ru"): number | null {
	const m = WS_SPEECH_MODELS.find((x) => x.id === modelId);
	return m ? speechUsd(m, SAMPLE_LINE[lang].length) : null;
}

interface KeptState {
	ids: Set<string>;
	making: Set<string>;
	loaded: boolean;
}
export const useKeptSamples = create<KeptState>(() => ({ ids: new Set(), making: new Set(), loaded: false }));

/** The voices whose made sample is kept on this Mac (read once). */
export function loadKeptSamples() {
	if (useKeptSamples.getState().loaded) return;
	useKeptSamples.setState({ loaded: true });
	void fetch("/api/voice-sample/kept", { headers: { "X-Studio": "1" } })
		.then((r) => (r.ok ? (r.json() as Promise<{ ids?: string[] }>) : { ids: [] }))
		.then((d) => useKeptSamples.setState((s) => ({ ids: new Set([...s.ids, ...(d.ids ?? [])]) })))
		.catch(() => useKeptSamples.setState({ loaded: false }));
}

const busy = (id: string, on: boolean) =>
	useKeptSamples.setState((s) => {
		const making = new Set(s.making);
		if (on) making.add(id);
		else making.delete(id);
		return { making };
	});

/** Makes the voice's sample once (the paid line), keeps it, resolves with its URL. Throws the service's own words. */
export async function makeSample(voiceId: string, modelId: string, lang: "en" | "ru"): Promise<string> {
	const url = madeSampleUrl(voiceId, modelId);
	const key = sampleKey(voiceId, modelId);
	if (useKeptSamples.getState().ids.has(key)) return url;
	if (!platformOf(modelId)) throw new Error("This voice model makes no voices here.");
	busy(key, true);
	try {
		const res = await fetch("/api/studio/jobs/generate-voice", { method: "POST", headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: JSON.stringify({ text: SAMPLE_LINE[lang], speaker: voiceId, model: modelId, lang, ui: lang, sample: true }) });
		const start = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
		if (!res.ok || !start?.id) throw new Error(start?.error || "The sample wasn't made");
		const done = await followJob(start.id, () => {});
		if (done.status !== "done") throw new Error(done.error || "The sample wasn't made");
		const out = done.result as { fileId: string; free?: boolean };
		// the money-free voice spoke instead (no money / no key): not this voice — nothing kept
		if (out.free) throw new Error("The voice's service can't pay now: top it up to hear this voice.");
		const file = await fetch(`/api/studio/file/${out.fileId}`, { headers: { "X-Studio": "1" } });
		if (!file.ok) throw new Error("The sample wasn't made");
		const blob = await file.blob();
		const kept = await fetch(url, { method: "POST", headers: { "X-Studio": "1", "Content-Type": file.headers.get("Content-Type") ?? "audio/mp4" }, body: blob }).catch(() => null);
		// made and paid: it plays now even if keeping it failed (it is made again only on a later first ▶)
		if (!kept?.ok) return URL.createObjectURL(blob);
		useKeptSamples.setState((s) => ({ ids: new Set([...s.ids, key]) }));
		return url;
	} finally {
		busy(key, false);
	}
}
