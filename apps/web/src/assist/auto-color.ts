// Auto Color (Kadr: Assist.autoColor): look at a few frames of the picture and set its colour correction —
// exposure from the median brightness, contrast from the 1–99 % range, white balance (temperature/tint) from the
// mid-tones' cast, a little vibrance for flat footage. Only those five sliders change; the result stays fully
// editable in the Color tab, and the same correction renders in the preview and in the export. One ⌘Z.
//
// What is looked at (./target.ts colourSourceOf):
// - a video or a photo: a few frames of its own file, and its own Color effect is set;
//   picture of its own, so the picture UNDER it is read — the composite of the tracks below the layer at three moments
//   of the layer's span, drawn without the layer and without anything above it — and the layer's own Color parameters
//   are set: everything the layer covers is balanced at once;
// - a compound clip (a clip made of clips, no file of its own): itself, drawn alone, and its own Color effect is set.
// A text, a sticker, a shape or a generator is not balanced: its colours are chosen, not shot.
import { revealClipColor } from "@/components/editor/panels/properties/reveal";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { EditorCore } from "@/core";
import { t } from "@/i18n";
import { undoThisStep } from "@/actions/undo-notice";
import { bindAssistDestination } from "./destination";
import { buildDefaultEffectInstance } from "@/effects";
import type { ParamValues } from "@/params";
import { COLOR_EFFECT, type ColorChange, sampleTimes, tracksOfElementAlone, tracksUnderLayer, withColorParams } from "./color-apply";
import { autoColorParams, colorStats, pictureOnly, scaleColorParams } from "./color-math";
import { SAMPLE_SIZE, sampleComposite } from "./composite-sample";
import { runAssist, throwIfAborted } from "./run";
import { type ClipRef, colourSourceOf, isPictureClip, pickClip, type ResolvedClip, selectedClips } from "./target";

const SIZE = SAMPLE_SIZE;

/** RGBA of a few frames of the clip's piece (20 %, 50 %, 80 %), each scaled to 64×64. */
async function sampleFrames(clip: ResolvedClip, signal: AbortSignal): Promise<Uint8ClampedArray> {
	const file = clip.asset!.file;
	const canvas = new OffscreenCanvas(SIZE, SIZE);
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) throw new Error("Couldn't read the picture of the clip.");
	if (clip.element.type === "image") {
		const bitmap = await createImageBitmap(file);
		ctx.drawImage(bitmap, 0, 0, SIZE, SIZE);
		bitmap.close();
		return ctx.getImageData(0, 0, SIZE, SIZE).data;
	}
	const { ALL_FORMATS, CanvasSink, Input } = await import("mediabunny");
	const { fileSource } = await import("@/media/file-source");
	const input = new Input({ source: fileSource(file), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error("This clip has no picture to balance.");
		if (!(await track.canDecode())) throw new Error("This video's format can't be decoded for Auto color.");
		const sink = new CanvasSink(track, { width: SIZE, height: SIZE, fit: "fill" });
		const first = await track.getFirstTimestamp();
		const out = new Uint8ClampedArray(SIZE * SIZE * 4 * 3);
		let n = 0;
		for (const q of [0.2, 0.5, 0.8]) {
			throwIfAborted(signal);
			const t = first + clip.sourceStart + clip.sourceLength * q;
			const frame = await sink.getCanvas(t);
			if (!frame) continue;
			ctx.clearRect(0, 0, SIZE, SIZE);
			ctx.drawImage(frame.canvas as CanvasImageSource, 0, 0, SIZE, SIZE);
			out.set(ctx.getImageData(0, 0, SIZE, SIZE).data, n * SIZE * SIZE * 4);
			n++;
		}
		if (!n) throw new Error("Couldn't read frames of this clip.");
		return out.subarray(0, n * SIZE * SIZE * 4);
	} finally {
		input.dispose?.();
	}
}

/**
 * The picture a correction is worked out from: the clip's own file, the composite under an adjustment layer, or the
 * element drawn alone — always the picture BEFORE the correction this run sets.
 */
async function samplePicture(editor: EditorCore, clip: ResolvedClip, signal: AbortSignal): Promise<Uint8ClampedArray> {
	const source = colourSourceOf(clip);
	if (source === "file") return sampleFrames(clip, signal);
	const tracks = editor.scenes.getActiveScene().tracks;
	const drawn = source === "under" ? tracksUnderLayer(tracks, clip.trackId) : tracksOfElementAlone(tracks, clip.trackId, clip.element.id);
	const nothing = source === "under" ? "Nothing under this layer to balance." : "This clip has no picture to balance.";
	if (!drawn) throw new Error(nothing);
	const times = sampleTimes(clip.element.startTime, clip.element.duration, editor.timeline.getLastFrameTime());
	const picture = pictureOnly(await sampleComposite(editor, drawn, times, signal), SIZE, SIZE);
	// a handful of pixels is no picture (a hairline, a dot): the statistics would be noise
	if (picture.length < SIZE * 4) throw new Error(nothing);
	return picture;
}

/**
 * Auto colour for the right-clicked clip or layer, or for every selected one that has a picture to balance.
 * `strength` (0…1, the Color tab's «AI color correction» row): how far towards the worked-out correction; in full
 * when left out (the menus).
 */
export function autoColor(ref?: ClipRef, { strength = 1 }: { strength?: number } = {}) {
	const editor = EditorCore.getInstance();
	const requireDestination = bindAssistDestination(editor);
	const clips = ref ? [pickClip(editor, ref, isPictureClip)].filter((c): c is ResolvedClip => !!c) : selectedClips(editor).filter(isPictureClip);
	return runAssist("AI color correction", async (ctl) => {
		if (!clips.length) throw new Error("Select a clip or an adjustment layer on the timeline first.");
		const changes: ColorChange[] = [];
		const sampledTracks = clips.some((clip) => colourSourceOf(clip) === "under") ? editor.scenes.getActiveScene().tracks : null;
		for (const [i, clip] of clips.entries()) {
			requireDestination(clip);
			ctl.stage(clips.length > 1 ? `Balancing colour ${i + 1} of ${clips.length}` : "Balancing colour", i / clips.length);
			const params = scaleColorParams(autoColorParams(colorStats(await samplePicture(editor, clip, ctl.signal))), strength);
			changes.push({ trackId: clip.trackId, elementId: clip.element.id, params });
		}
		throwIfAborted(ctl.signal);
		requireDestination(...clips);
		if (sampledTracks && editor.scenes.getActiveScene().tracks !== sampledTracks) throw new Error(t("The source clip changed. Run the action again."));
		// one step for all of them, clips and layers alike: ⌘Z puts every one back
		const before = editor.scenes.getActiveScene().tracks;
		const { status } = editor.command.executeWithStatus({
			command: new TracksSnapshotCommand({ before, after: withColorParams(before, changes, () => buildDefaultEffectInstance({ effectType: COLOR_EFFECT })) }),
		});
		if (status !== "committed") return { message: t("No changes were applied.") };
		const undo = undoThisStep(editor);
		// the result where it is edited: the Color tab of the clip or the layer, the groups it changed open
		revealClipColor(changes[0]);
		const p: ParamValues = changes[0].params;
		const sign = (v: unknown, unit = "") => `${Number(v) > 0 ? "+" : ""}${v}${unit}`;
		return {
			message:
				changes.length === 1
					? `Auto color: exposure ${sign(p.exposure)}, contrast ${sign(p.contrast)}, temperature ${sign(p.temperature)}, tint ${sign(p.tint)}`
					: `Auto color applied to ${changes.length} clips`,
			undo,
		};
	});
}
