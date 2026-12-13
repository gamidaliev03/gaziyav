import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { BatchCommand } from "@/commands/batch-command";
import { EditorCore } from "@/core";
import { scopedStorageKey } from "@/demo/flag";
import type { TProject } from "@/project/types";
import { storageService } from "@/services/storage/service";
import { buildDefaultScene } from "@/timeline/scenes";
import { mediaTime } from "@/wasm";

// Separate module instances model tabs sharing one origin. Never use a real browser profile.
const legacy = "gaziyav.removedMedia";
const rows = new Map<string, string>();
let fixture: EditorCore | undefined;
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const tab = (): Promise<typeof import("../remove-media-asset")> =>
	import(`../remove-media-asset.ts?tab=${crypto.randomUUID()}`);

beforeEach(() => {
	rows.clear();
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => rows.get(key) ?? null,
			setItem: (key: string, value: string) => rows.set(key, value),
			removeItem: (key: string) => rows.delete(key),
		},
	});
	spyOn(storageService, "loadMediaMetadata").mockResolvedValue(null);
});

afterEach(() => {
	if (fixture) {
		fixture.media.clearAllAssets();
		EditorCore.reset();
		fixture = undefined;
	}
	mock.restore();
	if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
	else Reflect.deleteProperty(globalThis, "localStorage");
});

function disk(project = { scenes: [] } as unknown as TProject) {
	spyOn(storageService, "loadProject").mockResolvedValue({ project });
	return spyOn(storageService, "deleteMediaAsset").mockResolvedValue();
}

test("two pre-existing tabs can remove the same media ID in separate projects", async () => {
	const remove = disk();
	const a = await tab();
	const b = await tab();
	a.holdOutOfUseMedia("A", "same", true);
	b.holdOutOfUseMedia("B", "same", true);
	expect([...rows.keys()]).toEqual(["A", "B"].map(id => scopedStorageKey(`${legacy}:${id}`)));
	const reopened = await tab();
	await reopened.purgeRemovedMedia("A");
	await reopened.purgeRemovedMedia("B");
	expect(remove.mock.calls.map(([args]) => args)).toEqual([
		{ projectId: "A", id: "same" }, { projectId: "B", id: "same" },
	]);
});

test("a stale tab cannot replay removal after the other project undoes it", async () => {
	const remove = disk();
	const a = await tab();
	a.holdOutOfUseMedia("A", "same", true);
	const b = await tab();
	a.holdOutOfUseMedia("A", "same", false);
	b.holdOutOfUseMedia("B", "same", true);
	await (await tab()).purgeRemovedMedia("A");
	expect(remove).not.toHaveBeenCalled();
});

test("legacy entries remain independent and an emptied legacy project never replays", async () => {
	const remove = disk();
	const previous = JSON.stringify({ A: ["restored"], B: ["discard", "discard"], C: ["later"] });
	rows.set(legacy, previous);
	const a = await tab();
	const b = await tab();
	a.holdOutOfUseMedia("A", "restored", false);
	await b.purgeRemovedMedia("B");
	const reopened = await tab();
	for (const id of ["A", "B", "C"]) await reopened.purgeRemovedMedia(id);
	expect(remove.mock.calls.map(([args]) => args)).toEqual([
		{ projectId: "B", id: "discard" }, { projectId: "C", id: "later" },
	]);
	expect(rows.get(legacy)).toBe(previous);
});

test("a blocked journal keeps undo in memory and saves pending IDs once writes resume", async () => {
	const remove = disk();
	const a = await tab();
	const blocked = spyOn(globalThis.localStorage, "setItem").mockImplementation(() => {
		throw new Error("quota exceeded");
	});
	a.holdOutOfUseMedia("A", "removed", true);
	a.holdOutOfUseMedia("A", "returned", true);
	a.holdOutOfUseMedia("A", "returned", false);
	blocked.mockRestore();
	a.holdOutOfUseMedia("A", "next", true);
	await (await tab()).purgeRemovedMedia("A");
	expect(remove.mock.calls.map(([args]) => args.id)).toEqual(["removed", "next"]);
});

