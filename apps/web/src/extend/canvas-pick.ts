// What the clip's right-click menu hands to the node canvas: the Media item and the clip's own piece of its
// file. The piece matters: a trimmed or sped-up clip must not be handed over whole (the node then runs on the whole
// source instead of the fragment the user pointed at).
import { clipSource } from "@/nodes/components/clip-source";
import type { PickItem } from "@/nodes/recipes";
import type { TimelineElement } from "@/timeline";

/** The choice the menu builds for the canvas: the item, and the clip's piece of its file (its trim and its speed). */
export function canvasPickFor(
	element: TimelineElement,
	trackId: string,
	asset: { id: string; name: string; type: string },
): PickItem {
	const piece = clipSource(element, trackId, element.type === "video" ? "video" : "picture");
	return {
		mediaId: asset.id,
		type: asset.type as "image" | "video",
		name: asset.name,
		clip: {
			elementId: element.id,
			trackId,
			...(piece?.trim && { trim: piece.trim }),
		},
	};
}
