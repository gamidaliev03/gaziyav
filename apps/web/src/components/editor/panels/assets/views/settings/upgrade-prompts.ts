// When the project's frame rate or frame size goes above the clips', Project settings offers to fill the gap — no
// longer a toast that fires by itself (12 s, English only, gone before it was read), but quiet rows that stay while the
// gap is there and start nothing until pressed (neural/components/quality-offer.tsx, WISHES 98):
//   «N clips are smaller than the frame — Improve» opens Picture quality for those clips;
//   «N clips are below 60 fps — Smooth frames» turns on optical flow for them (smoothClips below).
import { EditorCore } from "@/core";
import { renderSmooth } from "@/motion/client";
import type { RetimeConfig, VideoElement } from "@/timeline";

/** Kept for the settings view's old call: the frame-rate row replaces the toast. Does nothing. */
export function offerSmoothForFps(_fps: number) {}

/** Kept for the settings view's old call: the resolution row replaces the toast. Does nothing. */
export function offerEnhanceForSize(_size: { width: number; height: number }) {}

/**
 * Smooth frames (optical flow) for these clips at the project's `fps`: each clip's speed settings get smooth + the frame
 * boost (one undo step per clip, as the Speed tab does), then the in-between frames are made on this Mac.
 */
export async function smoothClips(clips: ReadonlyArray<{ trackId: string; elementId: string; fps: number }>, fps: number) {
	const editor = EditorCore.getInstance();
	const done: string[] = [];
	for (const clip of clips) {
		const [found] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: clip.trackId, elementId: clip.elementId }] });
		const element = found?.element as VideoElement | undefined;
		if (element?.type !== "video" || !(clip.fps > 0)) continue;
		const retime: RetimeConfig = { ...(element.retime ?? { rate: 1, maintainPitch: true }), smooth: true, fpsBoost: fps / clip.fps };
		editor.timeline.updateElementRetime({ trackId: clip.trackId, elementId: clip.elementId, retime });
		done.push(clip.elementId);
	}
	for (const id of done) await renderSmooth(id);
}
