// Found web pictures dropped together (WISHES 112): the pictures after the first one placed right after it.
import { InsertElementCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { buildLandingElement } from "@/media/source-marks";
import type { MediaAsset } from "@/media/types";
import type { CreateTimelineElement, TimelineElement } from "@/timeline";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { placeAssetsInRow } from "@/timeline/placement/row-place";
import { mediaTime } from "@/wasm";

/**
 * After the timeline placed `first` where it was dropped: the others one after another right after it. On the main
 * track they go into the row there (the clips after move along, as several Media tiles dropped do); on a layer after
 * it on the same track while there is room, else on a free track at that time.
 */
export function placeRestAfter(editor: EditorCore, first: MediaAsset, rest: readonly MediaAsset[]): void {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks || rest.length === 0) return;
	const all = [tracks.main, ...tracks.overlay, ...tracks.audio];
	let found: { track: (typeof all)[number]; element: TimelineElement } | null = null;
	for (const track of all) {
		for (const element of track.elements as TimelineElement[]) {
			if ((element as { mediaId?: string }).mediaId === first.id) found = { track, element };
		}
	}
	if (!found) return;
	const end = found.element.startTime + found.element.duration;
	if (found.track.id === tracks.main.id) {
		placeAssetsInRow({ editor, assets: rest, at: mediaTime({ ticks: end }) });
		return;
	}
	let cursor: number = end;
	for (const asset of rest) {
		const startTime = mediaTime({ ticks: cursor });
		const element = buildLandingElement({ asset, startTime, tracks }) as CreateTimelineElement;
		const duration: number = element.duration ?? 0;
		const fits = canPlaceTimeSpansOnTrack({ track: found.track, timeSpans: [{ startTime, duration: mediaTime({ ticks: duration }) }] });
		editor.command.execute({
			command: new InsertElementCommand({ element, placement: fits ? { mode: "explicit", trackId: found.track.id } : { mode: "auto" } }),
		});
		cursor += duration;
	}
}
