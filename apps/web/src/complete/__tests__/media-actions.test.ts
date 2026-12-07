// The length a replacement file must have (complete/media-actions.ts usedSeconds): where the clips that play the old
// file end in it. A clip that never remembered its file's length is measured by what it plays, its speed included —
// a 2× clip of 5 s plays 10 s of the file, and a file shorter than that would lose frames at the cut.

import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement } from "@/timeline/types";

type VideoElement = Extract<TimelineElement, { type: "video" }>;
type TextElement = Extract<TimelineElement, { type: "text" }>;

let usedSeconds: typeof import("../media-actions").usedSeconds;
let mediaTime: typeof import("@/wasm").mediaTime;
let TICKS: number;

beforeAll(async () => {
	await installOpenCutWasm();
	const wasm = await import("@/wasm");
	mediaTime = wasm.mediaTime;
	TICKS = wasm.TICKS_PER_SECOND;
	({ usedSeconds } = await import("../media-actions"));
});

const ticks = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS) });

const clip = (over: Partial<VideoElement> = {}): VideoElement => ({
	id: "c",
	type: "video",
	name: "c",
	mediaId: "m",
	startTime: ticks(0),
	duration: ticks(5),
	trimStart: ticks(0),
	trimEnd: ticks(0),
	params: {},
	...over,
});

describe("the length a replacement file must have", () => {
	test("is where the clip ends in the file it knows", () => {
		expect(usedSeconds(clip({ sourceDuration: ticks(30), trimEnd: ticks(10) }))).toBeCloseTo(20, 3);
		expect(usedSeconds(clip({ sourceDuration: ticks(30), trimStart: ticks(4), trimEnd: ticks(10), retime: { rate: 2 } }))).toBeCloseTo(20, 3);
	});

	test("counts the speed of a clip whose file length was never remembered", () => {
		expect(usedSeconds(clip())).toBeCloseTo(5, 3);
		expect(usedSeconds(clip({ retime: { rate: 2 } }))).toBeCloseTo(10, 3);
		expect(usedSeconds(clip({ retime: { rate: 0.5 } }))).toBeCloseTo(2.5, 3);
		expect(usedSeconds(clip({ trimStart: ticks(2), retime: { rate: 2 } }))).toBeCloseTo(12, 3);
	});

	test("a clip that is not a picture or a sound is measured as it stands", () => {
		const text: TextElement = { id: "t", type: "text", name: "t", startTime: ticks(0), duration: ticks(5), trimStart: ticks(0), trimEnd: ticks(0), params: {} };
		expect(usedSeconds(text)).toBeCloseTo(5, 3);
	});
});

describe("replacing an imported file", () => {
	async function setup() {
		const [{ EditorCore }, { buildDefaultScene }, nodes, { useNodesStore }, storage, processing, actions] = await Promise.all([
			import("@/core"), import("@/timeline/scenes"), import("@/nodes/model"), import("@/nodes/store"),
			import("@/services/storage/service"), import("@/media/processing"), import("../media-actions"),
		]);
		EditorCore.reset();
		useNodesStore.getState().unload();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const shot = buildDefaultScene({ name: "Main", isMain: true });
		shot.tracks.main.elements = [clip({ name: "Original", aiOff: "derived" })];
		const board = nodes.emptyBoard("Board");
		const source = nodes.makeNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: "m" } });
		board.nodes = [source];
		const doc = { v: 1 as const, shown: board.id, list: [board] };
		const project = {
			metadata: { id: "origin-project", name: "Original project", duration: ticks(5), createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [shot],
			currentSceneId: shot.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color" as const, color: "#000000" } },
			version: 1,
			boards: doc,
		};
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes: [shot], activeSceneId: shot.id });
		const old = { id: "m", name: "Original", file: new File(["old"], "original.mov"), type: "video" as const, duration: 8 };
		const derived = {
			id: "derived", name: "Applied effect", file: new File(["rendered"], "rendered.mov"), type: "video" as const, duration: 8,
			neural: { effect: "ai.autoColor", key: "stored", label: "AI color correction", params: {}, sourceId: old.id, originalId: old.id, offset: 0 },
		};
		const replacement = { name: "Replacement", file: new File(["new"], "replacement.mov"), type: "video" as const, duration: 12 };
		editor.media.setAssets({ assets: [old, derived] });
		return { editor, old, derived, replacement, actions, useNodesStore, project, doc, processing, storage: storage.storageService };
	}

	test("keeps the stored editing source for rendered effects and updates opened or saved boards with one undo", async () => {
		const { editor, old, replacement, actions, useNodesStore, project, doc, processing, storage } = await setup();
		const decode = spyOn(processing, "processMediaAssets").mockResolvedValue([replacement]);
		const save = spyOn(storage, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		const changeVisibility = spyOn(storage, "setMediaEphemeral").mockResolvedValue(undefined);
		try {
			useNodesStore.getState().openFor(project.metadata.id, doc);
			const added = await actions.replaceMediaFile(editor, old.id, replacement.file);
			expect(editor.scenes.getActiveScene().tracks.main.elements[0]).toMatchObject({ mediaId: added.id, aiOff: undefined });
			expect(editor.media.getAssets().find((asset) => asset.id === old.id)).toMatchObject({ ephemeral: true });
			expect(editor.project.getActiveOrNull()?.boards?.list[0].nodes[0].source).toEqual({ from: "media", id: added.id });
			expect(useNodesStore.getState().doc?.list[0].nodes[0].output?.mediaId).toBe(added.id);
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks.main.elements[0]).toMatchObject({ mediaId: old.id, aiOff: "derived" });
			expect(editor.project.getActiveOrNull()?.boards?.list[0].nodes[0].source).toEqual({ from: "media", id: old.id });
			editor.command.redo();
			expect(useNodesStore.getState().doc?.list[0].nodes[0].source).toEqual({ from: "media", id: added.id });
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(changeVisibility.mock.calls.map(([request]) => request.ephemeral)).toEqual([true, undefined, true]);
		} finally {
			useNodesStore.getState().unload();
			decode.mockRestore();
			save.mockRestore();
			changeVisibility.mockRestore();
		}
	});

	test("does not install or record an edit in a duplicate project with identical media IDs", async () => {
		const { editor, old, replacement, actions, project, processing, storage } = await setup();
		const pending = Promise.withResolvers<typeof replacement[]>();
		const decode = spyOn(processing, "processMediaAssets").mockReturnValue(pending.promise);
		const save = spyOn(storage, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		try {
			const editing = actions.replaceMediaFile(editor, old.id, replacement.file, project.metadata.id);
			editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "duplicated-project" } } });
			pending.resolve([replacement]);
			await expect(editing).rejects.toThrow("This file is no longer in Media.");
			expect(save).not.toHaveBeenCalled();
			expect(editor.scenes.getActiveScene().tracks.main.elements[0]).toMatchObject({ mediaId: old.id });
			expect(editor.command.depth()).toBe(0);
		} finally {
			decode.mockRestore();
			save.mockRestore();
		}
	});

	test("saves the original bytes and original extension when Media is showing a converted editing copy", async () => {
		const { editor, old, actions } = await setup();
		const originalFile = new File(["native Camera RAW essence"], "camera.mxf", { type: "application/mxf" });
		const asset = { ...old, name: "Camera footage.mp4" };
		editor.media.rememberEditingOriginal({ of: asset, file: originalFile });
		expect(actions.mediaCopy(editor, asset)).toEqual({ file: originalFile, name: "Camera footage.mxf" });
	});
});
