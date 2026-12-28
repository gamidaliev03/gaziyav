import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
import type { MediaAssetData } from "@/services/storage/types";

let core: typeof import("@/core");
let storage: typeof import("@/services/storage/service").storageService;
let scenes: typeof import("@/timeline/scenes");
beforeAll(async () => {
	await installOpenCutWasm();
	[core, scenes] = await Promise.all([import("@/core"), import("@/timeline/scenes")]);
	({ storageService: storage } = await import("@/services/storage/service"));
});
afterEach(() => { mock.restore(); core.EditorCore.reset(); });

const sample = async (file: string, name: string) => new File([
	await Bun.file(new URL("../../../relink/__tests__/fixtures/" + file, import.meta.url)).arrayBuffer(),
], name, { type: "video/mp4" });
const bytes = async (f: Blob) => new Uint8Array(await f.arrayBuffer());

async function fixture() {
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const id = crypto.randomUUID(), mediaId = "active-proxy";
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const project = {
		metadata: { id, name: "Proxy reopen", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 5, denominator: 1 }, canvasSize: { width: 96, height: 64 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	const open = async () => {
		editor.project.setActiveProject({ project });
		editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: scene.id });
		await editor.media.loadProjectMedia({ projectId: id, opening: true });
	};
	const source = await sample("camera-red.mp4", "Camera.mp4"), copy = await sample("relinked-green.mp4", "Proxy.mp4");
	const files = new Map<string, File>(), metadata = new Map<string, MediaAssetData>();
	const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	spyOn(storage as unknown as { getProjectMediaAdapters: () => unknown }, "getProjectMediaAdapters").mockReturnValue({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => {
				if (key === mediaId && value === copy) { entered.resolve(); await release.promise; }
				files.set(key, value);
			},
			remove: async (key: string) => { files.delete(key); },
			removeLeftovers: async () => 0,
		},
		mediaMetadataAdapter: {
			get: async (key: string) => metadata.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: MediaAssetData }) => { metadata.set(key, value); },
			remove: async (key: string) => { metadata.delete(key); },
			list: async () => [...metadata.keys()],
		},
	});
	spyOn(storage as unknown as { copyToDisk: () => void }, "copyToDisk").mockImplementation(() => {});
	await storage.saveMediaAsset({ projectId: id, mediaAsset: {
		id: mediaId, name: source.name, type: "video", file: source, width: 96, height: 64, duration: 1, fps: 5,
	}});
	await open();
	const manager = editor.media as unknown as { swapInEditingCopy(args: { projectId: string; asset: MediaAsset; copy: File }): Promise<boolean> };
	const pending = manager.swapInEditingCopy({ projectId: id, asset: editor.media.getAssets()[0], copy });
	await entered.promise;
	return { editor, project, open, id, mediaId, source, copy, files, metadata, release, pending };
}

test("reopening during an already accepted proxy swap must reconnect the new session's clip to the committed file", async () => {
	const { editor, open, mediaId, source, copy, files, metadata, release, pending } = await fixture();

	try {
		const selectedOriginal = metadata.get(mediaId)!.editingOriginalId!;
		expect(files.has(selectedOriginal)).toBe(true);
		editor.project.closeProject();
		await open(); // real manager reopens while previous session's proxy file is not yet committed
		expect(editor.media.getAssets()).toHaveLength(1);
		expect(await bytes(editor.media.getAssets()[0].file)).toEqual(await bytes(source));
		release.resolve();
		await pending;
		await new Promise(resolve => setTimeout(resolve, 10));
		expect(files.get(mediaId)).toBe(copy);
		expect(editor.media.getAssets()).toHaveLength(1);
		expect(await bytes(editor.media.getAssets()[0].file)).toEqual(await bytes(copy));
		expect(await bytes(await(await fetch(editor.media.getAssets()[0].url!)).blob())).toEqual(await bytes(copy));
		expect(await bytes(editor.media.getEditingOriginal(mediaId)!.file)).toEqual(await bytes(source));
	} finally {
		release.resolve();
		await pending.catch(() => {});
	}
});


