import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { getChannelValueAtTime } from "@/animation";
import type { ElementAnimations, ScalarAnimationChannel, SelectedKeyframeRef } from "@/animation/types";
import type { SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import type { MediaTime } from "@/wasm";

let buildAttributesPatch: typeof import("@/actions/timeline-edits").buildAttributesPatch;
let captureAttributes: typeof import("@/actions/timeline-edits").captureAttributes;
let applyElementUpdate: typeof import("@/timeline/update-pipeline").applyElementUpdate;
let KeyframeDragController: typeof import("@/timeline/controllers/keyframe-drag-controller").KeyframeDragController;
let getKeyframeDragRefKey: typeof import("@/timeline/controllers/keyframe-drag-controller").getKeyframeDragRefKey;

beforeAll(async () => {
	await installOpenCutWasm();
	({ buildAttributesPatch, captureAttributes } = await import("@/actions/timeline-edits"));
	({ applyElementUpdate } = await import("@/timeline/update-pipeline"));
	({ KeyframeDragController, getKeyframeDragRefKey } = await import(
		"@/timeline/controllers/keyframe-drag-controller"
	));
});

const TICKS_PER_SECOND = 120_000;
const sec = (s: number) => Math.round(s * TICKS_PER_SECOND) as MediaTime;

function makeVideo(id: string, durationSec: number, overrides: Partial<VideoElement> = {}): VideoElement {
	return {
		id,
		type: "video",
		name: id,
		mediaId: `media-${id}`,
		startTime: sec(0),
		duration: sec(durationSec),
		trimStart: sec(0),
		trimEnd: sec(0),
		sourceDuration: sec(durationSec),
		params: {
			"transform.positionX": 0,
			"transform.positionY": 0,
			"transform.scaleX": 1,
			"transform.scaleY": 1,
			"transform.rotate": 0,
			opacity: 1,
		},
		...overrides,
	};
}

function tracksWith(...elements: VideoElement[]): SceneTracks {
	return {
		overlay: [],
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements },
		audio: [],
	};
}

