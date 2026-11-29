// ElevenLabs' own preview of a preset voice (the checker, 28.11: «каждый голос можно послушать до выбора»): ElevenLabs
// publishes a short official recording of each of its premade voices (GET api.elevenlabs.io/v1/voices, no key: each
// voice's preview_url). 21 of the 41 names WaveSpeed offers are premade voices; the other 20 and MiniMax's system voices
// have no public preview. The list is read once per run; the recording itself is fetched when ▶ is pressed.

/** The preset names (voice-platforms.ts ELEVEN_PRESETS) that have ElevenLabs' own preview. */
export const ELEVEN_WITH_PREVIEW = new Set(["Roger", "Sarah", "Laura", "Charlie", "George", "Callum", "River", "Liam", "Alice", "Matilda", "Will", "Jessica", "Eric", "Chris", "Brian", "Daniel", "Lily", "Bill", "Adam", "Bella", "Harry"]);

let list: Promise<Map<string, string>> | null = null;

function previews(): Promise<Map<string, string>> {
	list ??= fetch("https://api.elevenlabs.io/v1/voices", { signal: AbortSignal.timeout(15000) })
		.then((r) => (r.ok ? (r.json() as Promise<{ voices?: Array<{ name?: string; category?: string; preview_url?: string | null }> }>) : Promise.reject(new Error(String(r.status)))))
		.then((d) => {
			const m = new Map<string, string>();
			for (const v of d.voices ?? []) {
				// «Roger - Laid-Back, Casual, Resonant» → Roger
				const first = String(v.name ?? "").split(" - ")[0].trim().split(/\s+/)[0];
				if (first && v.preview_url && v.category === "premade" && !m.has(first)) m.set(first, v.preview_url);
			}
			return m;
		})
		.catch((e) => {
			list = null;
			throw e;
		});
	return list;
}

/** The recording of an ElevenLabs preset voice, or null when it has none (or ElevenLabs can't be reached). */
export async function elevenPreview(name: string): Promise<Blob | null> {
	if (!ELEVEN_WITH_PREVIEW.has(name)) return null;
	const url = (await previews().catch(() => null))?.get(name);
	if (!url) return null;
	const r = await fetch(url, { signal: AbortSignal.timeout(20000) }).catch(() => null);
	if (!r?.ok) return null;
	const b = await r.blob();
	return b.size > 1000 ? new Blob([b], { type: "audio/mpeg" }) : null;
}
