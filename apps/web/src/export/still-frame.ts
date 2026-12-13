// Export → «Export still frame» (CapCut): the frame under the playhead as a PNG at the export resolution, drawn by
// its own renderer and decoders (the preview's are only as sharp as the panel).
import type { EditorCore } from "@/core";
import { CanvasRenderer, requestCompositorRedraw } from "@/services/renderer/canvas-renderer";
import { buildScene } from "@/services/renderer/scene-builder";
import { VideoCache } from "@/services/video-cache/service";
import { TICKS_PER_SECOND } from "@/wasm";
import { hasCompositionsOrLayers, playbackTracks } from "@/montage/compositions";

export async function renderStillFrame(
	editor: EditorCore,
	size?: { width: number; height: number },
	/** Media ticks; the playhead when not given. */
	at?: number,
	{ includeMotionGraphics = false, preserveAlpha = false, readPixels = false }: {
		includeMotionGraphics?: boolean;
		preserveAlpha?: boolean;
		/** Capture the composited pixels before a browser can clear its presentation canvas. */
		readPixels?: boolean;
	} = {},
): Promise<{ blob: Blob; seconds: number }> {
	const tree = editor.renderer.getRenderTree();
	const project = editor.project.getActiveOrNull();
	if (!tree || !project || editor.timeline.getTotalDuration() === 0) throw new Error("Add a clip to the timeline first.");
	const { canvasSize, fps } = project.settings;
	const time = Math.min(at ?? editor.playback.getCurrentTime(), editor.timeline.getLastFrameTime());
	const renderer = new CanvasRenderer({ width: canvasSize.width, height: canvasSize.height, fps, videoCache: new VideoCache() });
	const canvas = document.createElement("canvas");
	canvas.width = size?.width ?? canvasSize.width;
	canvas.height = size?.height ?? canvasSize.height;
	const tracks = editor.timeline.getPreviewTracks() ?? editor.scenes.getActiveSceneOrNull()?.tracks;
	const settings = preserveAlpha ? { ...project.settings, background: { type: "color" as const, color: "transparent" } } : project.settings;
	const motion = includeMotionGraphics && tracks && hasCompositionsOrLayers(tracks)
		? await (await import("@/montage/snapshot")).motionSnapshotTree(editor, settings, time)
		: null;
	try {
		if (preserveAlpha || readPixels) {
			if (!renderer.tryAcquireExclusive()) throw new Error("The compositor is busy exporting.");
			try {
				const node = motion?.tree ?? (preserveAlpha ? buildScene({
					tracks: playbackTracks(editor, tracks),
					mediaAssets: editor.media.getAssets(),
					duration: editor.timeline.getTotalDuration(),
					canvasSize,
					background: settings.background,
				}) : tree);
				const rgba = await renderer.renderWithAlpha(node, time, canvas.width, canvas.height);
				const context = canvas.getContext("2d");
				if (!context) throw new Error("Couldn't draw the picture.");
				context.putImageData(new ImageData(new Uint8ClampedArray(rgba), canvas.width, canvas.height), 0, 0);
			} finally {
				renderer.releaseAlphaFrames();
				renderer.releaseExclusive();
				requestCompositorRedraw();
			}
		} else {
			await renderer.renderToCanvas({ node: motion?.tree ?? tree, time, targetCanvas: canvas });
		}
	} finally {
		motion?.release();
		renderer.videoCache.clearAll();
	}
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
	if (!blob) throw new Error("Couldn't make the picture.");
	return { blob, seconds: time / TICKS_PER_SECOND };
}

export type StillFramePainter = ReturnType<typeof stillFramePainter>;

/**
 * Frames drawn straight onto a picker's own canvases (the cover's filmstrip, the frame under its handle): one renderer
 * and one set of decoders for all of them, the video decoded only as sharp as `width` needs, and no PNG — a PNG made
 * only to be shown cost the cover picker's open 60–80 ms of main thread (toBlob waits for the GPU's pixels, 03.11).
 */
export function stillFramePainter(editor: EditorCore, { width }: { width: number }) {
	const project = editor.project.getActiveOrNull();
	const canvasSize = project?.settings.canvasSize;
	const renderer =
		project && canvasSize
			? new CanvasRenderer({ width: canvasSize.width, height: canvasSize.height, fps: project.settings.fps, videoCache: new VideoCache(), capDecodeSize: true })
			: null;
	if (renderer && canvasSize) renderer.setDecodeScale(width / canvasSize.width);
	let last: Promise<void> = Promise.resolve();
	return {
		/** Draws the frame at `at` (media ticks) over all of `canvas`, one frame after the other. */
		paint(canvas: HTMLCanvasElement, at: number): Promise<void> {
			const next = last.then(async () => {
				const tree = editor.renderer.getRenderTree();
				if (!renderer || !tree || editor.timeline.getTotalDuration() === 0) return;
				await renderer.renderToCanvas({ node: tree, time: Math.min(at, editor.timeline.getLastFrameTime()), targetCanvas: canvas });
			});
			last = next.catch(() => {});
			return next;
		},
		dispose: () => renderer?.videoCache.clearAll(),
	};
}
