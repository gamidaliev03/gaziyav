import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAssetData } from "@/services/storage/types";
import { recordDeletionTombstone } from "../tombstones";

let Service: typeof import("../service").StorageService;
beforeAll(async () => {
	await installOpenCutWasm();
	({ StorageService: Service } = await import("../service"));
});

function fixture() {
	const service = new Service();
	const projectId = crypto.randomUUID();
	const files = new Map<string, File>(), meta = new Map<string, MediaAssetData>();
	const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	let block = true;
	(service as unknown as { getProjectMediaAdapters: () => unknown }).getProjectMediaAdapters = () => ({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => { files.set(key, value); },
			remove: async (key: string) => { files.delete(key); },
			clear: async () => { files.clear(); },
		},
		mediaMetadataAdapter: {
			get: async (key: string) => {
				if (block) { block = false; entered.resolve(); await release.promise; }
				return meta.get(key) ?? null;
			},
			set: async ({ key, value }: { key: string; value: MediaAssetData }) => { meta.set(key, value); },
			remove: async (key: string) => { meta.delete(key); },
			clear: async () => { meta.clear(); },
		},
	});
	const copy = (id: string) => service.saveMediaAsset({
		projectId, mediaAsset: { id, name: "frame.png", type: "image", file: new File([id], "frame.png", { type: "image/png" }) },
	});
	(service as unknown as { copyToDisk: () => void }).copyToDisk = () => {};
	return { service, projectId, files, meta, entered: entered.promise, unblock: () => release.resolve(), copy };
}

test("complete project cleanup never finishes before its already accepted import and leaves no orphan bytes", async () => {
	const f = fixture();
	const saving = f.copy("slow-import");
	await f.entered;
	let cleared = false;
	const deleting = f.service.deleteProjectMedia({ projectId: f.projectId }).then(() => { cleared = true; });
	await new Promise(r => setTimeout(r, 1));
	const premature = cleared;
	f.unblock();
	await Promise.all([saving, deleting]);
	// Baseline says the project was cleared; continuing import then recreates both rows and bytes.
	expect(f.files.size).toBe(0);
	expect(f.meta.size).toBe(0);
	expect(premature).toBe(false);
});

test("a delayed import arriving after permanent deletion cannot recreate media files", async () => {
	const f = fixture();
	f.unblock();
	await recordDeletionTombstone({ id: f.projectId });
	await f.service.deleteProjectMedia({ projectId: f.projectId });
	await expect(f.copy("late-import")).rejects.toThrow();
	expect(f.files.size).toBe(0);
	expect(f.meta.size).toBe(0);
});

test("temporary cleanup of a failed new project prevents overlapping writes but permits a later retry", async () => {
	const f = fixture();
	const saving = f.copy("old");
	await f.entered;
	const deleting = f.service.deleteProjectMedia({ projectId: f.projectId });
	const during = f.copy("late").then(() => false, () => true);
	f.unblock();
	await Promise.all([saving, deleting]);
	expect(await during).toBe(true);
	expect(f.meta.size).toBe(0);
	await f.copy("retry");
	expect(f.files.has("retry")).toBe(true);
	expect(f.meta.has("retry")).toBe(true);
});


test("a second media clear joins the first while writes to a different project proceed independently", async () => {
	const service = new Service();
	const blocked = crypto.randomUUID(), other = crypto.randomUUID();
	const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	let clearCount = 0;
	const store = new Map<string, MediaAssetData>();
	(service as unknown as { getProjectMediaAdapters: (args: { projectId: string }) => unknown }).getProjectMediaAdapters = ({ projectId }) => ({
		mediaAssetsAdapter: { get: async () => null, set: async () => {}, clear: async () => {} },
		mediaMetadataAdapter: {
			get: async () => null,
			set: async ({ key, value }: { key: string; value: MediaAssetData }) => { store.set(projectId + key, value); },
			clear: async () => {
				if (projectId === blocked) { clearCount++; entered.resolve(); await finish.promise; }
			},
		},
	});
	(service as unknown as { copyToDisk: () => void }).copyToDisk = () => {};
	const first = service.deleteProjectMedia({ projectId: blocked });
	await entered.promise;
	const second = service.deleteProjectMedia({ projectId: blocked });
	await service.saveMediaAsset({ projectId: other, mediaAsset: { id: "clip", name: "frame.png", type: "image", file: new File(["pixels"], "frame.png") } });
	expect(store.has(other + "clip")).toBe(true);
	finish.resolve();
	await Promise.all([first, second]);
	expect(clearCount).toBe(1);
});
