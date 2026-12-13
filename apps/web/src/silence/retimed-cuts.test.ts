import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { buildCurve, getCurveTable, getSourceSpanAtClipTime, SPEED_CURVE_PRESETS } from "@/retime";
import type { SceneTracks, VideoElement } from "@/timeline/types";

let cuts: typeof import("./remove");
let wasm: typeof import("@/wasm");
beforeAll(async () => {
	await installOpenCutWasm();
	[cuts, wasm] = await Promise.all([import("./remove"), import("@/wasm")]);
});

test("multiple cuts retain the source boundaries of each speed ramp, including the middle piece", () => {
	const t = (seconds: number) => wasm.mediaTimeFromSeconds({ seconds });
	for (const preset of SPEED_CURVE_PRESETS) {
		const curve = buildCurve(preset.id);
		const retime = { mode: "curve" as const, curve, rate: getCurveTable(curve).rate, maintainPitch: true };
		const clip: VideoElement = {
			id: "vid", name: "voice", mediaId: "file", type: "video", startTime: t(5),
			duration: t(12), trimStart: t(2), trimEnd: t(3), params: {}, retime,
		};
		const tracks: SceneTracks = { overlay: [], main: { id: "m", type: "video", name: "video", muted: false, hidden: false, elements: [clip] }, audio: [] };
		const result = cuts.removeRangesFromTracks(tracks, [{ start: t(6), end: t(8) }, { start: t(12), end: t(14) }], t(1));
		const pieces = result.main.elements as VideoElement[];
		expect(pieces.map(p => p.startTime)).toEqual([t(5), t(6), t(10)]);
		const source = (seconds: number) => getSourceSpanAtClipTime({ clipTime: t(seconds), retime, duration: clip.duration });
		for (const [index, [from, to]] of [[0, 1], [3, 7], [9, 12]].entries()) {
			const part = pieces[index];
			expect(part.duration).toBe(t(to - from));
			expect(part.trimStart - clip.trimStart).toBe(Math.round(source(from)));
			expect(part.trimEnd - clip.trimEnd).toBe(Math.round(source(12)) - Math.round(source(to)));
			expect(part.retime?.maintainPitch).toBe(true);
			const span = getSourceSpanAtClipTime({ clipTime: part.duration, duration: part.duration, retime: part.retime });
			expect(Math.abs(span - (source(to) - source(from)))).toBeLessThan(1);
			// Also check the interior: matching only the endpoints can still show the wrong words.
			let maxError = 0;
			for (let f = 1; f < (to - from) * 30; f++) {
				const actual = getSourceSpanAtClipTime({ clipTime: t(f / 30), duration: part.duration, retime: part.retime });
				maxError = Math.max(maxError, Math.abs(actual + source(from) - source(from + f / 30)));
			}
			expect(maxError).toBeLessThan(t(1 / 60));
		}
		expect(clip.retime).toBe(retime);
		expect(clip.duration).toBe(t(12));
	}
});
