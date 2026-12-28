import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";

let core: typeof import("@/core");
let storage: typeof import("@/services/storage/service");
let scenes: typeof import("@/timeline/scenes");
let cache: typeof import("@/services/video-cache/service");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	storage = await import("@/services/storage/service");
	scenes = await import("@/timeline/scenes");
	cache = await import("@/services/video-cache/service");
});
afterEach(() => { mock.restore(); core.EditorCore.reset(); });

function fixture() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const id = crypto.randomUUID();
	const project = {
		metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: scene.id });
	const manager = editor.media as unknown as {
		whenNotPlaying(signal: AbortSignal): Promise<void>;
		swapInEditingCopy(args: { projectId: string; asset: MediaAsset; copy: File; signal?: AbortSignal }): Promise<boolean>;
	};
	return { editor, manager, id };
}

const asset = (name: string): MediaAsset => ({
	id: "shared-id", type: "video", name, file: new File([name], name, { type: "video/mp4" }),
});

test("an already cancelled copy never subscribes to or waits for playback to pause", async () => {
	const { editor, manager } = fixture();
	spyOn(editor.playback, "getIsPlaying").mockReturnValue(true);
	const subscribe = spyOn(editor.playback, "subscribe").mockImplementation(() => () => {});
	const c = new AbortController();
	c.abort();
	const waiting = manager.whenNotPlaying(c.signal).then(() => "ready", (e) => e.name);
	const result = await Promise.race([waiting, new Promise<string>(resolve => setTimeout(() => resolve("stuck"), 15))]);
	expect(result).toBe("AbortError");
	expect(subscribe).not.toHaveBeenCalled();
});

test("a rejected old proxy save cannot remove an original registered by a reopened project session", async () => {
	const { editor, manager, id } = fixture();
	const old = asset("old.mp4");
	editor.media.setAssets({ assets: [old] });
	const started = Promise.withResolvers<void>();
	const save = Promise.withResolvers<{ inPlace: boolean }>();
	spyOn(storage.storageService, "saveMediaAsset").mockImplementationOnce(async () => { started.resolve(); return save.promise; });
	const pending = manager.swapInEditingCopy({ projectId: id, asset: old, copy: new File(["old proxy"], "proxy.mp4") }).catch(error => error);
	await started.promise;
	editor.media.clearAllAssets();
	const live = asset("reopened.mp4");
	editor.media.setAssets({ assets: [live] });
	const original = editor.media.rememberEditingOriginal({ of: live, file: new File(["reopened camera"], "actual.mov") });
	save.reject(new Error("old proxy storage failure"));
	expect(await pending).toBeInstanceOf(Error);
	expect(editor.media.getEditingOriginal(live.id)).toBe(original);
	expect(await editor.media.getEditingOriginal(live.id)?.file.text()).toBe("reopened camera");
	expect(editor.media.getAssets()).toEqual([live]);
});

test("a successful old proxy swap cannot clear the reopened session's cache or repaint it", async () => {
	const { editor, manager, id } = fixture();
	const old = asset("old.mp4");
	editor.media.setAssets({ assets: [old] });
	const started = Promise.withResolvers<void>();
	const firstSave = Promise.withResolvers<{ inPlace: boolean }>();
	const saves = spyOn(storage.storageService, "saveMediaAsset")
		.mockImplementationOnce(async () => { started.resolve(); return firstSave.promise; })
		.mockResolvedValue({ inPlace: false });
	const pending = manager.swapInEditingCopy({ projectId: id, asset: old, copy: new File(["old proxy"], "proxy.mp4") });
	await started.promise;
	editor.media.clearAllAssets();
	const live = asset("reopened.mp4");
	editor.media.setAssets({ assets: [live] });
	const original = editor.media.rememberEditingOriginal({ of: live, file: new File(["reopened camera"], "actual.mov") });
	const clear = spyOn(cache.videoCache, "clearVideo").mockImplementation(() => {});
	let changes = 0;
	const stop = editor.media.subscribe(() => { changes++; });
	try {
		firstSave.resolve({ inPlace: false });
		expect(await pending).toBe(false);
		expect(saves).toHaveBeenCalledTimes(1);
		expect(clear).not.toHaveBeenCalled();
		expect(changes).toBe(0);
		expect(editor.media.getEditingOriginal(live.id)).toBe(original);
		expect(editor.media.getAssets()).toEqual([live]);
	} finally { stop(); }
});

test("cancel during saving the editing original leaves the user's media unchanged and never writes the proxy", async () => {
	const { editor, manager, id } = fixture();
	const media = asset("camera.mp4");
	editor.media.setAssets({ assets: [media] });
	const originalFile = media.file;
	const c = new AbortController();
	const started = Promise.withResolvers<void>();
	const firstSave = Promise.withResolvers<{ inPlace: boolean }>();
	const saves = spyOn(storage.storageService, "saveMediaAsset")
		.mockImplementationOnce(async () => { started.resolve(); return firstSave.promise; })
		.mockResolvedValue({ inPlace: false });
	const pending = manager.swapInEditingCopy({ projectId: id, asset: media, copy: new File(["proxy"], "proxy.mp4"), signal: c.signal });
	await started.promise;
	c.abort();
	firstSave.resolve({ inPlace: false });
	expect(await pending).toBe(false);
	expect(saves).toHaveBeenCalledTimes(1);
	expect(editor.media.getAssets()[0].file).toBe(originalFile);
	expect(editor.media.getEditingOriginal(media.id)?.file).toBe(originalFile);
});
