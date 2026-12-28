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

test("hiding a source required by a board during background proxy preparation cannot resurrect it on disk", async () => {
	const { editor, manager, id } = fixture();
	const nodes = await import("@/nodes/model");
	const board = nodes.emptyBoard("Proxy ownership test");
	board.nodes = [nodes.makeNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: "shared-id" } })];
	editor.project.setActiveProject({ project: { ...editor.project.getActiveOrNull()!, boards: { v: 1, shown: board.id, list: [board] } } });
	const media = asset("camera.mp4"), source = media.file;
	editor.media.setAssets({ assets: [media] });
	const service = storage.storageService;
	type Record = import("@/services/storage/types").MediaAssetData;
	const files = new Map<string, File>(), metadata = new Map<string, Record>();
	const ready = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	spyOn(service as unknown as { getProjectMediaAdapters: () => unknown }, "getProjectMediaAdapters").mockReturnValue({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => {
				if (key !== media.id) { ready.resolve(); await release.promise; }
				files.set(key, value);
			},
			remove: async (key: string) => { files.delete(key); },
			removeLeftovers: async () => 0,
		},
		mediaMetadataAdapter: {
			get: async (key: string) => metadata.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: Record }) => { metadata.set(key, value); },
			remove: async (key: string) => { metadata.delete(key); },
			list: async () => [...metadata.keys()],
		},
	});
	spyOn(service as unknown as { copyToDisk: () => void }, "copyToDisk").mockImplementation(() => {});
	await service.saveMediaAsset({ projectId: id, mediaAsset: media });
	const pending = manager.swapInEditingCopy({ projectId: id, asset: media, copy: new File(["proxy"], "proxy.mp4") });
	try {
		await ready.promise;
		// Actual Media -> Delete keeps the source hidden because the board still references it.
		editor.media.removeMediaAsset({ projectId: id, id: media.id });
		expect(editor.media.getAssets()[0]).toMatchObject({ id: media.id, ephemeral: true });
		for (let i = 0; i < 20 && !metadata.get(media.id)?.ephemeral; i++) await new Promise(resolve => setTimeout(resolve, 1));
		expect(metadata.get(media.id)?.ephemeral).toBe(true);
		release.resolve();
		const swapped = await pending;
		// A superseded optional proxy is not allowed to undo the visibility edit or replace source bytes.
		expect(metadata.get(media.id)?.ephemeral).toBe(true);
		expect(files.get(media.id)).toBe(source);
		expect(swapped).toBe(false);
		expect(editor.media.getAssets()[0].file).toBe(source);
		editor.command.undo();
		expect(editor.media.getAssets()[0].ephemeral).toBeUndefined();
		expect(editor.media.getAssets()[0].file).toBe(source);
	} finally {
		release.resolve();
		await pending.catch(() => {});
		// Let the actual Undo visibility write settle before restoring fixture adapters.
		await new Promise(resolve => setTimeout(resolve, 0));
	}
});

test("deleting a media item while its original is being saved cancels the optional proxy without mutating its Undo snapshot", async () => {
	const { editor, manager, id } = fixture();
	const media = asset("remove-before-proxy.mp4"), source = media.file;
	editor.media.setAssets({ assets: [media] });
	const started = Promise.withResolvers<void>();
	const saveOriginal = Promise.withResolvers<{ inPlace: boolean }>();
	const saves = spyOn(storage.storageService, "saveMediaAsset")
		.mockImplementationOnce(async () => { started.resolve(); return saveOriginal.promise; })
		.mockResolvedValue({ inPlace: false });
	const pending = manager.swapInEditingCopy({ projectId: id, asset: media, copy: new File(["old proxy"], "proxy.mp4") });
	try {
		await started.promise;
		editor.media.removeMediaAsset({ projectId: id, id: media.id });
		expect(editor.media.getAssets()).toEqual([]);
		saveOriginal.resolve({ inPlace: false });
		expect(await pending).toBe(false);
		expect(saves).toHaveBeenCalledTimes(1);
		expect(editor.media.getAssets()).toEqual([]);
		editor.command.undo();
		expect(editor.media.getAssets()[0].file).toBe(source);
		expect(editor.media.getEditingOriginal(media.id)?.file).toBe(source);
	} finally {
		saveOriginal.resolve({ inPlace: false });
		await pending.catch(() => {});
		const { holdOutOfUseMedia } = await import("@/commands/media/remove-media-asset");
		holdOutOfUseMedia(id, media.id, false);
		const original = editor.media.getEditingOriginal(media.id);
		if (original) holdOutOfUseMedia(id, original.id, false);
	}
});

