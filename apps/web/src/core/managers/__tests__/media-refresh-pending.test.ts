import { beforeAll, expect, test, spyOn, mock, afterEach } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import type { MediaAssetData } from "@/services/storage/types";

let MediaManager: typeof import("../media-manager").MediaManager;
let storage: typeof import("@/services/storage/service").storageService;
beforeAll(async () => {
	await installOpenCutWasm();
	({ MediaManager } = await import("../media-manager"));
	({ storageService: storage } = await import("@/services/storage/service"));
});
afterEach(() => mock.restore());

function fixture(editingOriginal?: File, initiallyInactive = false) {
	const projectId = crypto.randomUUID(), id = "pending-clip";
	let active = initiallyInactive ? "other" : projectId;
	const manager = new MediaManager({
		project: { getActiveOrNull: () => ({ metadata: { id: active } }), ratchetFpsForImportedMedia: () => {} },
		scenes: { getScenes: () => [] },
	} as unknown as EditorCore);
	const sourceFile = new File(["temporary source bytes"], "frame.png", { type: "image/png", lastModified: 12 });
	const savedFile = new File([sourceFile], sourceFile.name, { type: sourceFile.type, lastModified: sourceFile.lastModified });
	const files = new Map<string, File>(), metadata = new Map<string, MediaAssetData>();
	const started = Promise.withResolvers<void>(), write = Promise.withResolvers<void>();
	spyOn(storage as unknown as { getProjectMediaAdapters: () => unknown }, "getProjectMediaAdapters").mockReturnValue({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => { started.resolve(); await write.promise; files.set(key, key === id ? savedFile : value); },
			remove: async (key: string) => { files.delete(key); },
			removeLeftovers: async () => 0,
		},
		mediaMetadataAdapter: {
			get: async (key: string) => metadata.get(key) ?? null,
			list: async () => [...metadata.keys()],
			set: async ({ key, value }: { key: string; value: MediaAssetData }) => { metadata.set(key, value); },
			remove: async (key: string) => { metadata.delete(key); },
		},
	});
	spyOn(storage as unknown as { copyToDisk: () => void }, "copyToDisk").mockImplementation(() => {});
	const importing = manager.addMediaAsset({ projectId, useStoredFile: true, asset: {
		id, name: sourceFile.name, type: "image", file: sourceFile, url: URL.createObjectURL(sourceFile),
		// A removable/source-backed file is listed BEFORE its copy, the real path
		// where a concurrent refresh can see metadata while bytes are pending.
		source: { path: "/synthetic-test-only/frame.png", size: sourceFile.size, lastModified: sourceFile.lastModified },
		...(editingOriginal ? { editingOriginal } : {}),
	} });
	return { manager, projectId, id, savedFile, sourceFile, files, metadata, started: started.promise, write, importing, switchTo: (next: string) => { manager.clearAllAssets(); active = next; } };
}

test("a Relink refresh during a failed import must not leave a ghost tile with no stored file", async () => {
	const f = fixture();
	await f.started;
	const before = f.manager.getAssets()[0];
	try {
		await f.manager.loadProjectMedia({ projectId: f.projectId });
		expect(f.manager.getAssets()).toHaveLength(1);
		f.write.reject(new Error("synthetic interrupted removable copy"));
		expect(await f.importing).toBeNull();
		expect(f.files.size).toBe(0);
		expect(f.metadata.size).toBe(0);
		expect(f.manager.getAssets()).toEqual([]);
	} finally { f.write.resolve(); URL.revokeObjectURL(before.url!); f.manager.clearAllAssets(); }
});

test("a Relink refresh retains the writable live asset so a temporary download can switch to its saved copy", async () => {
	const f = fixture();
	await f.started;
	const pending = f.manager.getAssets()[0];
	try {
		await f.manager.loadProjectMedia({ projectId: f.projectId });
		expect(f.manager.getAssets()).toHaveLength(1);
		f.write.resolve();
		const saved = await f.importing;
		expect(saved?.file).toBe(f.savedFile);
		expect(f.manager.getAssets()[0]).toBe(saved!);
		expect(f.manager.getAssets()[0].file).toBe(f.savedFile);
		expect(f.manager.getAssets()[0]).toBe(pending);
		expect(f.manager.getAssets()[0].url?.startsWith("blob:")).toBe(true);
	} finally { f.write.resolve(); f.manager.clearAllAssets(); }
});

