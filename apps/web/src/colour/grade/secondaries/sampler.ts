// Colours picked on the player for a node: what goes INTO that node (the clip with this node and every node after it
// off, and no key view), because a qualifier keys on the node's input and a hue pick names the hue the node sees.
// The picture is drawn once more with those nodes off (preview only, no history), the very frame the compositor shows
// is read in the same task it is drawn (a WebGPU canvas can be read only then), and the grade comes back.
// The player should be paused: a playing film would move between the click and the frame read.
import { EditorCore } from "@/core";
import { tracksNow } from "@/effects/components/adjustment-view";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import { onCompositorFrame, requestCompositorRedraw } from "@/services/renderer/canvas-renderer";
import { type GradeTarget, withEffects } from "../edit";
import type { RGB } from "./params";
import { useSecondaries } from "./view";

/** A part of the frame, in fractions of it (0…1; the second corner may be the same as the first: one point). */
export interface PickRect {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** The frame's pixels in the rectangle (at most 24 × 24 samples), or null when no frame came. */
function readFrame(rect: PickRect): Promise<RGB[] | null> {
	return new Promise((resolve) => {
		let done = false;
		const finish = (value: RGB[] | null) => {
			if (done) return;
			done = true;
			untap();
			clearTimeout(timer);
			resolve(value);
		};
		const untap = onCompositorFrame((frame) => {
			if (frame.exporting) return;
			const x0 = Math.max(0, Math.min(frame.width - 1, Math.floor(Math.min(rect.x0, rect.x1) * frame.width)));
			const y0 = Math.max(0, Math.min(frame.height - 1, Math.floor(Math.min(rect.y0, rect.y1) * frame.height)));
			const w = Math.max(1, Math.min(frame.width - x0, Math.ceil(Math.abs(rect.x1 - rect.x0) * frame.width)));
			const h = Math.max(1, Math.min(frame.height - y0, Math.ceil(Math.abs(rect.y1 - rect.y0) * frame.height)));
			const sw = Math.min(24, w);
			const sh = Math.min(24, h);
			const copy = document.createElement("canvas");
			copy.width = sw;
			copy.height = sh;
			const ctx = copy.getContext("2d", { willReadFrequently: true });
			if (!ctx) return finish(null);
			ctx.imageSmoothingEnabled = sw < w || sh < h;
			ctx.drawImage(frame.canvas, x0, y0, w, h, 0, 0, sw, sh);
			const data = ctx.getImageData(0, 0, sw, sh).data;
			const out: RGB[] = [];
			for (let i = 0; i < data.length; i += 4) out.push([data[i] / 255, data[i + 1] / 255, data[i + 2] / 255]);
			finish(out);
		});
		const timer = setTimeout(() => finish(null), 1500);
		requestCompositorRedraw();
	});
}

/** The colours the node gets in the rectangle of the frame on screen. */
export async function sampleNodeInput(target: GradeTarget, nodeId: string, rect: PickRect): Promise<RGB[] | null> {
	const editor = EditorCore.getInstance();
	const saved = tracksNow();
	if (!saved) return null;
	const secondaries = useSecondaries.getState();
	const view = secondaries.view;
	if (view) secondaries.setView(null);
	const off = withEffects(saved, target, (effects) => {
		const at = effects.findIndex((e) => e.id === nodeId);
		if (at < 0) return effects;
		return effects.map((e, i) => (i >= at && e.type === GRADE_EFFECT_TYPE ? { ...e, enabled: false } : e));
	});
	editor.timeline.updateTracks(off);
	try {
		// the player rebuilds its picture from the tracks on the next render, then draws it
		await nextFrame();
		await nextFrame();
		return await readFrame(rect);
	} finally {
		editor.timeline.updateTracks(saved);
		if (view) useSecondaries.getState().setView(view);
	}
}

/** The mean of the samples. */
export function meanOf(samples: readonly RGB[]): RGB {
	const s: RGB = [0, 0, 0];
	for (const c of samples) for (let i = 0; i < 3; i++) s[i] += c[i];
	return s.map((v) => v / Math.max(1, samples.length)) as RGB;
}
