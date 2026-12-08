// What Media's search knows about an item (WISHES 111), gathered from what the project already holds — nothing is
// transcribed for a search: the words spoken in a clip come from the captions heard in it (`caption.source` on a
// caption names the clip it was heard in, src/subtitles/insert.ts), what a generated item was made from from the task
// that made it (while the app remembers it), a web picture's title on its site from its credit. Free of React.
import type { MediaSearchFields } from "@/search/media-search";
import { uniqueWords } from "@/search/media-search";
import type { Job } from "@/jobs/store";

/** What each completed or pending job calls its own asset. Legacy unscoped IDs still match by their unique asset ID. */
export function mediaJobText(jobs: readonly Pick<Job, "title" | "resume" | "place">[], projectId: string | undefined): Map<string, string> {
	const texts = new Map<string, string>();
	for (const job of jobs) {
		const media = job.place?.media;
		if (!media?.assetId || (media.projectId && media.projectId !== projectId)) continue;
		const input = job.resume?.input as { prompt?: unknown; text?: unknown } | undefined;
		const source = input?.prompt ?? input?.text ?? job.title;
		if (typeof source === "string" && source.trim()) texts.set(media.assetId, source);
	}
	return texts;
}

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
	const texts = new Map<string, string[]>();
	for (const scene of scenes) {
		const mediaOfElement = new Map<string, string>();
		const captions: Array<{ source: string; text: string }> = [];
		const t = scene.tracks;
		for (const track of [t.main, ...t.overlay, ...t.audio]) {
			for (const element of track.elements) {
				if (element.mediaId) mediaOfElement.set(element.id, element.mediaId);
				const source = element.params?.["caption.source"];
				const text = element.params?.content;
				if (element.type === "text" && typeof source === "string" && source && typeof text === "string" && text) captions.push({ source, text });
			}
		}
		for (const { source, text } of captions) {
			const media = mediaOfElement.get(source);
			if (!media) continue;
			const list = texts.get(media);
			if (list) list.push(text);
			else texts.set(media, [text]);
		}
	}
	return new Map([...texts].map(([media, list]) => [media, uniqueWords(list.join(" "))]));
}

interface AssetLike {
	id: string;
	name: string;
	type: string;
	duration?: number;
	origin?: "source" | "result";
	source?: { path: string };
	attribution?: { title: string; author?: string; license?: string };
	neural?: { effect: string; label: string };
	probe?: { codec: string | null; make: string | null; model: string | null; hdr: string | null; alpha: boolean };
}

/** One asset's search fields. `promptOf` gives what a generated item was made from, when the app still knows it. */
export function mediaFieldsOf(asset: AssetLike, spoken: ReadonlyMap<string, string>, promptOf?: (id: string) => string | undefined): MediaSearchFields {
	const prompt = promptOf?.(asset.id);
	const original = asset.source?.path.split(/[\\/]/).at(-1);
	const titles = [...new Set([asset.attribution?.title, original, asset.neural?.label].filter((word): word is string => !!word && word !== asset.name))];
	const tags = [asset.attribution?.author, asset.attribution?.license, asset.probe?.codec, asset.probe?.make, asset.probe?.model,
		asset.probe?.hdr && "HDR " + asset.probe.hdr, asset.probe?.alpha && "alpha transparent прозрачность",
		asset.neural?.effect.replace(/([a-z])([A-Z])/g, "$1 $2"),
	].filter((word): word is string => typeof word === "string" && word.length > 0);
	return {
		name: asset.name,
		kind: asset.type,
		...(asset.type !== "image" && asset.duration ? { seconds: asset.duration } : {}),
		...(asset.origin === "result" ? { generated: true } : {}),
		...(titles.length ? { titles } : {}),
		...(tags.length ? { tags } : {}),
		...(prompt && prompt !== asset.name ? { prompt } : {}),
		...(spoken.get(asset.id) ? { spoken: spoken.get(asset.id) } : {}),
	};
}