test("a refresh snapshot captured during an import cannot resurrect it after the pending write fails", async () => {
	const f = fixture();
	await f.started;
	const snapshotCaptured = Promise.withResolvers<void>(), finishRefresh = Promise.withResolvers<void>();
	const realLoad = storage.loadAllMediaAssets.bind(storage);
	spyOn(storage, "loadAllMediaAssets").mockImplementation(async args => {
		const assets = await realLoad(args);
		snapshotCaptured.resolve();
		await finishRefresh.promise;
		return assets;
	});
	const refreshing = f.manager.loadProjectMedia({ projectId: f.projectId });
	const original = f.manager.getAssets()[0];
	try {
		await snapshotCaptured.promise;
		f.write.reject(new Error("synthetic interrupted removable copy"));
		expect(await f.importing).toBeNull();
		expect(f.manager.getAssets()).toEqual([]);
		finishRefresh.resolve(); await refreshing;
		expect(f.manager.getAssets()).toEqual([]);
	} finally { f.write.resolve(); finishRefresh.resolve(); URL.revokeObjectURL(original.url!); f.manager.clearAllAssets(); }
});


test("a refresh captured mid-import keeps the finished durable file and newly registered original", async () => {
	const original = new File(["camera original for export"], "raw.png", { type: "image/png" });
	const f = fixture(original);
	await f.started;
	const snapshotCaptured = Promise.withResolvers<void>(), finishRefresh = Promise.withResolvers<void>();
	const realLoad = storage.loadAllMediaAssets.bind(storage);
	spyOn(storage, "loadAllMediaAssets").mockImplementation(async args => {
		const assets = await realLoad(args);
		snapshotCaptured.resolve();
		await finishRefresh.promise;
		return assets;
	});
	const refreshing = f.manager.loadProjectMedia({ projectId: f.projectId });
	try {
		await snapshotCaptured.promise;
		f.write.resolve();
		const saved = await f.importing;
		expect(saved?.file).toBe(f.savedFile);
		const kept = f.manager.getEditingOriginal(f.id);
		expect(kept?.file).toBe(original);
		finishRefresh.resolve();
		await refreshing;
		expect(f.manager.getAssets()[0]).toBe(saved!);
		expect(f.manager.getEditingOriginal(f.id)).toBe(kept!);
		expect(await (await fetch(saved!.url!)).text()).toBe("temporary source bytes");
	} finally { f.write.resolve(); finishRefresh.resolve(); f.manager.clearAllAssets(); }
});

test("an ordinary refresh after all writes finish still loads the current stored replacement", async () => {
	const f = fixture();
	await f.started;
	try {
		f.write.resolve();
		const previous = await f.importing;
		const replacement = new File(["different persisted pixels"], "updated.png", { type: "image/png" });
		f.files.set(f.id, replacement);
		f.metadata.set(f.id, { ...f.metadata.get(f.id)!, name: replacement.name, size: replacement.size, lastModified: replacement.lastModified, source: undefined });
		await f.manager.loadProjectMedia({ projectId: f.projectId });
		expect(f.manager.getAssets()[0]).not.toBe(previous!);
		expect(f.manager.getAssets()[0].file).toBe(replacement);
		expect(f.manager.getAssets()[0].name).toBe(replacement.name);
		if (previous?.url) URL.revokeObjectURL(previous.url);
	} finally { f.write.resolve(); f.manager.clearAllAssets(); }
});


const settle = () => new Promise(resolve => setTimeout(resolve, 5));

test("a failed source-backed import must not survive as a ghost tile after switching away and reopening its project", async () => {
	const f = fixture();
	await f.started;
	try {
		f.switchTo("other");
		f.switchTo(f.projectId);
		// Must return before the old copy finishes; do not block project navigation.
		await f.manager.loadProjectMedia({ projectId: f.projectId, opening: true });
		f.write.reject(new Error("synthetic disconnected source"));
		expect(await f.importing).toBeNull();
		await settle();
		expect(f.files.size).toBe(0);
		expect(f.metadata.size).toBe(0);
		expect(f.manager.getAssets()).toEqual([]);
	} finally { f.write.resolve(); f.manager.clearAllAssets(); }
});

test("reopened project must receive the durable file and its original after the old import completes", async () => {
	const original = new File(["camera original"], "camera.png", { type: "image/png" });
	const f = fixture(original);
	await f.started;
	try {
		f.switchTo("other");
		f.switchTo(f.projectId);
		await f.manager.loadProjectMedia({ projectId: f.projectId, opening: true });
		f.write.resolve();
		expect(await f.importing).not.toBeNull();
		await settle();
		expect(f.manager.getAssets()).toHaveLength(1);
		expect(f.manager.getAssets()[0].file).toBe(f.savedFile);
		expect(f.manager.getEditingOriginal(f.id)?.file).toBe(original);
	} finally { f.write.resolve(); f.manager.clearAllAssets(); }
});

