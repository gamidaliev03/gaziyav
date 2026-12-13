import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";

let EditorCore: typeof import("@/core").EditorCore;
let storageService: typeof import("@/services/storage/service").storageService;
let media: typeof import("@/commands/media/add-media-asset");
let renameMedia: typeof import("@/complete/media-actions").renameMedia;
let whenStored: typeof import("@/media/store-tracker").whenStored;

beforeAll(async () => {
	await installOpenCutWasm();
	({ EditorCore } = await import("@/core"));
	({ storageService } = await import("@/services/storage/service"));
	media = await import("@/commands/media/add-media-asset");
	({ renameMedia } = await import("@/complete/media-actions"));
	({ whenStored } = await import("@/media/store-tracker"));
});

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function serialized(id: string): any {
	return {
		metadata: { id, name: id, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:10.000Z", duration: 0 },
		scenes: [{ id: "s-" + id, name: "Main", isMain: true, tracks: { main: { id: "m-" + id, name: "Main", type: "video", isMain: true, elements: [] }, overlay: [], audio: [] }, bookmarks: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }],
		currentSceneId: "s-" + id,
		settings: { fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, canvasSizeMode: "preset", lastCustomCanvasSize: null, originalCanvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		version: 31, timelineModel: 1,
	};
}

function activate(editor: import("@/core").EditorCore, raw: any) {
	const project = storageService.deserializeProject({ serializedProject: raw });
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: project.currentSceneId });
	editor.save.stop();
	return project;
}

function asset(name: string, content: string): Omit<MediaAsset, "id"> {
	return { name, type: "image", file: new File([content], name, { type: "image/png" }), width: 100, height: 100, duration: 2 };
}

/** Actual managers, commands and StorageService; only the filesystem/database adapters are controlled. */
async function pendingRetry(id: string, failRetry = false) {
	EditorCore.reset();
	media.resetMediaWriteLedgers();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const raw = serialized(id);
	const project = activate(editor, raw);
	const files = new Map<string, File>();
	const metadata = new Map<string, any>();
	const release = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	let writes = 0;
	let retryPending = true;
	const fileAdapter = {
		get: async (key: string) => files.get(key) ?? null,
		list: async () => [...files.keys()],
		remove: async (key: string) => { files.delete(key); },
		set: async ({ key, value }: { key: string; value: File }) => {
			const write = ++writes;
			if (write === 1) throw new Error("Injected first import IO failure");
			if (write === 2) {
				started.resolve();
				await release.promise;
				if (failRetry) throw new Error("Injected Retry IO failure");
			}
			files.set(key, value);
		},
	};
	const metadataAdapter = {
		get: async (key: string) => metadata.get(key) ?? null,
		list: async () => [...metadata.keys()],
		remove: async (key: string) => { metadata.delete(key); },
		set: async ({ key, value }: { key: string; value: any }) => { metadata.set(key, { ...value }); },
	};
	const adapters = spyOn(storageService as any, "getProjectMediaAdapters").mockReturnValue({ mediaAssetsAdapter: fileAdapter, mediaMetadataAdapter: metadataAdapter });
	const mirror = spyOn(storageService as any, "copyToDisk").mockImplementation(() => {});
	const projectSave = spyOn(storageService, "saveSerializedProject").mockResolvedValue();
	const add = new media.AddMediaAssetCommand({ projectId: project.metadata.id, asset: asset("A.png", "payload-A") });
	editor.command.execute({ command: add });
	editor.save.stop();
	await media.flushPendingMediaWrites(project.metadata.id);
	expect(media.getFailedMediaImports(project.metadata.id)).toHaveLength(1);
	const retry = media.getFailedMediaImports(project.metadata.id)[0].retry().finally(() => { retryPending = false; });
	await started.promise;
	return {
		editor, project, raw, add, files, metadata, release, retry, retryPending: () => retryPending,
		async finish() {
			release.resolve();
			await retry;
			await media.flushPendingMediaWrites(project.metadata.id);
			await whenStored(add.getAssetId());
			await tick();
			editor.save.stop();
			editor.project.closeProject();
			adapters.mockRestore();
			mirror.mockRestore();
			projectSave.mockRestore();
		},
	};
}

test("Retry belongs to the media flush barrier and a failed earlier write does not poison its queue", async () => {
	const h = await pendingRetry("r4-flush");
	try {
		let flushed = false;
		const flush = media.flushPendingMediaWrites(h.project.metadata.id).then(() => { flushed = true; });
		await tick();
		expect(h.retryPending()).toBe(true);
		expect(flushed).toBe(false);
		h.release.resolve();
		expect(await h.retry).toBe(true);
		await flush;
		expect(flushed).toBe(true);
		expect(await h.files.get(h.add.getAssetId())?.text()).toBe("payload-A");
		expect(h.metadata.get(h.add.getAssetId())?.name).toBe("A.png");
		expect(media.getFailedMediaImports(h.project.metadata.id)).toHaveLength(0);
	} finally { await h.finish(); }
});

