import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement } from "@/timeline";

beforeAll(async () => {
	await installOpenCutWasm();
});

test("a flipped clip keeps its sign when Scale is animated, edited for multiple clips, and undone", async () => {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { buildParamUpdates } = await import("../hooks/apply-params");
	const { getElementPlayhead } = await import("../hooks/use-element-playhead");
	const { getElementParam } = await import("@/params/registry");
	const { resolveAnimationPathValueAtTime } = await import("@/animation");
	const { resolveAnimationTarget } =
		await import("@/timeline/animation-targets");
	const { mediaTime } = await import("@/wasm");
	const sec = (s: number) => mediaTime({ ticks: s * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	try {
		const scene = buildDefaultScene({ name: "Flipped clips", isMain: true });
		editor.project.setActiveProject({
			project: {
				metadata: {
					id: "signed-scale",
					name: "QA",
					createdAt: new Date(0),
					updatedAt: new Date(0),
				},
				scenes: [scene],
				currentSceneId: scene.id,
				settings: {
					fps: { numerator: 30, denominator: 1 },
					canvasSize: { width: 1920, height: 1080 },
					background: { type: "color", color: "#000" },
				},
				version: 1,
			} as never,
		});
		editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
		for (const [i, sx, sy] of [
			[0, -1, 1],
			[1, 1, -1],
		]) {
			const clip = buildElementFromMedia({
				mediaId: "qa",
				mediaType: "video",
				name: "QA " + i,
				duration: sec(4),
				startTime: sec(0),
			});
			editor.timeline.insertElement({
				element: {
					...clip,
					params: {
						...clip.params,
						"transform.scaleX": sx,
						"transform.scaleY": sy,
					},
				},
				placement:
					i === 0
						? { mode: "explicit", trackId: scene.tracks.main.id }
						: { mode: "auto", newTrack: true },
			});
		}
		const tracks = editor.scenes.getActiveScene().tracks;
		const trackIds = [tracks.main.id, tracks.overlay[0].id];
		const clips = () => {
			const { main, overlay } = editor.scenes.getActiveScene().tracks;
			return trackIds.map(
				(id) =>
					[main, ...overlay].find((track) => track.id === id)!.elements[0],
			);
		};
		const axes = ["transform.scaleX", "transform.scaleY"] as const;
		const values = (clip: TimelineElement, time: number) =>
			axes.map((propertyPath) =>
				resolveAnimationPathValueAtTime({
					animations: clip.animations,
					propertyPath,
					localTime: sec(time),
					fallbackValue: clip.params[propertyPath],
				}),
			);
		expect(clips().map((c) => values(c, 0))).toEqual([
			[-1, 1],
			[1, -1],
		]);
		const first = clips().map((c, i) => ({
			trackId: trackIds[i],
			elementId: c.id,
		}));
		// Same production command used by Inspector's ◆.
		editor.timeline.upsertKeyframes({
			keyframes: clips().flatMap((c, i) =>
				axes.map((propertyPath) => ({
					trackId: trackIds[i],
					elementId: c.id,
					propertyPath,
					time: sec(0),
					value: Number(c.params[propertyPath]),
				})),
			),
		});
		expect(clips().map((c) => values(c, 0))).toEqual([
			[-1, 1],
			[1, -1],
		]);
		expect(
			resolveAnimationTarget({ element: clips()[0], path: axes[0] })
				?.numericRanges?.value?.min,
		).toBeUndefined();
		// Both selected clips overlap: one timeline playhead and one real batch preview/commit.
		const depth = editor.command.depth();
		editor.timeline.previewElements({
			updates: clips().map((element, i) => ({
				trackId: trackIds[i],
				elementId: element.id,
				updates: buildParamUpdates({
					element,
					entries: axes.map((key) => ({
						param: getElementParam({ element, key })!,
						value: Number(element.params[key]) * 1.5,
					})),
					...getElementPlayhead({
						playheadTime: sec(2),
						startTime: element.startTime,
						duration: element.duration,
					}),
				}),
			})),
		});
		editor.timeline.commitPreview();
		expect(clips().map((c) => values(c, 2))).toEqual([
			[-1.5, 1.5],
			[1.5, -1.5],
		]);
		expect(clips().map((c) => values(c, 0))).toEqual([
			[-1, 1],
			[1, -1],
		]);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(clips().map((c) => values(c, 2))).toEqual([
			[-1, 1],
			[1, -1],
		]);
		expect(editor.command.depth()).toBe(depth);
		editor.command.redo();
		expect(clips().map((c) => values(c, 2))).toEqual([
			[-1.5, 1.5],
			[1.5, -1.5],
		]);
		expect(
			clips().map((c, i) => ({ trackId: trackIds[i], elementId: c.id })),
		).toEqual(first);
	} finally {
		editor.save.stop();
	}
});

test("magnitude range never changes the sign or leaks into ordinary bounded numeric parameters", async () => {
	const { getElementParam } = await import("@/params/registry");
	const { coerceParamValue, getParamNumericRange } = await import("@/params");
	const element = { type: "image", params: {} } as TimelineElement;
	const signed = getElementParam({ element, key: "transform.scaleX" })!;
	expect(coerceParamValue({ param: signed, value: -0.002 })).toBe(-0.01);
	expect(coerceParamValue({ param: signed, value: 0.002 })).toBe(0.01);
	expect(coerceParamValue({ param: signed, value: -1.234 })).toBe(-1.23);
	expect(coerceParamValue({ param: signed, value: 0 })).toBe(0.01);
	expect(coerceParamValue({ param: signed, value: Infinity })).toBeNull();
	expect(getParamNumericRange({ param: signed })?.min).toBeUndefined();
	const opacity = getElementParam({ element, key: "opacity" })!;
	expect(coerceParamValue({ param: opacity, value: -0.5 })).toBe(0);
	expect(getParamNumericRange({ param: opacity })?.min).toBe(0);
});