describe("EDIT-08: pasted animation keys get independent IDs and bounds", () => {
	test("10s source opacity (0s, 1s, 8s) pasted onto two 2s targets and one 10s target", () => {
		const sourceChannel: ScalarAnimationChannel = {
			keys: [
				{ id: "src-0", time: sec(0), value: 0.2, segmentToNext: "linear", tangentMode: "auto" },
				{ id: "src-1", time: sec(1), value: 0.8, segmentToNext: "linear", tangentMode: "auto" },
				{ id: "src-8", time: sec(8), value: 0.1, segmentToNext: "linear", tangentMode: "auto" },
			],
		};
		const source = makeVideo("source", 10, {
			animations: { opacity: sourceChannel },
		});
		const targetShortA = makeVideo("short-a", 2);
		const targetShortB = makeVideo("short-b", 2);
		const targetLong = makeVideo("long-c", 10);

		const captured = captureAttributes(source);
		const include = new Set(["transform", "keyframes"] as const);

		const patchA = buildAttributesPatch({ source: captured, target: targetShortA, include });
		const patchB = buildAttributesPatch({ source: captured, target: targetShortB, include });
		const patchC = buildAttributesPatch({ source: captured, target: targetLong, include });

		expect(patchA?.animations?.opacity).toBeDefined();
		expect(patchB?.animations?.opacity).toBeDefined();
		expect(patchC?.animations?.opacity).toBeDefined();

		const chanA = patchA!.animations!.opacity as ScalarAnimationChannel;
		const chanB = patchB!.animations!.opacity as ScalarAnimationChannel;
		const chanC = patchC!.animations!.opacity as ScalarAnimationChannel;

		// 1. No key outside [0, 240_000] on either 2s clip, no duplicate timestamps.
		for (const chan of [chanA, chanB]) {
			expect(chan.keys.length).toBeGreaterThanOrEqual(2);
			for (const key of chan.keys) {
				expect(key.time).toBeGreaterThanOrEqual(0);
				expect(key.time).toBeLessThanOrEqual(sec(2));
			}
			const times = chan.keys.map((k) => k.time);
			expect(new Set(times).size).toBe(times.length);

			// 2. Sampled values at 0s, 1s, 1.5s, and 2s match the original 10s curve!
			for (const sampleTime of [sec(0), sec(1), sec(1.5), sec(2)]) {
				const origVal = getChannelValueAtTime({
					channel: sourceChannel,
					time: sampleTime,
					fallbackValue: 1,
				});
				const destVal = getChannelValueAtTime({
					channel: chan,
					time: sampleTime,
					fallbackValue: 1,
				});
				expect(destVal).toBeCloseTo(origVal, 6);
			}
		}

		// 10s target keeps all three local times (0s, 1s, 8s).
		expect(chanC.keys.map((k) => k.time)).toEqual([sec(0), sec(1), sec(8)]);

		// 3. Every keyframe ID across source, targetA, targetB, and targetC is strictly unique!
		const allIds = [
			...sourceChannel.keys.map((k) => k.id),
			...chanA.keys.map((k) => k.id),
			...chanB.keys.map((k) => k.id),
			...chanC.keys.map((k) => k.id),
		];
		expect(new Set(allIds).size).toBe(allIds.length);
	});

	test("applies identical bounds, boundary deduplication, and fresh IDs to compound channels and remapped effects", () => {
		const source = makeVideo("src-compound", 10, {
			effects: [{ id: "fx-src", type: "blur", enabled: true, params: { amount: 5 } }],
			animations: {
				// Compound/composite channel with coupled keyframe IDs across x and y, plus a key right at 2s and one past 2s.
				"transform.positionX": {
					x: {
						keys: [
							{ id: "c-0", time: sec(0), value: 0, segmentToNext: "linear", tangentMode: "auto" },
							{ id: "c-2", time: sec(2), value: 100, segmentToNext: "linear", tangentMode: "auto" },
							{ id: "c-6", time: sec(6), value: 300, segmentToNext: "linear", tangentMode: "auto" },
						],
					},
					y: {
						keys: [
							{ id: "c-0", time: sec(0), value: 10, segmentToNext: "linear", tangentMode: "auto" },
							{ id: "c-2", time: sec(2), value: 50, segmentToNext: "linear", tangentMode: "auto" },
							{ id: "c-6", time: sec(6), value: 250, segmentToNext: "linear", tangentMode: "auto" },
						],
					},
				},
				// Effect parameter channel extending past destination duration, plus negative key.
				"effects.fx-src.params.amount": {
					keys: [
						{ id: "e-neg", time: sec(-1), value: 0, segmentToNext: "linear", tangentMode: "auto" },
						{ id: "e-1", time: sec(1), value: 10, segmentToNext: "linear", tangentMode: "auto" },
						{ id: "e-5", time: sec(5), value: 30, segmentToNext: "linear", tangentMode: "auto" },
					],
				},
			},
		});

		const target = makeVideo("dst-short", 2);
		let keyCounter = 0;
		const patch = buildAttributesPatch({
			source: captureAttributes(source),
			target,
			newId: () => "fx-dst",
			newKeyframeId: () => `new-kf-${++keyCounter}`,
		});

		const composite = patch?.animations?.["transform.positionX"] as {
			x: ScalarAnimationChannel;
			y: ScalarAnimationChannel;
		};
		expect(composite.x.keys.map((k) => k.time)).toEqual([sec(0), sec(2)]);
		expect(composite.y.keys.map((k) => k.time)).toEqual([sec(0), sec(2)]);
		// Coupled composite components keep matching freshly-minted IDs, independent from source.
		expect(composite.x.keys.map((k) => k.id)).toEqual(composite.y.keys.map((k) => k.id));
		expect(composite.x.keys.some((k) => ["c-0", "c-2", "c-6"].includes(k.id))).toBe(false);

		// Remapped effect path is bounded to [0, 2s], no negative or >2s keys, fresh IDs.
		expect(patch?.animations?.["effects.fx-src.params.amount"]).toBeUndefined();
		const fxChan = patch?.animations?.["effects.fx-dst.params.amount"] as ScalarAnimationChannel;
		expect(fxChan.keys.every((k) => k.time >= 0 && k.time <= sec(2))).toBe(true);
		expect(new Set(fxChan.keys.map((k) => k.time)).size).toBe(fxChan.keys.length);
		expect(fxChan.keys.some((k) => ["e-neg", "e-1", "e-5"].includes(k.id))).toBe(false);
		// Value at 0s (midpoint between -1s:0 and 1s:10) should be 5; at 1s should be 10; at 2s should be 15.
		expect(getChannelValueAtTime({ channel: fxChan, time: sec(0), fallbackValue: 0 })).toBeCloseTo(5, 5);
		expect(getChannelValueAtTime({ channel: fxChan, time: sec(1), fallbackValue: 0 })).toBeCloseTo(10, 5);
		expect(getChannelValueAtTime({ channel: fxChan, time: sec(2), fallbackValue: 0 })).toBeCloseTo(15, 5);
	});

	test("update-pipeline enforces [0, duration] on animations-only patches without mutating in-bounds channels", () => {
		const target = makeVideo("dst", 2);
		const outOfBoundsPatch: Partial<TimelineElement> = {
			animations: {
				opacity: {
					keys: [
						{ id: "ONE", time: sec(0), value: 1, segmentToNext: "linear", tangentMode: "auto" },
						{ id: "TWO", time: sec(8), value: 0, segmentToNext: "linear", tangentMode: "auto" },
					],
				},
			},
		};
		const updated = applyElementUpdate({
			element: target,
			patch: outOfBoundsPatch,
			context: { tracks: tracksWith(target), trackId: "main" },
		});
		const keys = (updated.animations?.opacity as ScalarAnimationChannel).keys;
		expect(keys.every((k) => k.time >= 0 && k.time <= sec(2))).toBe(true);
		expect(keys[keys.length - 1].time).toBe(sec(2));
		expect(keys[keys.length - 1].value).toBeCloseTo(0.75, 5);

		// Already in-bounds animations (including discrete channels) stay completely untouched.
		const inBounds: ElementAnimations = {
			opacity: {
				keys: [{ id: "keep-me", time: sec(1), value: 0.5, segmentToNext: "linear", tangentMode: "auto" }],
			},
			blendMode: {
				keys: [{ id: "disc-1", time: sec(0.5), value: "multiply" }],
			},
		};
		const untouched = applyElementUpdate({
			element: target,
			patch: { animations: inBounds },
			context: { tracks: tracksWith(target), trackId: "main" },
		});
		expect(untouched.animations).toBe(inBounds);
	});

	test("KeyframeDragController scopes drag highlight keys to one element even if legacy IDs collide", () => {
		const sharedKeyId = "legacy-shared-kf";
		const clipA = makeVideo("clip-a", 10, {
			animations: {
				opacity: {
					keys: [{ id: sharedKeyId, time: sec(1), value: 0.5, segmentToNext: "linear", tangentMode: "auto" }],
				},
			},
		});
		const clipB = makeVideo("clip-b", 2, {
			animations: {
				opacity: {
					keys: [{ id: sharedKeyId, time: sec(1), value: 0.5, segmentToNext: "linear", tangentMode: "auto" }],
				},
			},
		});

		const refA: SelectedKeyframeRef = {
			trackId: "main",
			elementId: clipA.id,
			propertyPath: "opacity",
			keyframeId: sharedKeyId,
		};
		const refB: SelectedKeyframeRef = {
			trackId: "main",
			elementId: clipB.id,
			propertyPath: "opacity",
			keyframeId: sharedKeyId,
		};

		// Minimal DOM event hooks for the controller drag activation.
		const listeners = new Map<string, Set<(ev: unknown) => void>>();
		const hadDoc = "document" in globalThis;
		const hadWin = "window" in globalThis;
		const prevDoc = globalThis.document;
		const prevWin = globalThis.window;
		(globalThis as Record<string, unknown>).document = {
			addEventListener: (type: string, fn: (ev: unknown) => void) => {
				const set = listeners.get(type) ?? new Set();
				set.add(fn);
				listeners.set(type, set);
			},
			removeEventListener: (type: string, fn: (ev: unknown) => void) => {
				listeners.get(type)?.delete(fn);
			},
		};
		(globalThis as Record<string, unknown>).window = {
			addEventListener: () => {},
			removeEventListener: () => {},
		};

		try {
			const controllerB = new KeyframeDragController({
				configRef: {
					current: {
						zoomLevel: 1,
						getFps: () => ({ numerator: 30, denominator: 1 }),
						element: clipB,
						displayedStartTime: sec(0),
						selectedKeyframes: [refB],
						isKeyframeSelected: ({ keyframe }) => keyframe.elementId === clipB.id,
						setKeyframeSelection: () => {},
						toggleKeyframeSelection: () => {},
						selectKeyframeRange: () => {},
						executeCommand: () => {},
						seek: () => {},
						getTotalDuration: () => sec(10),
					},
				},
			});

			controllerB.onKeyframeMouseDown({
				event: {
					button: 0,
					clientX: 100,
					shiftKey: false,
					metaKey: false,
					ctrlKey: false,
					preventDefault: () => {},
					stopPropagation: () => {},
				} as never,
				keyframes: [refB],
			});
			for (const fn of listeners.get("mousemove") ?? []) {
				fn({ clientX: 130 });
			}

			const dragState = controllerB.keyframeDragState;
			expect(dragState.isDragging).toBe(true);
			expect(dragState.draggingKeyframeKeys.has(getKeyframeDragRefKey(refB))).toBe(true);
			expect(dragState.draggingKeyframeKeys.has(getKeyframeDragRefKey(refA))).toBe(false);
			controllerB.destroy();
		} finally {
			if (hadDoc) (globalThis as Record<string, unknown>).document = prevDoc;
			else delete (globalThis as Record<string, unknown>).document;
			if (hadWin) (globalThis as Record<string, unknown>).window = prevWin;
			else delete (globalThis as Record<string, unknown>).window;
		}
	});
});
