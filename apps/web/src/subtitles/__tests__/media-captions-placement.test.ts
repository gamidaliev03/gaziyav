import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { placeMediaCaptions, useMediaCaptions } from "../media-captions";
import { insertCaptionChunksAsTextTrack } from "../insert";

let core: typeof import("@/core");
let elementUtils: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	elementUtils = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
});

function setupClipScene({ clipId = "clip-1", mediaId = "media-1", durationSec = 2 } = {}) {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	const built = elementUtils.buildElementFromMedia({
		mediaId,
		mediaType: "video",
		name: "Interview.mp4",
		duration: wasm.mediaTimeFromSeconds({ seconds: durationSec }),
		startTime: wasm.mediaTimeFromSeconds({ seconds: 0 }),
	});
	if (built.type !== "video") {
		throw new Error(`Expected video element, got ${built.type}`);
	}
	const element = { ...built, id: clipId };
	const sceneWithClip = {
		...scene,
		tracks: {
			...scene.tracks,
			main: { ...scene.tracks.main, elements: [element] },
		},
	};
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p-cap", name: "Caption Test", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [sceneWithClip],
			currentSceneId: sceneWithClip.id,
			settings: {
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1080, height: 1920 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [sceneWithClip], activeSceneId: sceneWithClip.id });
	return { editor, clipId, mediaId };
}

function extendClipDuration(editor: import("@/core").EditorCore, clipId: string, durationSec: number) {
	const scene = editor.scenes.getActiveScene();
	const main = {
		...scene.tracks.main,
		elements: scene.tracks.main.elements.map((el) =>
			el.id === clipId ? { ...el, duration: wasm.mediaTimeFromSeconds({ seconds: durationSec }) } : el,
		),
	};
	editor.scenes.setScenes({
		scenes: [{ ...scene, tracks: { ...scene.tracks, main } }],
		activeSceneId: scene.id,
	});
}

function captionElements(editor: import("@/core").EditorCore) {
	return editor.scenes
		.getActiveScene()
		.tracks.overlay.filter((tr) => tr.type === "text")
		.flatMap((tr) => tr.elements);
}

afterEach(() => {
	useMediaCaptions.setState({ byAsset: {}, done: {}, verified: {} });
});

