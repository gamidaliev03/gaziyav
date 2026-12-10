// «Субтитры из речи» on a Media file that is not (or not only) on the timeline (the coordinator, 28.11: nothing «for
// later»): the app's own recognizer hears the file once; the subtitles are KEPT WITH THE FILE (by its Media id, on
// this Mac) and become captions under every placement of it — the ones on the timeline now, and each one dropped later —
// shifted by its trim and speed, tagged with the clip (caption.source), so they follow the clip (timeline/linkage.ts).
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { EditorCore } from "@/core";
import { scopedStorageKey } from "@/demo/flag";
import type { MediaAsset } from "@/media/types";
import { insertCaptionChunksAsTextTrack } from "@/subtitles/insert";
import { transcribeWords } from "@/transcribe/client";
import { wordsToCaptionChunks } from "@/transcribe/timeline";
import type { CaptionChunk } from "@/transcription/types";
import { TICKS_PER_SECOND } from "@/wasm";

export const MEDIA_CAPTIONS_STORAGE_KEY = scopedStorageKey("gaziyav.media-captions");

interface MediaCaptions {
	/** The file's subtitles, in seconds of the file. */
	byAsset: Record<string, CaptionChunk[]>;
	/** The clips that already got theirs (never twice; kept across launches). */
	done: Record<string, true>;
	/** Clips whose insertion succeeded and was confirmed (separates real placements from stale legacy flags). */
	verified?: Record<string, true>;
}

export const useMediaCaptions = create<MediaCaptions>()(
	persist((): MediaCaptions => ({ byAsset: {}, done: {}, verified: {} }), { name: MEDIA_CAPTIONS_STORAGE_KEY }),
);

type Placed = { id: string; mediaId: string; startTime: number; duration: number; trimStart: number; retime?: { rate?: number } };

/** In-memory reentrancy guard so overlapping timeline updates cannot double-insert for one clip. */
const pendingPlacements = new Set<string>();

function placements(editor: EditorCore): Placed[] {
	const t = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!t) return [];
	return [t.main, ...t.overlay, ...t.audio].flatMap((tr) => (tr.elements as unknown as Placed[]).filter((e) => typeof e.mediaId === "string"));
}

function hasLinkedCaptions(editor: EditorCore, elementId: string): boolean {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return false;
	return tracks.overlay.some(
		(track) =>
			track.type === "text" &&
			track.elements.some((el) => el.params?.["caption.source"] === elementId),
	);
}

/** The file's subtitles under one clip of it: only what the clip plays, at the clip's time. */
function captionsFor(chunks: CaptionChunk[], el: Placed): CaptionChunk[] {
	const rate = el.retime?.rate && el.retime.rate > 0 ? el.retime.rate : 1;
	const from = el.trimStart / TICKS_PER_SECOND;
	const to = from + (el.duration / TICKS_PER_SECOND) * rate;
	const at = el.startTime / TICKS_PER_SECOND;
	const map = (s: number) => at + (s - from) / rate;
	return chunks
		.filter((c) => c.startTime + c.duration > from + 0.01 && c.startTime < to - 0.01)
		.map((c) => {
			const s = Math.max(c.startTime, from);
			const e = Math.min(c.startTime + c.duration, to);
			return { ...c, startTime: map(s), duration: Math.max(0.05, (e - s) / rate), ...(c.words ? { words: c.words.filter((w) => w.startTime >= from && w.startTime < to).map((w) => ({ ...w, startTime: map(w.startTime), endTime: map(Math.min(w.endTime, to)) })) } : {}) };
		});
}

export type CaptionInsertFn = (args: {
	editor: EditorCore;
	captions: CaptionChunk[];
	source: string;
}) => string | boolean | null | undefined;

/** Puts the kept subtitles under every placement that has none yet. Returns how many clips got them. */
export function placeMediaCaptions(
	editor = EditorCore.getInstance(),
	options?: { insert?: CaptionInsertFn },
): number {
	const insertFn: CaptionInsertFn = options?.insert ?? insertCaptionChunksAsTextTrack;
	let n = 0;
	for (const el of placements(editor)) {
		const state = useMediaCaptions.getState();
		const chunks = state.byAsset[el.mediaId];
		if (!chunks?.length || pendingPlacements.has(el.id)) continue;

		if (state.done[el.id]) {
			if (state.verified?.[el.id]) continue;
			if (hasLinkedCaptions(editor, el.id)) {
				useMediaCaptions.setState((s) => ({
					verified: { ...(s.verified ?? {}), [el.id]: true },
				}));
				continue;
			}
			// Stale legacy completion mark with no linked captions: clear it and re-evaluate.
			useMediaCaptions.setState((s) => {
				const nextDone = { ...s.done };
				delete nextDone[el.id];
				return { done: nextDone };
			});
		}

		const caps = captionsFor(chunks, el);
		if (!caps.length) continue;

		pendingPlacements.add(el.id);
		let inserted: string | boolean | null | undefined = null;
		try {
			inserted = insertFn({ editor, captions: caps, source: el.id });
		} catch {
			inserted = null;
		} finally {
			pendingPlacements.delete(el.id);
		}
		if (!inserted) continue;

		useMediaCaptions.setState((s) => ({
			done: { ...s.done, [el.id]: true },
			verified: { ...(s.verified ?? {}), [el.id]: true },
		}));
		n++;
	}
	return n;
}

/** Hears the file, keeps its subtitles with it, puts them under its clips on the timeline. */
export async function subtitlesFromMediaFile(asset: MediaAsset, onStage?: (s: string) => void): Promise<{ placed: number }> {
	if (!asset.file) throw new Error("This file is not available any more. Import it again.");
	const heard = await transcribeWords({ media: asset.file, name: asset.name, onProgress: (s) => onStage?.(s) });
	if (!heard.words.length) throw new Error("No speech found in this clip — pick a clip where the person talks.");
	const chunks = wordsToCaptionChunks(heard.words);
	useMediaCaptions.setState((s) => ({ byAsset: { ...s.byAsset, [asset.id]: chunks } }));
	watch();
	return { placed: placeMediaCaptions() };
}

let watching = false;
/** Each new placement of a file with kept subtitles gets them (once). */
export function watch() {
	if (watching || typeof window === "undefined") return;
	watching = true;
	const editor = EditorCore.getInstance();
	let queued = false;
	editor.timeline.subscribe(() => {
		if (queued || !Object.keys(useMediaCaptions.getState().byAsset).length) return;
		queued = true;
		// after the change that placed the clip (never inside it)
		setTimeout(() => {
			queued = false;
			placeMediaCaptions(editor);
		}, 0);
	});
}
