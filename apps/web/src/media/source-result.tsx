// A generator's result taken into Media once (the result's card itself is generate/components/gen-card.tsx, one for
// every generator).
import { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";

const taken = new Map<string, Promise<MediaAsset>>();

/** Imports a source result into Media once; the same asset afterwards, unless it was removed from Media. */
export async function takeOnce(key: string, load: () => Promise<MediaAsset>): Promise<MediaAsset> {
	const pending = taken.get(key);
	if (pending) {
		const known = await pending.catch(() => null);
		if (known && EditorCore.getInstance().media.getAssets().some((a) => a.id === known.id)) return known;
	}
	const run = load();
	taken.set(key, run);
	return run;
}
