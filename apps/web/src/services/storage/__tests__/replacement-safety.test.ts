import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { MediaAssetData } from "@/services/storage/types";
import { UnsafeMediaOverwriteError } from "../opfs-adapter";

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

test("native in-place import writes only reference metadata, not media bytes", async () => {
	const f = fixture(false, "bytes");
	const path = "/synthetic-native-qa/Take 003.mkv";
	const native: MediaAsset = {
		...f.next,
		source: { path, size: f.next.file.size, lastModified: f.next.file.lastModified },
		inPlace: true,
	};
	const stored = await f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: native });
	expect(stored.inPlace).toBe(true);
	expect(stored.source?.path).toBe(path);
	expect(f.files.size).toBe(0);
	expect(f.meta.get(f.id)?.inPlace).toBe(true);
	expect(f.meta.get(f.id)?.source?.path).toBe(path);
});

test("a rejected native in-place relink leaves the prior project file untouched", async () => {
	const f = fixture(true, "metadata");
	const native: MediaAsset = {
		...f.next,
		source: { path: "/synthetic-native-qa/Take 003.mkv", size: f.next.file.size, lastModified: f.next.file.lastModified },
		inPlace: true,
	};
	await expect(f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: native })).rejects.toThrow();
	expect(f.meta.get(f.id)).toEqual(f.oldMeta);
	expect(f.files.get(f.id)).toBe(f.old);
	expect(f.removes).toEqual([]);
	// Success switches to an in-place reference and drops only the old project copy.
	const stored = await f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: native });
	expect(stored.inPlace).toBe(true);
	expect(f.files.size).toBe(0);
	expect(f.meta.get(f.id)?.source).toEqual(native.source);
	expect(f.removes).toEqual([f.id]);
});

test("a removable-native file keeps a project copy and its original path", async () => {
	const f = fixture(false, "metadata");
	const removable: MediaAsset = {
		...f.next,
		source: { path: "/synthetic-removable-qa/Take 003.mkv", size: f.next.file.size, lastModified: f.next.file.lastModified },
		inPlace: false,
	};
	await expect(f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: removable })).rejects.toThrow();
	expect(f.files.size).toBe(0);
	expect(f.meta.size).toBe(0);
	const stored = await f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: removable });
	expect(stored.inPlace).toBe(false);
	expect(f.files.get(f.id)).toBe(removable.file);
	expect(f.meta.get(f.id)?.source).toEqual(removable.source);
	expect(f.meta.get(f.id)?.inPlace).toBeUndefined();
});

test("a legacy overwrite safety rejection leaves bytes created since the initial read intact", async () => {
	const f = fixture(false, "bytes");
	(f.service as unknown as { getProjectMediaAdapters: () => unknown }).getProjectMediaAdapters = () => ({
		mediaAssetsAdapter: {
			get: async (key: string) => f.files.get(key) ?? null,
			set: async ({ key }: { key: string; value: File }) => {
				// The adapter found an existing nonempty file only when it opened
				// the write handle, after the earlier absence check in StorageService.
				f.files.set(key, f.old);
				throw new UnsafeMediaOverwriteError();
			},
			remove: async (key: string) => { f.removes.push(key); f.files.delete(key); },
		},
		mediaMetadataAdapter: {
			get: async (key: string) => f.meta.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: MediaAssetData }) => { f.meta.set(key, value); },
			remove: async (key: string) => { f.meta.delete(key); },
		},
	});
	await expect(f.service.saveMediaAsset({ projectId: "synthetic", mediaAsset: f.next })).rejects.toThrow("safely replace");
	expect(f.files.get(f.id)).toBe(f.old);
	expect(f.removes).toEqual([]);
	expect(f.meta.size).toBe(0);
});
