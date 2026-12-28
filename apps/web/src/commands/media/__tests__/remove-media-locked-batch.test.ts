import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let elementUtils: typeof import("@/timeline/element-utils");
let locks: typeof import("@/timeline/track-lock");
let removal: typeof import("../remove-media-asset");
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	elementUtils = await import("@/timeline/element-utils");
	locks = await import("@/timeline/track-lock");
	removal = await import("../remove-media-asset");
	wasm = await import("@/wasm");
});

function fixture({ locked = true } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Synthetic", isMain: true });
	const id = crypto.randomUUID();
	const project = {
		metadata: { id, name: "Fixture", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: [scene], currentSceneId: scene.id });
	const assets: MediaAsset[] = ["free", "in-use"].map(name => ({ id: name, name: name+".png", type: "image", file: new File([name], name+".png", {type:"image/png"}) }));
	editor.media.setAssets({ assets });
	const trackId = scene.tracks.main.id;
	editor.timeline.insertElement({
		element: elementUtils.buildElementFromMedia({ mediaId: "in-use", mediaType: "image", name: "Used image", duration: wasm.mediaTimeFromSeconds({ seconds: 5 }), startTime: wasm.mediaTimeFromSeconds({ seconds: 0 }) }),
		placement: {mode:"explicit", trackId},
	});
	if (locked) {
		locks.toggleTrackLock(editor, trackId);
		locks.toggleTrackLock(editor, trackId);
		editor.command.undo(); // locked, with a genuine redoable unlock queued
	}
	let changes = 0;
	const unlisten = editor.media.subscribe(() => changes++);
	const snapshot = () => ({
		assets: editor.media.getAssets().map(asset => ({ id: asset.id, file: asset.file, ephemeral: asset.ephemeral })),
		tracks: JSON.parse(JSON.stringify(editor.scenes.getActiveScene().tracks)),
		selection: editor.selection.getSnapshot(),
		depth: editor.command.depth(),
		redo: editor.command.canRedo(),
		journal: assets.map(asset => removal.isHeldForRemoval(id,asset.id)),
	});
	const close = () => {
		unlisten();
		for (const asset of assets) removal.holdOutOfUseMedia(id,asset.id,false);
		core.EditorCore.reset();
	};
	return { editor, id, snapshot, changes: () => changes, close };
}

test("Delete of a file used on a locked track must reject without an empty history step or loss of Redo", () => {
	const f = fixture();
	try {
		const before = f.snapshot();
		expect(before.redo).toBe(true);
		f.editor.media.removeMediaAsset({ projectId: f.id, id: "in-use" });
		expect(f.editor.command.getLastCommitStatus()).toBe("rejected");
		expect(f.snapshot()).toEqual(before);
		expect(f.changes()).toBe(0);
	} finally { f.close(); }
});

test.each([["free", "in-use"], ["in-use", "free"]])("a multi-file Delete with a locked use (%j) cannot partially remove any file", (first, second) => {
	const f = fixture();
	try {
		const before = f.snapshot();
		f.editor.media.removeMediaAssets({ projectId: f.id, ids: [first, second] });
		expect(f.snapshot().assets.map(asset => asset.id)).toEqual(before.assets.map(asset => asset.id));
		expect(f.editor.command.getLastCommitStatus()).toBe("rejected");
		expect(f.snapshot()).toEqual(before);
		expect(f.changes()).toBe(0);
	} finally { f.close(); }
});

test("a stale Delete addressed to another project with the same asset ID must not record an undo step", () => {
	const f = fixture({ locked: false });
	try {
		const before = f.snapshot();
		f.editor.media.removeMediaAsset({ projectId: "stale-project", id: "in-use" });
		expect(f.editor.command.getLastCommitStatus()).toBe("rejected");
		expect(f.snapshot()).toEqual(before);
		expect(f.changes()).toBe(0);
	} finally { f.close(); }
});

test("a missing selected asset invalidates a pending multi-file Delete before changing any live file", () => {
	const f = fixture({ locked: false });
	try {
		const before = f.snapshot();
		f.editor.media.removeMediaAssets({ projectId: f.id, ids: ["free", "missing"] });
		expect(f.editor.command.getLastCommitStatus()).toBe("unchanged");
		expect(f.snapshot()).toEqual(before);
		expect(f.changes()).toBe(0);
	} finally { f.close(); }
});

test("ordinary multi-file Delete, Undo and Redo still restore and remove both files and the clip as one step", () => {
	const f = fixture({ locked: false });
	try {
		const before = f.snapshot();
		f.editor.media.removeMediaAssets({ projectId: f.id, ids: ["free", "in-use"] });
		expect(f.editor.command.getLastCommitStatus()).toBe("committed");
		expect(f.snapshot().assets).toEqual([]);
		expect(f.snapshot().tracks.main.elements).toEqual([]);
		expect(f.snapshot().depth).toBe(before.depth+1);
		expect(f.snapshot().journal).toEqual([true,true]);
		f.editor.command.undo();
		const { redo: _beforeRedo, ...beforeStable } = before;
		const { redo: _afterRedo, ...afterStable } = f.snapshot();
		expect(afterStable).toEqual(beforeStable);
		f.editor.command.redo();
		expect(f.snapshot().assets).toEqual([]);
		expect(f.snapshot().tracks.main.elements).toEqual([]);
		expect(f.snapshot().journal).toEqual([true,true]);
		expect(f.snapshot().depth).toBe(before.depth+1);
	} finally { f.close(); }
});


test("a file referenced in another locked sequence remains a hidden dependency rather than losing that sequence's clip", async () => {
	const f = fixture({ locked: false });
	const storage = (await import("@/services/storage/service")).storageService;
	const write = spyOn(storage, "setMediaEphemeral").mockResolvedValue(undefined);
	try {
		const active = f.editor.scenes.getActiveScene();
		const other = {
			...active, id: "other-sequence", isMain: false,
			tracks: {
				...active.tracks, main: {
					...active.tracks.main, id: "other-track", locked: true,
					elements: active.tracks.main.elements.map(element => ({ ...element, id: "other-clip" })),
				},
			},
		};
		f.editor.scenes.setScenes({ scenes: [active, other], activeSceneId: active.id });
		const savedOther = JSON.parse(JSON.stringify(other.tracks));
		f.editor.media.removeMediaAssets({ projectId: f.id, ids: ["free", "in-use"] });
		expect(f.editor.command.getLastCommitStatus()).toBe("committed");
		expect(f.snapshot().assets.map(a => [a.id,a.ephemeral])).toEqual([["in-use",true]]);
		expect(f.snapshot().tracks.main.elements).toEqual([]);
		expect(f.editor.scenes.getScenes().find(s => s.id === other.id)?.tracks).toEqual(savedOther);
		expect(f.snapshot().journal).toEqual([true,false]);
		f.editor.command.undo();
		expect(f.snapshot().assets.map(a => a.id)).toEqual(["free","in-use"]);
		expect(f.snapshot().tracks.main.elements).toEqual(active.tracks.main.elements);
		expect(f.editor.scenes.getScenes().find(s => s.id === other.id)?.tracks).toEqual(savedOther);
		await new Promise(resolve => setTimeout(resolve,0));
		expect(write.mock.calls.map(([request]) => request.ephemeral)).toEqual([true,undefined]);
	} finally { write.mockRestore(); f.close(); }
});