test("Retry/Undo/Redo preserves the redone content after the flush barrier", async () => {
	const h = await pendingRetry("r4-redo");
	try {
		h.editor.command.undo();
		h.editor.command.redo();
		h.editor.save.stop();
		const flush = media.flushPendingMediaWrites(h.project.metadata.id);
		h.release.resolve();
		expect(await h.retry).toBe(false);
		await flush;
		expect(await h.files.get(h.add.getAssetId())?.text()).toBe("payload-A");
		expect(h.metadata.get(h.add.getAssetId())?.name).toBe("A.png");
		expect(h.editor.media.getAssets().some((a) => a.id === h.add.getAssetId())).toBe(true);
	} finally { await h.finish(); }
});

test("real Media Rename after Retry/Undo/Redo remains stored when old Retry completes", async () => {
	const h = await pendingRetry("r4-rename");
	try {
		h.editor.command.undo();
		h.editor.command.redo();
		h.editor.save.stop();
		await tick();
		expect(renameMedia(h.editor, h.add.getAssetId(), "B user name")).toBe(true);
		h.editor.save.stop();
		await tick();
		h.release.resolve();
		expect(await h.retry).toBe(false);
		await media.flushPendingMediaWrites(h.project.metadata.id);
		await whenStored(h.add.getAssetId());
		await tick();
		expect(h.editor.media.getAssets().find((a) => a.id === h.add.getAssetId())?.name).toBe("B user name");
		expect(h.metadata.get(h.add.getAssetId())?.name).toBe("B user name");
		expect(await h.files.get(h.add.getAssetId())?.text()).toBe("payload-A");
	} finally { await h.finish(); }
});

for (const reopen of [false, true]) {
	test("a newer same-ID MediaManager import keeps B bytes and name" + (reopen ? " after reopen" : " in the same session"), async () => {
		const h = await pendingRetry("r4-reuse-" + reopen);
		let newer: Promise<MediaAsset | null> | undefined;
		try {
			h.editor.command.undo();
			h.editor.save.stop();
			if (reopen) { h.editor.project.closeProject(); activate(h.editor, h.raw); }
			newer = h.editor.media.addMediaAsset({ projectId: h.project.metadata.id, asset: { ...asset("B.png", "payload-B"), id: h.add.getAssetId() } });
			await tick();
			h.release.resolve();
			expect(await h.retry).toBe(false);
			expect((await newer)?.id).toBe(h.add.getAssetId());
			await media.flushPendingMediaWrites(h.project.metadata.id);
			expect(await h.editor.media.getAssets().find((a) => a.id === h.add.getAssetId())?.file.text()).toBe("payload-B");
			expect(await h.files.get(h.add.getAssetId())?.text()).toBe("payload-B");
			expect(h.metadata.get(h.add.getAssetId())?.name).toBe("B.png");
		} finally {
			h.release.resolve();
			await newer;
			await h.finish();
		}
	});
}

test("a different asset's write remains independent of the pending retry", async () => {
	const h = await pendingRetry("r4-independent");
	try {
		const other = await h.editor.media.addMediaAsset({ projectId: h.project.metadata.id, asset: asset("other.png", "unrelated") });
		expect(other).not.toBeNull();
		expect(h.retryPending()).toBe(true);
		expect(await h.files.get(other!.id)?.text()).toBe("unrelated");
		h.release.resolve();
		expect(await h.retry).toBe(true);
		expect(await h.files.get(other!.id)?.text()).toBe("unrelated");
	} finally { await h.finish(); }
});


test("failed Retry cleans up inside its ledger and a following Retry can succeed", async () => {
	const h = await pendingRetry("r4-retry-failure", true);
	try {
		h.release.resolve();
		expect(await h.retry).toBe(false);
		await media.flushPendingMediaWrites(h.project.metadata.id);
		expect(h.files.has(h.add.getAssetId())).toBe(false);
		expect(h.metadata.has(h.add.getAssetId())).toBe(false);
		const notices = media.getFailedMediaImports(h.project.metadata.id);
		expect(notices).toHaveLength(1);
		expect(await notices[0].retry()).toBe(true);
		await media.flushPendingMediaWrites(h.project.metadata.id);
		expect(await h.files.get(h.add.getAssetId())?.text()).toBe("payload-A");
		expect(h.metadata.get(h.add.getAssetId())?.name).toBe("A.png");
		expect(media.getFailedMediaImports(h.project.metadata.id)).toHaveLength(0);
	} finally { await h.finish(); }
});
