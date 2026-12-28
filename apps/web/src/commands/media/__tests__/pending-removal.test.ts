import { beforeAll, afterEach, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";

let core: typeof import("@/core");
let storage: typeof import("@/services/storage/service");
let scenes: typeof import("@/timeline/scenes");
let removal: typeof import("../remove-media-asset");
let recovery: typeof import("@/services/storage/recovery");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	storage = await import("@/services/storage/service");
	scenes = await import("@/timeline/scenes");
	removal = await import("../remove-media-asset");
	recovery = await import("@/services/storage/recovery");
});
afterEach(() => {
	mock.restore();
	core.EditorCore.reset();
});

function fixture() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const id = crypto.randomUUID();
	const project = {
		metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31,
		timelineModel: 1,
		scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: scene.id });
	return { editor, project, id };
}

function asset(id: string, name: string, extra?: Partial<MediaAsset>): MediaAsset {
	return { id, name, type: "image", file: new File([id], name, { type: "image/png" }), ...extra };
}

function storageHarness(project: TProject, entries: MediaAsset[]) {
	spyOn(recovery.projectBackups, "list").mockResolvedValue([]);
	const service = storage.storageService;
	const disk = new Map(entries.map(a => [a.id, a]));
	spyOn(service, "loadProject").mockResolvedValue({ project });
	spyOn(service, "loadMediaMetadata").mockImplementation(async ({ id }) => {
		const a = disk.get(id);
		return a ? { ...a, size: a.file.size, lastModified: a.file.lastModified } : null;
	});
	const erase = spyOn(service, "deleteMediaAsset").mockImplementation(async ({ id }) => { disk.delete(id); });
	spyOn(service, "loadAllMediaAssets").mockImplementation(async () => [...disk.values()]);
	return { disk, erase };
}

test("Relink-style in-session media refresh keeps deferred source and its original for Undo without resurrecting the tile", async () => {
	const { editor, project, id } = fixture();
	const preview = asset("preview", "preview.png");
	const original = editor.media.rememberEditingOriginal({ of: preview, file: new File(["original"], "preview.heic") });
	const recovered = asset("restored", "relinked.png");
	editor.media.setAssets({ assets: [preview] });
	const { disk, erase } = storageHarness(project, [preview, original, recovered]);
	try {
		editor.media.removeMediaAsset({ projectId: id, id: preview.id });
		expect(editor.media.getAssets()).toEqual([]);
		await editor.media.loadProjectMedia({ projectId: id, sessionToken: editor.media.getSessionToken() });
		expect(erase).not.toHaveBeenCalled();
		expect(editor.media.getAssets().map(a => a.id)).toEqual(["restored"]);
		// A second refresh temporarily can't read the retained original row. The live
		// original still belongs to the undoable removal and must stay available.
		spyOn(storage.storageService, "loadAllMediaAssets").mockResolvedValueOnce([preview, recovered]);
		await editor.media.loadProjectMedia({ projectId: id, sessionToken: editor.media.getSessionToken() });
		editor.command.undo();
		expect(editor.media.getAssets().map(a => a.id)).toEqual(["preview", "restored"]);
		expect(await editor.media.getAssets()[0].file.text()).toBe("preview");
		expect(editor.media.getEditingOriginal("preview")?.id).toBe(original.id);
		expect(disk.has("preview") && disk.has(original.id)).toBe(true);
	} finally {
		removal.holdOutOfUseMedia(id, preview.id, false);
		removal.holdOutOfUseMedia(id, original.id, false);
	}
});

test("opening after a transient delete failure does not resurrect the removed asset and retries on next opening", async () => {
	const { editor, project, id } = fixture();
	const removed = asset("pending", "removed.png");
	const kept = asset("kept", "kept.png");
	const { disk, erase } = storageHarness(project, [removed, kept]);
	erase.mockRejectedValueOnce(new Error("transient browser storage failure"));
	removal.holdOutOfUseMedia(id, removed.id, true);
	try {
		await editor.media.loadProjectMedia({ projectId: id, opening: true });
		expect(disk.has(removed.id)).toBe(true);
		expect(editor.media.getAssets().map(a => a.id)).toEqual(["kept"]);
		await editor.media.loadProjectMedia({ projectId: id, opening: true });
		expect(disk.has(removed.id)).toBe(false);
		expect(editor.media.getAssets().map(a => a.id)).toEqual(["kept"]);
		expect(erase).toHaveBeenCalledTimes(2);
	} finally {
		removal.holdOutOfUseMedia(id, removed.id, false);
	}
});

test("leaving with partial deletion failure retries only the failed row, keeping live media", async () => {
	const { editor, project, id } = fixture();
	const failed = asset("failed", "failed.png");
	const removed = asset("clear", "clear.png");
	const kept = asset("kept", "kept.png");
	editor.media.setAssets({ assets: [kept] });
	const { disk, erase } = storageHarness(project, [failed, removed, kept]);
	erase.mockRejectedValueOnce(new Error("transient storage delete failure"));
	for (const a of [failed, removed, kept]) removal.holdOutOfUseMedia(id, a.id, true);
	try {
		await removal.flushRemovedMedia(id);
		expect(erase.mock.calls.map(([arg]) => arg.id)).toEqual(["failed", "clear"]);
		expect(removal.isHeldForRemoval(id, failed.id)).toBe(true);
		expect(removal.isHeldForRemoval(id, removed.id)).toBe(false);
		expect(removal.isHeldForRemoval(id, kept.id)).toBe(false);
		await editor.media.loadProjectMedia({ projectId: id, opening: true });
		expect([...disk.keys()]).toEqual(["kept"]);
		expect(editor.media.getAssets().map(a => a.id)).toEqual(["kept"]);
		expect(erase.mock.calls.map(([arg]) => arg.id)).toEqual(["failed", "clear", "failed"]);
	} finally {
		for (const a of [failed, removed, kept]) removal.holdOutOfUseMedia(id, a.id, false);
	}
});

test("a temporary metadata-read failure during cleanup cannot blank the unrelated Media library", async () => {
	const { editor, project, id } = fixture();
	const pending = asset("pending", "pending.png");
	const kept = asset("kept", "kept.png");
	const { disk, erase } = storageHarness(project, [pending, kept]);
	spyOn(storage.storageService, "loadMediaMetadata").mockRejectedValueOnce(new Error("transient metadata read failure"));
	removal.holdOutOfUseMedia(id, pending.id, true);
	try {
		await editor.media.loadProjectMedia({ projectId: id, opening: true });
		expect(erase).not.toHaveBeenCalled();
		expect(editor.media.getAssets().map(a => a.id)).toEqual(["kept"]);
		expect(disk.has("pending")).toBe(true);
		await editor.media.loadProjectMedia({ projectId: id, opening: true });
		expect(erase).toHaveBeenCalledTimes(1);
		expect([...disk.keys()]).toEqual(["kept"]);
	} finally {
		removal.holdOutOfUseMedia(id, pending.id, false);
	}
});