test("an unfinished purge stays durable and retries only the failed file after reopening", async () => {
	const remove = disk();
	spyOn(console, "error").mockImplementation(() => {});
	const a = await tab();
	a.holdOutOfUseMedia("A", "ok", true);
	a.holdOutOfUseMedia("A", "retry", true);
	const started = Promise.withResolvers<void>();
	const pending = Promise.withResolvers<void>();
	remove.mockResolvedValueOnce().mockImplementationOnce(() => {
		started.resolve();
		return pending.promise;
	});
	const purging = a.purgeRemovedMedia("A");
	await started.promise;
	const durable = [...rows.values()].some(row => row.includes('"retry"'));
	pending.reject(new Error("storage unavailable"));
	await purging;
	await (await tab()).purgeRemovedMedia("A");
	await (await tab()).purgeRemovedMedia("A");
	expect(remove.mock.calls.map(([args]) => args.id)).toEqual(["ok", "retry", "retry"]);
	expect(durable).toBe(true);
});

test("overlapping cleanups do not delete twice or acknowledge a later redo", async () => {
	const remove = disk();
	const a = await tab();
	a.holdOutOfUseMedia("A", "clip", true);
	const started = Promise.withResolvers<void>();
	const pending = Promise.withResolvers<void>();
	remove.mockImplementationOnce(() => { started.resolve(); return pending.promise; });
	const first = a.purgeRemovedMedia("A");
	await started.promise;
	const second = a.purgeRemovedMedia("A");
	a.holdOutOfUseMedia("A", "clip", false);
	a.holdOutOfUseMedia("A", "clip", true);
	pending.resolve();
	await Promise.all([first, second]);
	expect(remove).toHaveBeenCalledTimes(1);
	await (await tab()).purgeRemovedMedia("A");
	expect(remove).toHaveBeenCalledTimes(2);
});

test("a malformed legacy journal cannot resurrect an undone removal", async () => {
	const remove = disk();
	rows.set(legacy, "{");
	const a = await tab();
	a.holdOutOfUseMedia("A", "clip", true);
	a.holdOutOfUseMedia("A", "clip", false);
	await (await tab()).purgeRemovedMedia("A");
	expect(remove).not.toHaveBeenCalled();
});

test("undo and a new removal during a slow read cannot join an earlier purge", async () => {
	const remove = disk();
	const a = await tab();
	a.holdOutOfUseMedia("A", "returned", true);
	const purging = a.purgeRemovedMedia("A");
	a.holdOutOfUseMedia("A", "returned", false);
	a.holdOutOfUseMedia("A", "later", true);
	await purging;
	expect(remove).not.toHaveBeenCalled();
	await (await tab()).purgeRemovedMedia("A");
	expect(remove).toHaveBeenCalledTimes(1);
	expect(remove).toHaveBeenCalledWith({ projectId: "A", id: "later" });
});

function activeProject() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	fixture = editor;
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	const zero = mediaTime({ ticks: 0 });
	const duration = mediaTime({ ticks: 120_000 });
	const asset = { id: "copy", type: "video" as const, name: "Cut", file: new File(["edit"], "cut.mp4") };
	scene.tracks.main.elements.push({
		id: "clip", type: "video", mediaId: asset.id, name: asset.name, startTime: zero, duration,
		trimStart: zero, trimEnd: zero, params: {},
	});
	const project: TProject = {
		metadata: { id: "A", name: "Test", duration, createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id, version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000" } },
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: scene.id });
	editor.media.setAssets({ assets: [asset] });
	const original = editor.media.rememberEditingOriginal({ of: asset, file: new File(["source"], "camera.mov") });
	return { editor, asset, original, project };
}

test("undo restores the clip and original, a failed exit deletion remains pending for this project only", async () => {
	const { editor, asset, original } = activeProject();
	const remove = disk();
	spyOn(console, "error").mockImplementation(() => {});
	const a = await tab();
	const command = new a.RemoveMediaAssetCommand({ projectId: "A", assetId: asset.id });
	editor.command.execute({ command });
	expect(editor.media.getAssets()).toHaveLength(0);
	expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(0);
	editor.command.undo();
	expect(await editor.media.getAssets()[0].file.text()).toBe("edit");
	expect(await editor.media.getEditingOriginal(asset.id)?.file.text()).toBe("source");
	expect(editor.scenes.getActiveScene().tracks.main.elements[0].id).toBe("clip");
	await (await tab()).purgeRemovedMedia("A");
	expect(remove).not.toHaveBeenCalled();
	editor.command.redo();
	remove.mockResolvedValueOnce().mockRejectedValueOnce(new Error("cannot delete"));
	await a.flushRemovedMedia("A");
	await (await tab()).purgeRemovedMedia("A");
	expect(remove.mock.calls.map(([args]) => args.id)).toEqual([asset.id, original.id, original.id]);
});

