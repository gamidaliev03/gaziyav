// «Compact» in the Export window: the asked size is kept as megabytes per hour of film, so the next film of another
// length opens at the same density (an interview: 100 MB an hour). Off: nothing kept. Browser storage only (a
// convenience: a private window simply opens on the window's other choices).
const KEY = "gaziyav.export.compact-mb-per-hour";

export function readCompactPref(
	storage: Storage | undefined = globalThis.localStorage,
): number | null {
	try {
		const value = Number(storage?.getItem(KEY));
		return Number.isFinite(value) && value > 0 && value <= 1_000_000
			? value
			: null;
	} catch {
		return null;
	}
}

export function writeCompactPref(
	mbPerHour: number | null,
	storage: Storage | undefined = globalThis.localStorage,
) {
	try {
		if (mbPerHour == null) storage?.removeItem(KEY);
		else storage?.setItem(KEY, String(mbPerHour));
	} catch {}
}
