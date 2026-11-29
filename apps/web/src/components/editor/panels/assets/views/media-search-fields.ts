// What Media's search knows about an item (WISHES 111), gathered from what the project already holds — nothing is
// transcribed for a search: the words spoken in a clip come from the captions heard in it (`caption.source` on a
// caption names the clip it was heard in, src/subtitles/insert.ts), what a generated item was made from from the task
// that made it (while the app remembers it), a web picture's title on its site from its credit. Free of React.
import type { MediaSearchFields } from "@/search/media-search";
import { uniqueWords } from "@/search/media-search";

interface ElementLike {
	id: string;
	type: string;
	mediaId?: string;
	params?: Record<string, unknown>;
}
interface TracksLike {
	main: { elements: readonly ElementLike[] };
	overlay: ReadonlyArray<{ elements: readonly ElementLike[] }>;
	audio: ReadonlyArray<{ elements: readonly ElementLike[] }>;
}

/** The words spoken in each media item, from the captions over its clips in every scene: media id → its words once. */
export function spokenByMedia(scenes: ReadonlyArray<{ tracks: TracksLike }>): Map<string, string> {
	const mediaOfElement = new Map<string, string>();
	const captions: Array<{ source: string; text: string }> = [];
	for (const scene of scenes) {
		const t = scene.tracks;
		for (const track of [t.main, ...t.overlay, ...t.audio]) {
			for (const element of track.elements) {
				if (element.mediaId) mediaOfElement.set(element.id, element.mediaId);
				const source = element.params?.["caption.source"];
				const text = element.params?.content;
				if (element.type === "text" && typeof source === "string" && source && typeof text === "string" && text) captions.push({ source, text });
			}
		}
	}
	const texts = new Map<string, string[]>();
	for (const { source, text } of captions) {
		const media = mediaOfElement.get(source);
		if (!media) continue;
		const list = texts.get(media);
		if (list) list.push(text);
		else texts.set(media, [text]);
	}
	return new Map([...texts].map(([media, list]) => [media, uniqueWords(list.join(" "))]));
}

interface AssetLike {
	id: string;
	name: string;
	type: string;
	duration?: number;
	origin?: "source" | "result";
	attribution?: { title: string };
}

/** One asset's search fields. `promptOf` gives what a generated item was made from, when the app still knows it. */
export function mediaFieldsOf(asset: AssetLike, spoken: ReadonlyMap<string, string>, promptOf?: (id: string) => string | undefined): MediaSearchFields {
	const prompt = promptOf?.(asset.id);
	const title = asset.attribution?.title;
	return {
		name: asset.name,
		kind: asset.type,
		...(asset.type !== "image" && asset.duration ? { seconds: asset.duration } : {}),
		...(asset.origin === "result" ? { generated: true } : {}),
		...(title && title !== asset.name ? { titles: [title] } : {}),
		...(prompt && prompt !== asset.name ? { prompt } : {}),
		...(spoken.get(asset.id) ? { spoken: spoken.get(asset.id) } : {}),
	};
}
