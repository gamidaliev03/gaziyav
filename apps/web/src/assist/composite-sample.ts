// A few small frames of a composite of the timeline, as pixels: what Auto color reads when there is no file to decode
// — the picture UNDER an adjustment layer (the tracks below it, without the layer: ./color-apply.ts tracksUnderLayer),
// or a compound clip alone on the canvas. Drawn by the editor's own renderer with decoders of its own, the way «Export
// still frame» and the cover picker draw theirs (export/still-frame.ts), so the preview's decoders are not disturbed;
// on an empty canvas, so that only what is really drawn counts (./color-math.ts pictureOnly).
import type { EditorCore } from "@/core";
import { CanvasRenderer, requestCompositorRedraw } from "@/services/renderer/canvas-renderer";
import { buildScene } from "@/services/renderer/scene-builder";
import { VideoCache } from "@/services/video-cache/service";
import type { SceneTracks } from "@/timeline";
import { throwIfAborted } from "./run";

/** The side of a sampled frame, in pixels (the statistics need no more). */
export const SAMPLE_SIZE = 64;
/** Video is decoded no larger than this on its long side: a 4K source costs what a thumbnail does. */
const DECODE_SIDE = 320;

/**
 * RGBA of `tracks` drawn at each of `times` (ticks), every frame scaled to SAMPLE_SIZE × SAMPLE_SIZE, one after
 * another. Shorter than asked when a frame could not be drawn; empty when none could (an export holds the renderer).
 */
export async function sampleComposite(editor: EditorCore, tracks: SceneTracks, times: readonly number[], signal: AbortSignal): Promise<Uint8ClampedArray> {
	const project = editor.project.getActiveOrNull();
	if (!project || times.length === 0) return new Uint8ClampedArray(0);
	const { canvasSize, fps } = project.settings;
	const scene = buildScene({
		tracks,
		mediaAssets: editor.media.getAssets(),
		duration: editor.timeline.getTotalDuration() || 1,
		canvasSize,
		// nothing behind the picture: the project's background (a colour, a blur of the main clip) is no picture to balance
		background: { type: "color", color: "transparent" },
	});
	const renderer = new CanvasRenderer({ width: canvasSize.width, height: canvasSize.height, fps, videoCache: new VideoCache(), capDecodeSize: true });
	renderer.setDecodeScale(DECODE_SIDE / Math.max(canvasSize.width, canvasSize.height));
	const canvas = document.createElement("canvas");
	canvas.width = SAMPLE_SIZE;
	canvas.height = SAMPLE_SIZE;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return new Uint8ClampedArray(0);
	const frame = SAMPLE_SIZE * SAMPLE_SIZE * 4;
	const out = new Uint8ClampedArray(frame * times.length);
	let n = 0;
	let held = false;
	try {
		// The compositor's canvas is one for the whole app. A first frame says whether an export holds it (then nothing is
		// drawn and nothing is read); if not, it is held for these few frames, so the player cannot draw its own picture —
		// the one WITH the layer — between a frame drawn here and its pixels being read.
		if (!(await renderer.render({ node: scene, time: times[0], complete: true }))) return new Uint8ClampedArray(0);
		renderer.acquireExclusive();
		held = true;
		for (const time of times) {
			throwIfAborted(signal);
			// false: an export took the renderer meanwhile and this frame was not drawn
			if (!(await renderer.render({ node: scene, time, complete: true }))) continue;
			ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
			ctx.drawImage(renderer.getOutputCanvas(), 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
			out.set(ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data, n * frame);
			n++;
		}
	} finally {
		if (held) renderer.releaseExclusive();
		renderer.videoCache.clearAll();
		// the player shows the same shared canvas: it draws its own frame again
		requestCompositorRedraw();
	}
	return out.subarray(0, n * frame);
}