test("switching projects cannot flush or undo using another project's media", async () => {
	const { editor, asset, project } = activeProject();
	const remove = disk();
	const a = await tab();
	const command = new a.RemoveMediaAssetCommand({ projectId: "A", assetId: asset.id });
	command.execute();
	editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "B" } } });
	await a.flushRemovedMedia("A");
	command.undo();
	expect(remove).not.toHaveBeenCalled();
	expect(editor.media.getAssets()).toHaveLength(0);
	await (await tab()).purgeRemovedMedia("A");
	expect(remove).toHaveBeenCalledTimes(2);
});

test("nested composition clips and board sources are never deleted from a legacy journal", async () => {
	const remove = disk({
		scenes: [
			{ tracks: { main: { elements: [{ type: "graphic", params: { sceneId: "nested", compound: true } }] } } },
			{ id: "nested", nested: true, tracks: { main: { elements: [{ mediaId: "source" }] } } },
		],
		boards: { list: [{ nodes: [{ source: { from: "media", id: "board" } }] }] },
	} as unknown as TProject);
	rows.set(legacy, JSON.stringify({ A: ["source", "board", "unused"] }));
	await (await tab()).purgeRemovedMedia("A");
	expect(remove).toHaveBeenCalledTimes(1);
	expect(remove).toHaveBeenCalledWith({ projectId: "A", id: "unused" });
});

test("a file still listed after a failed purge remains pending through exit", async () => {
	const { editor, asset } = activeProject();
	editor.scenes.getActiveScene().tracks.main.elements = [];
	const remove = disk();
	spyOn(console, "error").mockImplementation(() => {});
	remove.mockRejectedValueOnce(new Error("temporarily unavailable"));
	const a = await tab();
	a.holdOutOfUseMedia("A", asset.id, true);
	await a.purgeRemovedMedia("A");
	await a.flushRemovedMedia("A");
	expect(remove).toHaveBeenCalledTimes(1);
	await (await tab()).purgeRemovedMedia("A");
	expect(remove).toHaveBeenCalledTimes(2);
});

test("removing a source used by another composition hides it and undo restores visibility", async () => {
	const { editor, asset, project } = activeProject();
	const nested = buildDefaultScene({ name: "Nested", isMain: false });
	nested.nested = true;
	nested.tracks.main.elements = project.scenes[0].tracks.main.elements;
	editor.scenes.setScenes({ scenes: [...project.scenes, nested], activeSceneId: project.currentSceneId });
	const remove = disk(project);
	const visibility = spyOn(storageService, "setMediaEphemeral").mockResolvedValue();
	const a = await tab();
	editor.command.execute({ command: new a.RemoveMediaAssetCommand({ projectId: "A", assetId: asset.id }) });
	expect(editor.media.getAssets()[0].ephemeral).toBe(true);
	editor.command.undo();
	expect(editor.media.getAssets()[0].ephemeral).toBeUndefined();
	await a.flushRemovedMedia("A");
	await new Promise(resolve => setTimeout(resolve, 0));
	expect(visibility.mock.calls.map(([entry]) => entry.ephemeral)).toEqual([true, undefined]);
	expect(remove).not.toHaveBeenCalled();
});

function sameNamePair() {
	const state = activeProject();
	const { editor, asset, original } = state;
	const neighbor = {
		...asset, id: "neighbor",
		file: new File(["peer"], asset.file.name, { lastModified: asset.file.lastModified }),
	};
	editor.media.setAssets({ assets: [asset, neighbor] });
	const otherOriginal = editor.media.rememberEditingOriginal({
		of: neighbor, file: new File(["second"], original.file.name),
	});
	const main = editor.scenes.getActiveScene().tracks.main;
	const clip = main.elements[0];
	if (clip.type !== "video") throw new Error("Missing video fixture");
	main.elements.push(
		{ ...clip, id: "keep", mediaId: neighbor.id, startTime: clip.duration },
		{ ...clip, id: "repeat", startTime: mediaTime({ ticks: 240_000 }) },
	);
	return { ...state, neighbor, otherOriginal, main };
}

