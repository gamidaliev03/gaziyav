import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { MediaAssetData } from "@/services/storage/types";

let Service: typeof import("../service").StorageService;
beforeAll(async () => {
	await installOpenCutWasm();
	({ StorageService: Service } = await import("../service"));
});

function slowCopy() {
	const svc = new Service();
	const projectId = "synthetic";
	const id = "clip";
	const file = new File(["original"], "camera.mov");
	const asset: MediaAsset = { id, name: file.name, type: "video", file, inPlace: true };
	const meta = new Map<string, MediaAssetData>([[id, { id, name: file.name, type: "video", inPlace: true, size: file.size, lastModified: 0 }]]);
	const files = new Map<string, File>();
	const copying = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	(svc as unknown as { getProjectMediaAdapters: () => unknown }).getProjectMediaAdapters = () => ({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => { copying.resolve(); await finish.promise; files.set(key, value); },
			remove: async (key: string) => { files.delete(key); },
		},
		mediaMetadataAdapter: {
			get: async (key: string) => meta.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: MediaAssetData }) => { meta.set(key, value); },
			remove: async (key: string) => { meta.delete(key); },
		},
	});
	(svc as unknown as { copyToDisk: () => void }).copyToDisk = () => {};
	return { svc, projectId, id, asset, meta, files, copying: copying.promise, finish: () => finish.resolve() };
}

for (const action of ["delete", "rename", "hide", "effect metadata"] as const) {
	test(action + " requested during a long Collect is not reverted when the copy finishes", async () => {
		const f = slowCopy();
		const copy = f.svc.collectMediaAsset({ projectId: f.projectId, asset: f.asset });
		await f.copying;
		const key = { projectId: f.projectId, id: f.id };
		const neural = { effect: "synthetic", key: "k", label: "k", params: {}, sourceId: "s", originalId: "o", offset: 1 };
		const later = action === "delete" ? f.svc.deleteMediaAsset(key)
			: action === "rename" ? f.svc.renameMediaAsset({ ...key, name: "renamed.mov" })
			: action === "hide" ? f.svc.setMediaEphemeral({ ...key, ephemeral: true })
			: f.svc.updateMediaNeuralInfo({ ...key, neural });
		await new Promise((r) => setTimeout(r, 0));
		f.finish();
		expect(await copy).toBe(true);
		await later;
		if (action === "delete") {
			expect(f.meta.has(f.id)).toBe(false);
			expect(f.files.has(f.id)).toBe(false);
		} else {
			const row = f.meta.get(f.id);
			expect(row?.inPlace).toBeUndefined();
			if (action === "rename") expect(row?.name).toBe("renamed.mov");
			else if (action === "hide") expect(row?.ephemeral).toBe(true);
			else expect(row?.neural).toEqual(neural);
			expect(f.files.get(f.id)).toBe(f.asset.file);
		}
	});
}

test("a queued Collect with an outdated file object cannot write the OLD bytes under a newly relinked source", async () => {
	const f = slowCopy();
	const oldPath = { path: "/fixtures/camera-A.mov", size: f.asset.file.size, lastModified: f.asset.file.lastModified };
	const newPath = { ...oldPath, path: "/fixtures/camera-B.mov" }; // Same size and timestamp, different source.
	const stale = { ...f.asset, source: oldPath };
	f.meta.set(f.id, { ...f.meta.get(f.id)!, source: newPath });
	f.finish();
	await expect(f.svc.collectMediaAsset({ projectId: f.projectId, asset: stale })).rejects.toThrow();
	expect(f.files.size).toBe(0);
	expect(f.meta.get(f.id)?.source).toEqual(newPath);
	expect(f.meta.get(f.id)?.inPlace).toBe(true);
});


test("a changed display name alone does not block collecting the same source", async () => {
	const f = slowCopy();
	const source = { path: "/fixtures/camera-A.mov", size: f.asset.file.size, lastModified: f.asset.file.lastModified, dev: 1, ino: 2 };
	f.meta.set(f.id, { ...f.meta.get(f.id)!, name: "Renamed take.mov", source: { ...source } });
	f.finish();
	expect(await f.svc.collectMediaAsset({ projectId: f.projectId, asset: { ...f.asset, source } })).toBe(true);
	expect(f.meta.get(f.id)?.name).toBe("Renamed take.mov");
	expect(f.meta.get(f.id)?.inPlace).toBeUndefined();
	expect(f.files.get(f.id)).toBe(f.asset.file);
});

test("Collect cannot publish an in-project receipt without a readable complete durable File", async () => {
	const f = slowCopy();
	f.finish();
	const adapters = (f.svc as unknown as { getProjectMediaAdapters: () => any }).getProjectMediaAdapters();
	const current = adapters.mediaAssetsAdapter.get;
	adapters.mediaAssetsAdapter.get = async (key: string) => {
		const file = await current(key);
		return file ? new File(["cut"], file.name) : null;
	};
	(f.svc as unknown as { getProjectMediaAdapters: () => unknown }).getProjectMediaAdapters = () => adapters;
	await expect(f.svc.collectMediaAsset({ projectId: f.projectId, asset: f.asset })).rejects.toThrow("incomplete");
	expect(f.meta.get(f.id)?.inPlace).toBe(true);
});
