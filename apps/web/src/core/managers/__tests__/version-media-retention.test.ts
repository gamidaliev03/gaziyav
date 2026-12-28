import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
import { isMediaPoolAsset } from "@/media/visibility";

let core: typeof import("@/core");
let storage: typeof import("@/services/storage/service");
let scenes: typeof import("@/timeline/scenes");
let versions: typeof import("@/project/versions");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	storage = await import("@/services/storage/service");
	scenes = await import("@/timeline/scenes");
	versions = await import("@/project/versions");
});
afterEach(() => { mock.restore(); core.EditorCore.peekInstance()?.save.stop(); core.EditorCore.reset(); });

test("opening today's edit preserves the hidden old processed clip required by a retained version", async () => {
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const id = crypto.randomUUID();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const project = {
		metadata: { id, name: "Synthetic edit", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: scene.id });

	const oldAt = Date.now() - 10 * 24 * 3600 * 1000;
	const oldClip: MediaAsset = {
		id: "backup-ai-enhance", name: "Old processed clip", type: "video",
		file: new File(["previous processed pixels"], "enhance.mp4", { lastModified: oldAt, type: "video/mp4" }),
		neural: { effect: "ai.enhance", key: "v1", label: "Enhance", scope: "clip", sourceId: "camera", originalId: "camera", offset: 0, params: {} },
	};
	const source: MediaAsset = { id: "camera", name: "Original", type: "video", file: new File(["camera bytes"], "camera.mp4") };
	const mediaOnDisk = new Map([["camera", source], [oldClip.id, oldClip]]);

	// Construct a valid retained timeline from before the enhancement was removed.
	const serialized = storage.storageService.serializeProject({ project });
	serialized.scenes![0].tracks.main.elements = [{
		id: "old-timeline-clip", name: "Old enhanced shot", type: "video", mediaId: oldClip.id,
		startTime: 0, duration: 120_000, trimStart: 0, trimEnd: 0, params: {},
	} as never];
	spyOn(editor.project, "listVersions").mockResolvedValue([{ projectId: id, createdAt: oldAt, reason: "before-join", project: serialized }]);
	spyOn(editor.project, "loadAllProjects").mockResolvedValue();
	spyOn(editor.save, "flush").mockResolvedValue(true);
	spyOn(storage.storageService, "loadAllMediaAssets").mockImplementation(async () => [...mediaOnDisk.values()]);
	const deleteFile = spyOn(storage.storageService, "deleteMediaAsset").mockImplementation(async ({ id: mediaId }) => { mediaOnDisk.delete(mediaId); });
	const copied = new Map<string, File>();
	spyOn(storage.storageService, "saveMediaAsset").mockImplementation(async ({ projectId, mediaAsset }) => {
		expect(projectId).not.toBe(id);
		copied.set(mediaAsset.id, mediaAsset.file);
		return { inPlace: false };
	});
	const publish = spyOn(storage.storageService, "saveSerializedProject").mockResolvedValue();

	// Real opening path invokes media retention/GC; current timeline no longer refers to oldClip.
	await editor.media.loadProjectMedia({ projectId: id, opening: true });
	// Real "Open Version as Copy" then reads the same backing files.
	const copyId = await versions.openVersionAsCopy(id, { where: "browser", key: String(oldAt), at: oldAt, reason: "before-join" }, "Restored copy");
	expect(copyId).toBeTruthy();
	expect(await copied.get(oldClip.id)?.text()).toBe("previous processed pixels");
	expect(mediaOnDisk.has(oldClip.id)).toBe(true);
	expect(deleteFile).not.toHaveBeenCalled();
	expect(publish.mock.calls[0][0].serialized.scenes?.[0].tracks.main.elements[0]).toMatchObject({ mediaId: oldClip.id });
	// The old derived result stays available by media ID, but never returns as a visible duplicate tile.
	expect(editor.media.getAssets().filter(isMediaPoolAsset).map(a => a.id)).toEqual(["camera"]);
	expect(editor.media.getAssets().some(a => a.id === oldClip.id)).toBe(true);
});