describe("UX-09: record automatic caption placement only after confirmed insertion", () => {
	test("trimmed clip outside speech leaves no done mark; extending inserts once at 3s for 1s; third pass adds zero duplicates; single undo removes it and preserves Undo", () => {
		const { editor, clipId, mediaId } = setupClipScene({ durationSec: 2 });
		useMediaCaptions.setState({
			byAsset: {
				[mediaId]: [{ text: "Hello world", startTime: 3, duration: 1 }],
			},
			done: {},
			verified: {},
		});

		// Pass 1: clip covers 0..2s, cue is 3..4s -> 0 captions and NO completion mark
		expect(placeMediaCaptions(editor)).toBe(0);
		expect(captionElements(editor)).toHaveLength(0);
		expect(useMediaCaptions.getState().done[clipId]).toBeUndefined();
		expect(useMediaCaptions.getState().verified?.[clipId]).toBeUndefined();

		// Extend the same clip ID to 5 seconds
		extendClipDuration(editor, clipId, 5);
		const depthBefore = editor.command.depth();

		// Pass 2: produces 1 linked caption at second 3 for 1 second in a single undoable transaction
		expect(placeMediaCaptions(editor)).toBe(1);
		const caps = captionElements(editor);
		expect(caps).toHaveLength(1);
		expect(caps[0].startTime / wasm.TICKS_PER_SECOND).toBeCloseTo(3, 3);
		expect(caps[0].duration / wasm.TICKS_PER_SECOND).toBeCloseTo(1, 3);
		expect(caps[0].params["caption.source"]).toBe(clipId);
		expect(editor.command.depth()).toBe(depthBefore + 1);
		expect(useMediaCaptions.getState().done[clipId]).toBe(true);
		expect(useMediaCaptions.getState().verified?.[clipId]).toBe(true);

		// Pass 3: adds zero duplicates
		expect(placeMediaCaptions(editor)).toBe(0);
		expect(captionElements(editor)).toHaveLength(1);
		expect(editor.command.depth()).toBe(depthBefore + 1);

		// Single Undo removes the linked caption track, and subsequent passes respect Undo (do not re-insert)
		editor.command.undo();
		expect(captionElements(editor)).toHaveLength(0);
		expect(placeMediaCaptions(editor)).toBe(0);
		expect(captionElements(editor)).toHaveLength(0);
	});

	test("a failed or throwing insertion remains retryable, and retry succeeds once with a linked caption track", () => {
		const { editor, clipId, mediaId } = setupClipScene({ durationSec: 5 });
		useMediaCaptions.setState({
			byAsset: {
				[mediaId]: [{ text: "Retryable cue", startTime: 3, duration: 1 }],
			},
			done: {},
			verified: {},
		});

		// First attempt returns false -> must NOT mark done
		let calls = 0;
		expect(
			placeMediaCaptions(editor, {
				insert: () => {
					calls += 1;
					return false;
				},
			}),
		).toBe(0);
		expect(calls).toBe(1);
		expect(useMediaCaptions.getState().done[clipId]).toBeUndefined();

		// Second attempt throws -> must NOT mark done
		expect(
			placeMediaCaptions(editor, {
				insert: () => {
					calls += 1;
					throw new Error("locked track");
				},
			}),
		).toBe(0);
		expect(calls).toBe(2);
		expect(useMediaCaptions.getState().done[clipId]).toBeUndefined();

		// Third attempt succeeds with real insertion -> commits 1 linked caption track & marks done
		const depthBefore = editor.command.depth();
		expect(
			placeMediaCaptions(editor, {
				insert: (args) => {
					calls += 1;
					return insertCaptionChunksAsTextTrack(args);
				},
			}),
		).toBe(1);
		expect(calls).toBe(3);
		expect(captionElements(editor)).toHaveLength(1);
		expect(editor.command.depth()).toBe(depthBefore + 1);
		expect(useMediaCaptions.getState().done[clipId]).toBe(true);
		expect(useMediaCaptions.getState().verified?.[clipId]).toBe(true);
	});

	test("reentrant placement call during insertion is guarded against double insertion", () => {
		const { editor, clipId, mediaId } = setupClipScene({ durationSec: 5 });
		useMediaCaptions.setState({
			byAsset: {
				[mediaId]: [{ text: "Reentrant cue", startTime: 3, duration: 1 }],
			},
			done: {},
			verified: {},
		});

		let insertCalls = 0;
		const placed = placeMediaCaptions(editor, {
			insert: (args) => {
				insertCalls += 1;
				// Simulate a synchronous reentrant trigger during insertion
				expect(placeMediaCaptions(editor, { insert: () => { insertCalls += 1; return "dup"; } })).toBe(0);
				return insertCaptionChunksAsTextTrack(args);
			},
		});

		expect(placed).toBe(1);
		expect(insertCalls).toBe(1);
		expect(captionElements(editor)).toHaveLength(1);
		expect(useMediaCaptions.getState().done[clipId]).toBe(true);
	});

	test("reconciles stale legacy unverified done flags when no linked captions exist, without duplicating existing linked captions", () => {
		const { editor, clipId, mediaId } = setupClipScene({ durationSec: 5 });
		// Simulate legacy 1.0.107 persisted state: done[clipId] = true, verified undefined, no linked caption track
		useMediaCaptions.setState({
			byAsset: {
				[mediaId]: [{ text: "Recovered cue", startTime: 3, duration: 1 }],
			},
			done: { [clipId]: true },
			verified: {},
		});

		expect(placeMediaCaptions(editor)).toBe(1);
		expect(captionElements(editor)).toHaveLength(1);
		expect(useMediaCaptions.getState().verified?.[clipId]).toBe(true);

		// Now simulate legacy done flag where linked captions ALREADY exist -> reconciles without duplicating
		useMediaCaptions.setState((s) => ({ ...s, verified: {} }));
		expect(placeMediaCaptions(editor)).toBe(0);
		expect(captionElements(editor)).toHaveLength(1);
		expect(useMediaCaptions.getState().verified?.[clipId]).toBe(true);
	});
});
