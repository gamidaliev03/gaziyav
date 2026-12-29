import { getSourceSpanAtClipTime } from "@/retime";
import { isRetimableElement } from "@/timeline/element-utils";
import type { TimelineElement, TScene } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";

/**
 * Where the timeline's clips end in the file (seconds): the new file must be at least this long. A clip that never
 * remembered its file's length is measured by what it plays, speed included (a 2× clip of 5 s plays 10 s of the file).
 */
export function usedSeconds(element: TimelineElement): number {
	const e = element as TimelineElement & { trimStart: number; trimEnd: number; sourceDuration?: number };
	const retime = isRetimableElement(element) ? element.retime : undefined;
	const end = e.sourceDuration != null ? e.sourceDuration - e.trimEnd : e.trimStart + getSourceSpanAtClipTime({ clipTime: e.duration, retime, duration: e.duration });
	return end / TICKS_PER_SECOND;
}

/** Actual required source endpoints across all saved scenes. Offline
 * metadata can be missing, while the edit still identifies its used range.
 * A reversed clip plays its own reversed media file; its stored trims and
 * retime describe that derivative, not its separate original association. */
export function usedSourceEndsByMediaId(scenes: readonly TScene[]): Map<string, number> {
	const ends = new Map<string, number>();
	for (const scene of scenes) {
		for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
			for (const element of track.elements as TimelineElement[]) {
				if (!isRetimableElement(element) || !("mediaId" in element) || !element.mediaId ||
					(element as { sourceType?: string }).sourceType === "library") continue;
				const end = usedSeconds(element);
				if (Number.isFinite(end) && end > 0) ends.set(element.mediaId, Math.max(ends.get(element.mediaId) ?? 0, end));
			}
		}
	}
	return ends;
}
