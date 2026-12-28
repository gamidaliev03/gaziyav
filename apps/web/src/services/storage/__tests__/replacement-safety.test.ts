import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { MediaAssetData } from "@/services/storage/types";

let Service: typeof import("@/services/storage/service").StorageService;
beforeAll(async () => {
	await installOpenCutWasm();
	({ StorageService: Service } = await import("@/services/storage/service"));
});

function fixture(existing: boolean, fail: "bytes" | "metadata", metadataMissing = false) {
	const service = new Service();
	const id = "timeline-media";
	const old = new File(["camera original"], "camera.mp4", { type: "video/mp4", lastModified: 1 });
	const oldMeta: MediaAssetData = { id, name: old.name, type: "video", size: old.size, lastModified: old.lastModified };
	const files = new Map<string, File>(existing ? [[id, old]] : []);
	const meta = new Map<string, MediaAssetData>(existing && !metadataMissing ? [[id, oldMeta]] : []);
	let firstWrite = true;
	const removes: string[] = [];
	const failOnce = (at: typeof fail) => {
		if (at === fail && firstWrite) {
			firstWrite = false;
			throw new Error("simulated transient storage failure: " + at);
		}
	};
	// Model an atomic OPFS write: a rejection leaves the prior file intact.
	(service as unknown as { getProjectMediaAdapters: () => unknown }).getProjectMediaAdapters = () => ({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => { failOnce("bytes"); files.set(key, value); },
			remove: async (key: string) => { removes.push(key); files.delete(key); },
		},
		mediaMetadataAdapter: {
			get: async (key: string) => meta.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: MediaAssetData }) => { failOnce("metadata"); meta.set(key, value); },
			remove: async (key: string) => { meta.delete(key); },
		},
	});
	(service as unknown as { copyToDisk: () => void }).copyToDisk = () => {};
	const next: MediaAsset = { id, name: "proxy.mp4", type: "video", file: new File(["proxy"], "proxy.mp4", { type: "video/mp4", lastModified: 2 }) };
	return { service, id, old, oldMeta, files, meta, next, removes };
}

for (const fail of ["bytes", "metadata"] as const) {
	test("failed " + fail + " write during replacement preserves previous clip bytes and metadata", async () => {
		const f = fixture(true, fail);
		await expect(f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: f.next })).rejects.toThrow();
		expect(f.files.get(f.id)).toBe(f.old);
		expect(f.meta.get(f.id)).toEqual(f.oldMeta);
		expect(f.removes).toEqual([]);
		// Retrying after a transient error must still succeed.
		await f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: f.next });
		expect(await f.files.get(f.id)?.text()).toBe("proxy");
		expect(f.meta.get(f.id)?.name).toBe("proxy.mp4");
	});
}

test("metadata failure during a NEW import cleans up only that new file", async () => {
	const f = fixture(false, "metadata");
	await expect(f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: f.next })).rejects.toThrow();
	expect(f.files.size).toBe(0);
	expect(f.meta.size).toBe(0);
	expect(f.removes).toEqual([f.id]);
});

test("replacement with a missing metadata row does not delete pre-existing file bytes on failure", async () => {
	const f = fixture(true, "bytes", true);
	await expect(f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: f.next })).rejects.toThrow();
	expect(f.files.get(f.id)).toBe(f.old);
	expect(f.meta.size).toBe(0);
	expect(f.removes).toEqual([]);
});