test("a conversion finishing into an inactive project remains tracked and reappears once when that project is opened before its copy finishes", async () => {
	const f = fixture(undefined, true);
	await f.started;
	try {
		expect(f.manager.getAssets()).toEqual([]);
		f.switchTo(f.projectId);
		await f.manager.loadProjectMedia({ projectId: f.projectId, opening: true });
		f.write.resolve();
		expect(await f.importing).not.toBeNull();
		await settle();
		expect(f.manager.getAssets()).toHaveLength(1);
		expect(f.manager.getAssets()[0].file).toBe(f.savedFile);
	} finally { f.write.resolve(); f.manager.clearAllAssets(); }
});

test("switching away again before an inherited write finishes never inserts its clip in another project's Media", async () => {
	const f = fixture();
	await f.started;
	try {
		f.switchTo("other");
		f.switchTo(f.projectId);
		await f.manager.loadProjectMedia({ projectId: f.projectId, opening: true });
		f.switchTo("other");
		const other = { id: f.id, name: "other project", type: "image" as const,
		 file: new File(["different project"], "other.png") };
		f.manager.setAssets({ assets: [other] });
		f.write.resolve();
		expect(await f.importing).not.toBeNull();
		await settle();
		expect(f.manager.getAssets()).toEqual([other]);
		expect(f.manager.getAssets()[0].file).toBe(other.file);
		expect(f.files.get(f.id)).toBe(f.savedFile);
	} finally { f.write.resolve(); f.manager.clearAllAssets(); }
});

test("next file of a batch finishing during reopened project's snapshot is not overwritten by that stale list", async () => {
	const f = fixture();
	await f.started;
	const snapshotCaptured = Promise.withResolvers<void>(), finishLoad = Promise.withResolvers<void>();
	const realLoad = storage.loadAllMediaAssets.bind(storage);
	spyOn(storage, "loadAllMediaAssets").mockImplementation(async args => {
		const assets = await realLoad(args);
		snapshotCaptured.resolve();
		await finishLoad.promise;
		return assets;
	});
	f.switchTo("other");
	f.switchTo(f.projectId);
	const opening = f.manager.loadProjectMedia({ projectId: f.projectId, opening: true });
	try {
		await snapshotCaptured.promise;
		f.write.resolve();
		expect(await f.importing).not.toBeNull();
		const secondOriginal = new File(["second camera"], "raw-second.png", { type: "image/png" });
		const second = await f.manager.addMediaAsset({ projectId: f.projectId, asset: {
			id: "second-file", name: "second.png", type: "image", file: new File(["second source"], "second.png"), editingOriginal: secondOriginal,
		}});
		expect(second).not.toBeNull();
		finishLoad.resolve(); await opening;
		await settle();
		expect(f.manager.getAssets().map(asset => asset.id).sort()).toEqual([f.id, second!.id].sort());
		expect(f.manager.getAssets().find(asset => asset.id === second!.id)).toBe(second!);
		expect(f.manager.getEditingOriginal(second!.id)?.file).toBe(secondOriginal);
	} finally { f.write.resolve(); finishLoad.resolve(); f.manager.clearAllAssets(); }
});

test("direct unfinished imports stay out of selectable Media Pool until storage confirms them", async () => {
 const f = fixture();
 await f.started;
 try {
  // The working file can remain in the internal live list for controlled
  // export/refresh. It is not yet a safely selectable imported media tile.
  expect(f.manager.getAssets()).toHaveLength(1);
  expect(f.manager.getAssetsForMediaPool()).toEqual([]);
  const shown: string[][] = [];
  const off = f.manager.subscribe(() => shown.push(f.manager.getAssetsForMediaPool().map(asset => asset.id)));
  try {
   f.write.resolve();
   expect((await f.importing)?.file).toBe(f.savedFile);
   expect(f.manager.getAssetsForMediaPool().map(asset => asset.id)).toEqual([f.id]);
   expect(shown.at(-1)).toEqual([f.id]);
  } finally { off(); }
 } finally { f.write.resolve(); f.manager.clearAllAssets(); }
});
test("a direct import failure never exposes a selectable Media Pool tile, while command-style assets stay available", async () => {
 const f = fixture();
 await f.started;
 try {
  const commandAsset = { id: "already-ready", type: "image" as const, name: "Ready.png", file: f.sourceFile };
  f.manager.setAssets({ assets: [...f.manager.getAssets(), commandAsset] });
  expect(f.manager.getAssetsForMediaPool()).toEqual([commandAsset]);
  f.write.reject(new Error("synthetic import I/O refusal"));
  expect(await f.importing).toBeNull();
  expect(f.manager.getAssetsForMediaPool()).toEqual([commandAsset]);
 } finally { f.write.resolve(); f.manager.clearAllAssets(); }
});