async function duringProxyWrite() {
	const { editor, manager, id } = fixture();
	const media = asset("camera-before-proxy.mp4");
	const source = media.file, copy = new File(["editing copy"], "proxy.mp4", { type: "video/mp4" });
	editor.media.setAssets({ assets: [media] });
	const service = storage.storageService;
	type Metadata = import("@/services/storage/types").MediaAssetData;
	const files = new Map<string, File>(), metadata = new Map<string, Metadata>();
	const ready = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	spyOn(service as unknown as { getProjectMediaAdapters: () => unknown }, "getProjectMediaAdapters").mockReturnValue({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => {
				if (key === media.id && value === copy) { ready.resolve(); await release.promise; }
				files.set(key, value);
			},
			remove: async (key: string) => { files.delete(key); },
		},
		mediaMetadataAdapter: {
			get: async (key: string) => metadata.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: Metadata }) => { metadata.set(key, value); },
			remove: async (key: string) => { metadata.delete(key); },
			list: async () => [...metadata.keys()],
		},
	});
	spyOn(service as unknown as { copyToDisk: () => void }, "copyToDisk").mockImplementation(() => {});
	await service.saveMediaAsset({ projectId: id, mediaAsset: media });
	const pending = manager.swapInEditingCopy({ projectId: id, asset: media, copy });
	await ready.promise;
	return { editor, manager, id, media, source, copy, files, metadata, release, pending };
}

test("Undo during the actual proxy write follows the committed copy instead of a stale source File", async () => {
	const { editor, id, media, source, copy, files, release, pending } = await duringProxyWrite();

	try {
		// The original backup is already persisted; this gate holds the actual proxy file replacement.
		const original = editor.media.getEditingOriginal(media.id)!;
		expect(files.get(original.id)).toBe(source);
		editor.media.removeMediaAsset({ projectId: id, id: media.id });
		editor.command.undo();
		const restored = editor.media.getAssets()[0];
		expect(restored).not.toBe(media);
		expect(restored.file).toBe(source);
		release.resolve();
		expect(await pending).toBe(true);
		expect(files.get(media.id)).toBe(copy);
		expect(editor.media.getAssets()[0]).toBe(restored);
		expect(editor.media.getAssets()[0].file).toBe(copy);
		expect(await (await fetch(restored.url!)).text()).toBe("editing copy");
		expect(editor.media.getEditingOriginal(media.id)?.file).toBe(source);
	} finally {
		release.resolve();
		await pending.catch(() => {});
		const { holdOutOfUseMedia } = await import("@/commands/media/remove-media-asset");
		holdOutOfUseMedia(id, media.id, false);
		const original = editor.media.getEditingOriginal(media.id);
		if (original) holdOutOfUseMedia(id, original.id, false);
	}
});


test("a clip deleted during actual proxy commit stays hidden, and later Undo reads the committed copy", async () => {
	const { editor, id, media, source, copy, files, release, pending } = await duringProxyWrite();
	try {
		editor.media.removeMediaAsset({ projectId: id, id: media.id });
		expect(editor.media.getAssets()).toEqual([]);
		release.resolve();
		await pending;
		expect(files.get(media.id)).toBe(copy);
		expect(editor.media.getAssets()).toEqual([]);
		editor.command.undo();
		const restored = editor.media.getAssets()[0];
		expect(restored.file).toBe(copy);
		expect(await (await fetch(restored.url!)).text()).toBe("editing copy");
		expect(editor.media.getEditingOriginal(media.id)?.file).toBe(source);
	} finally {
		release.resolve();
		await pending.catch(() => {});
		const { holdOutOfUseMedia } = await import("@/commands/media/remove-media-asset");
		holdOutOfUseMedia(id, media.id, false);
		const original = editor.media.getEditingOriginal(media.id);
		if (original) holdOutOfUseMedia(id, original.id, false);
	}
});