test("remove, undo and redo address both cuts and the original by ID, even for identical filenames", async () => {
	const { editor, asset, original, neighbor, otherOriginal, main } = sameNamePair();
	const remove = disk();
	const a = await tab();
	const selected = [{ trackId: main.id, elementId: "repeat" }];
	editor.selection.setSelectedElements({ elements: selected });
	editor.command.execute({ command: new a.RemoveMediaAssetCommand({ projectId: "A", assetId: asset.id }) });
	expect(editor.scenes.getActiveScene().tracks.main.elements).toEqual([main.elements[1]]);
	expect(editor.media.getAssets()).toEqual([neighbor]);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks.main.elements).toEqual(main.elements);
	expect(editor.selection.getSelectedElements()).toEqual(selected);
	expect(await Promise.all(editor.media.getAssets().map(item => item.file.text()))).toEqual(["edit", "peer"]);
	expect(editor.media.getEditingOriginal(asset.id)).toBe(original);
	expect(editor.media.getEditingOriginal(neighbor.id)).toBe(otherOriginal);
	await a.flushRemovedMedia("A");
	expect(remove).not.toHaveBeenCalled();
	editor.command.redo();
	await a.flushRemovedMedia("A");
	expect(remove.mock.calls.map(([args]) => args.id)).toEqual([asset.id, original.id]);
	expect(editor.media.getAssets()[0]).toBe(neighbor);
	expect(editor.media.getEditingOriginal(neighbor.id)).toBe(otherOriginal);
});

for (const switchBefore of ["undo", "redo"]) {
	test(`a library-only removal cannot overwrite the timeline opened before ${switchBefore}`, async () => {
		const { editor, project, asset, main, neighbor } = sameNamePair();
		const other = buildDefaultScene({ name: "Other", isMain: false });
		other.tracks.main.elements = main.elements;
		main.elements = [];
		editor.scenes.setScenes({ scenes: [...project.scenes, other], activeSceneId: project.currentSceneId });
		const a = await tab();
		const remove = disk();
		spyOn(storageService, "setMediaEphemeral").mockResolvedValue();
		editor.command.execute({ command: new a.RemoveMediaAssetCommand({ projectId: "A", assetId: asset.id }) });
		expect(editor.media.getAssets()[0].ephemeral).toBe(true);
		if (switchBefore === "undo") await editor.scenes.switchToScene({ sceneId: other.id });
		editor.command.undo();
		expect(editor.media.getAssets()).toEqual([asset, neighbor]);
		if (switchBefore === "redo") await editor.scenes.switchToScene({ sceneId: other.id });
		expect(editor.scenes.getActiveScene().tracks).toEqual(other.tracks);
		editor.command.redo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(other.tracks);
		expect(editor.media.getAssets()[0].ephemeral).toBe(true);
		expect(editor.media.getAssets()[1]).toBe(neighbor);
		await a.flushRemovedMedia("A");
		expect(remove).not.toHaveBeenCalled();
	});
}

test("a locked dependency rejects the whole removal and leaves redo available", async () => {
	const { editor, asset, neighbor, main } = sameNamePair();
	main.elements = [main.elements[0]];
	main.locked = true;
	const a = await tab();
	const remove = disk();
	const commandFor = (assetId: string) => new a.RemoveMediaAssetCommand({ projectId: "A", assetId });
	editor.command.execute({ command: commandFor(neighbor.id) });
	editor.command.undo();
	editor.command.execute({ command: new BatchCommand([commandFor(neighbor.id), commandFor(asset.id)]) });
	expect(editor.media.getAssets().map(item => item.id)).toEqual([asset.id, neighbor.id]);
	expect(editor.command.getLastCommitStatus()).toBe("rejected");
	expect(editor.command.canRedo()).toBe(true);
	expect(editor.command.canUndo()).toBe(false);
	await a.flushRemovedMedia("A");
	expect(remove).not.toHaveBeenCalled();
});
