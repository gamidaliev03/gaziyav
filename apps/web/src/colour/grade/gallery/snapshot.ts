// The frame under the playhead as a picture, drawn by its own renderer from given tracks — the player's picture as it
// is (a still), or the same frame without the target's grade («Original» to compare against). The way the renderer's
// own snapshot is made (core/managers/renderer-manager.ts), with the scene built here so the grade can be left out
// without touching the player. Meant for a paused film: the compositor is shared and the player redraws after it.
import { drawAside } from "@/components/ui/workspace-viewer";
import { EditorCore } from "@/core";
import { buildDefaultEffectInstance } from "@/effects";
import { type Target, withParams } from "@/effects/components/adjustment-view";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import { playbackTracks } from "@/montage/compositions";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildScene } from "@/services/renderer/scene-builder";
import { VideoCache } from "@/services/video-cache/service";
import type { SceneTracks } from "@/timeline";
import { refreshed, withEffects } from "../edit";

export interface Frame {
	blob: Blob;
	width: number;
	height: number;
	/** The timeline time it shows. */
	time: number;
}

/** The tracks with the target's whole grade (its Color effect and every node) switched off. */
export function withoutGrade(tracks: SceneTracks, target: Target): SceneTracks {
	const t = refreshed(target);
	// the grade and the colour effect TAKEN OUT, not only switched off: a renderer cache keyed by the effect (not by its
	// «enabled») gave «Original» the graded picture (1.0.75 builds after 19:00, grading-gallery)
	let off = withEffects(tracks, t, (effects) => effects.filter((e) => e.type !== GRADE_EFFECT_TYPE && e.type !== COLOR_EFFECT_TYPE));
	if (t.kind === "layer" && t.element.type === "effect" && t.element.effectType) {
		const neutral = buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }).params;
		off = withParams(off, t, { ...neutral, lutData: t.element.params.lutData ?? "", lutName: t.element.params.lutName ?? "" });
	}
	return off;
}

/** The frame at the playhead drawn from `tracks` as a PNG at the project's size, or null (no project, empty, export). */
export async function renderFrame(tracks: SceneTracks): Promise<Frame | null> {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActive();
	if (!project) return null;
	const duration = editor.timeline.getTotalDuration();
	if (duration === 0) return null;
	const { canvasSize, fps, background } = project.settings;
	const time = Math.min(editor.playback.getCurrentTime(), editor.timeline.getLastFrameTime());
	const node = buildScene({ tracks: playbackTracks(editor, tracks), mediaAssets: editor.media.getAssets(), duration, canvasSize, background, isPreview: true });
	const renderer = new CanvasRenderer({ width: canvasSize.width, height: canvasSize.height, fps, videoCache: new VideoCache() });
	const canvas = document.createElement("canvas");
	canvas.width = canvasSize.width;
	canvas.height = canvasSize.height;
	try {
		// (not the player's picture: the workspace viewers leave this frame out)
		await drawAside(() => renderer.renderToCanvas({ node, time, targetCanvas: canvas }));
	} finally {
		renderer.videoCache.clearAll();
	}
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
	return blob ? { blob, width: canvas.width, height: canvas.height, time } : null;
}

/** A small JPEG of a picture for the stills row (its height in CSS px × 2 for a sharp screen). */
export async function thumbnailOf(blob: Blob, height = 96): Promise<string> {
	const bitmap = await createImageBitmap(blob);
	const width = Math.max(1, Math.round((bitmap.width / Math.max(1, bitmap.height)) * height));
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	canvas.getContext("2d")?.drawImage(bitmap, 0, 0, width, height);
	bitmap.close();
	return canvas.toDataURL("image/jpeg", 0.82);
}
