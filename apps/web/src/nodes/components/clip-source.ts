// «From the timeline»: the selected clip as a node's source — its own piece of the file (trimStart, and the length the
// clip plays: duration × its speed), or a text clip's words. What a kind takes: Video a video clip, Picture a picture
// clip, Audio a sound or a video's own sound, Text a text clip.
import type { EditorCore } from "@/core";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { mediaTimeToSeconds, type MediaTime } from "@/wasm";
import type { NodeKind, SourceRef } from "../model";

type ClipType = "video" | "image" | "audio" | "text";

const sec = (t: MediaTime | undefined) => (t == null ? 0 : mediaTimeToSeconds({ time: t }));
const round = (v: number) => Math.round(v * 1000) / 1000;

/** Which clip types a kind takes from the timeline. */
export const CLIP_TYPES: Partial<Record<NodeKind, readonly ClipType[]>> = {
	text: ["text"],
	audio: ["audio", "video"],
	picture: ["image"],
	video: ["video"],
};

/** A clip as a node's source: pure, so the retime rule is tested. */
export function clipSource(element: TimelineElement, trackId: string, kind: NodeKind): Extract<SourceRef, { from: "clip" }> | null {
	const types = CLIP_TYPES[kind];
	const type = element.type as ClipType;
	if (!types?.includes(type)) return null;
	if (type === "text") {
		const words = String((element.params as Record<string, unknown> | undefined)?.content ?? "");
		return { from: "clip", elementId: element.id, trackId, mediaId: "", name: element.name || words.slice(0, 30), type, text: words };
	}
	const mediaId = (element as { mediaId?: unknown }).mediaId;
	if (typeof mediaId !== "string" || !mediaId) return null;
	const ref: Extract<SourceRef, { from: "clip" }> = { from: "clip", elementId: element.id, trackId, mediaId, name: element.name, type };
	if (type !== "image") {
		const duration = sec(element.duration);
		const retime = "retime" in element ? element.retime : undefined;
		const length = getSourceTimeAtClipTime({ clipTime: duration, duration, retime });
		if (length > 0) ref.trim = { from: round(sec(element.trimStart)), length: round(length) };
	}
	return ref;
}

/** The first selected clip this kind can take, or null (nothing selected, or nothing of that type). */
export function selectedClipFor(editor: EditorCore, kind: NodeKind): Extract<SourceRef, { from: "clip" }> | null {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return null;
	const picked = new Set(editor.selection.getSelectedElements().map((s) => s.elementId));
	if (!picked.size) return null;
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio] as TimelineTrack[]) {
		for (const element of track.elements as TimelineElement[]) {
			if (!picked.has(element.id)) continue;
			const ref = clipSource(element, track.id, kind);
			if (ref) return ref;
		}
	}
	return null;
}