test("leaving the reopened project again before the old proxy settles never alters a same-id clip in the other project", async () => {
	const { editor, project, open, mediaId, copy, files, release, pending } = await fixture();
	try {
		editor.project.closeProject();
		await open();
		editor.project.closeProject();
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "other-project" } } });
		const other: MediaAsset = { id: mediaId, name: "Other source.mp4", type: "video", file: new File(["other-project"], "Other source.mp4") };
		editor.media.setAssets({ assets: [other] });
		release.resolve();
		await pending;
		await new Promise(resolve => setTimeout(resolve, 5));
		expect(editor.media.getAssets()).toEqual([other]);
		expect(editor.media.getAssets()[0].file).toBe(other.file);
		expect(files.get(mediaId)).toBe(copy);
	} finally { release.resolve(); await pending.catch(() => {}); }
});

test("a deleted reopened pending proxy never reappears by itself; Undo reconnects the committed bytes", async () => {
	const { editor, open, id, mediaId, copy, files, release, pending } = await fixture();
	try {
		editor.project.closeProject();
		await open();
		editor.media.removeMediaAsset({ projectId: id, id: mediaId });
		expect(editor.media.getAssets()).toEqual([]);
		release.resolve();
		await pending;
		await new Promise(resolve => setTimeout(resolve, 5));
		expect(files.get(mediaId)).toBe(copy);
		expect(editor.media.getAssets()).toEqual([]);
		editor.command.undo();
		expect(await bytes(editor.media.getAssets()[0].file)).toEqual(await bytes(copy));
		expect(await bytes(await(await fetch(editor.media.getAssets()[0].url!)).blob())).toEqual(await bytes(copy));
	} finally {
		release.resolve();
		await pending.catch(() => {});
		const { holdOutOfUseMedia } = await import("@/commands/media/remove-media-asset");
		holdOutOfUseMedia(id, mediaId, false);
		const original = editor.media.getEditingOriginal(mediaId);
		if (original) holdOutOfUseMedia(id, original.id, false);
	}
});

test("a failed inherited proxy swap leaves the reopened independent camera source playable", async () => {
	const { editor, open, mediaId, source, files, release, pending } = await fixture();
	try {
		editor.project.closeProject();
		await open();
		release.reject(new Error("synthetic proxy commit interrupted"));
		expect(await pending.catch(error => error)).toBeInstanceOf(Error);
		await new Promise(resolve => setTimeout(resolve, 5));
		expect(editor.media.getAssets()).toHaveLength(1);
		expect(await bytes(editor.media.getAssets()[0].file)).toEqual(await bytes(source));
		expect(await bytes(await(await fetch(editor.media.getAssets()[0].url!)).blob())).toEqual(await bytes(source));
		expect(await bytes(files.get(mediaId)!)).toEqual(await bytes(source));
	} finally { release.resolve(); await pending.catch(() => {}); }
});

test("a reopen snapshot taken mid-swap is reconciled even when the write finishes before it returns", async () => {
	const { editor, open, source, copy, release, pending } = await fixture();
	const captured = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	const load = storage.loadAllMediaAssets.bind(storage);
	spyOn(storage, "loadAllMediaAssets").mockImplementation(async args => {
		const snapshot = await load(args);
		captured.resolve();
		await finish.promise;
		return snapshot;
	});
	editor.project.closeProject();
	const opening = open();
	try {
		await captured.promise;
		release.resolve();
		await pending;
		finish.resolve();
		await opening;
		await new Promise(resolve => setTimeout(resolve, 5));
		expect(await bytes(editor.media.getAssets()[0].file)).toEqual(await bytes(copy));
		expect(await bytes(editor.media.getEditingOriginal(editor.media.getAssets()[0].id)!.file)).toEqual(await bytes(source));
	} finally { release.resolve(); finish.resolve(); await opening.catch(() => {}); await pending.catch(() => {}); }
});