test("several rename snapshots from before the committed proxy retain names and all use the same current bytes", async () => {
	const { editor, media, copy, release, pending } = await duringProxyWrite();
	const { renameMedia } = await import("@/complete/media-actions");
	try {
		expect(renameMedia(editor, media.id, "First name")).toBe(true);
		expect(renameMedia(editor, media.id, "Second name")).toBe(true);
		release.resolve();
		expect(await pending).toBe(true);
		expect(editor.media.getAssets()[0]).toMatchObject({ name: "Second name", file: copy });
		editor.command.undo();
		expect(editor.media.getAssets()[0]).toMatchObject({ name: "First name", file: copy });
		expect(await (await fetch(editor.media.getAssets()[0].url!)).text()).toBe("editing copy");
		editor.command.undo();
		expect(editor.media.getAssets()[0]).toMatchObject({ name: "camera-before-proxy.mp4", file: copy });
		editor.command.redo();
		expect(editor.media.getAssets()[0]).toMatchObject({ name: "First name", file: copy });
	} finally {
		release.resolve();
		await pending.catch(() => {});
		await new Promise(resolve => setTimeout(resolve, 0));
	}
});

test("a different same-id source which took ownership during proxy commit is never repainted or reconnected to the old proxy", async () => {
	const { editor, id, media, release, pending } = await duringProxyWrite();
	const replacement = asset("new-owner.mp4");
	try {
		editor.media.setAssets({ assets: [replacement] });
		const original = editor.media.rememberEditingOriginal({ of: replacement, file: replacement.file });
		const saveNew = storage.storageService.saveMediaAsset({ projectId: id, mediaAsset: replacement });
		const clear = spyOn(cache.videoCache, "clearVideo").mockImplementation(() => {});
		release.resolve();
		expect(await pending).toBe(false);
		await saveNew;
		expect(clear).not.toHaveBeenCalled();
		expect(editor.media.getAssets()).toEqual([replacement]);
		expect(editor.media.getEditingOriginal(media.id)).toBe(original);
		expect(await (await storage.storageService.loadStoredMediaFile({ projectId: id, id: media.id, name: replacement.name }))?.text()).toBe("new-owner.mp4");
	} finally { release.resolve(); await pending.catch(() => {}); }
});

test("proxy replacement is refused when the separately saved original cannot be reopened", async () => {
	const { editor, manager, id } = fixture();
	const media = asset("camera-original-unreadable.mp4"), source = media.file;
	editor.media.setAssets({ assets: [media] });
	const saves = spyOn(storage.storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const load = spyOn(storage.storageService, "loadStoredMediaFile").mockResolvedValue(null);
	const result = await manager.swapInEditingCopy({ projectId: id, asset: media, copy: new File(["proxy"], "proxy.mp4") }).catch(error => error);
	expect(result).toBeInstanceOf(Error);
	expect(saves).toHaveBeenCalledTimes(1);
	expect(load).toHaveBeenCalledTimes(1);
	expect(editor.media.getAssets()[0].file).toBe(source);
});

test("a durable original is rebound before swapping the previous storage key; export no longer points to the old File", async () => {
	const { editor, manager, id } = fixture();
	const media = asset("camera-rebind.mp4"), source = media.file;
	const durable = new File([source], source.name, { type: source.type });
	const copy = new File(["proxy"], "proxy.mp4");
	editor.media.setAssets({ assets: [media] });
	const saves = spyOn(storage.storageService, "saveMediaAsset")
		.mockResolvedValueOnce({ inPlace: false })
		.mockImplementationOnce(async () => {
			expect(editor.media.getEditingOriginal(media.id)?.file).toBe(durable);
			return { inPlace: false };
		});
	const load = spyOn(storage.storageService, "loadStoredMediaFile").mockResolvedValue(durable);
	expect(await manager.swapInEditingCopy({ projectId: id, asset: media, copy })).toBe(true);
	expect(saves).toHaveBeenCalledTimes(2);
	expect(load).toHaveBeenCalledTimes(1);
	expect(editor.media.getAssets()[0].file).toBe(copy);
	const original = editor.media.getEditingOriginal(media.id)!;
	expect(original.file).not.toBe(source);
	expect(original.file).toBe(durable);
	expect(await (await fetch(original.url!)).text()).toBe("camera-rebind.mp4");
});
