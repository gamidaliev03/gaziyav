import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { trackStore, whenStored } from "@/media/store-tracker";
import type { MediaAssetData } from "@/services/storage/types";

let Service: typeof import("../service").StorageService;
beforeAll(async () => {
	await installOpenCutWasm();
	({ StorageService: Service } = await import("../service"));
});

test("opening a duplicate project during a pending store never substitutes the other project's file", async () => {
	const service = new Service();
	const id = "shared-clip-id"; // Duplicating a project deliberately preserves media IDs for timeline references.
	const fixture = (s: string) => new File([s], "frame.png", { type: "image/png" });
	const disk = fixture("copy-on-disk");
	const original = fixture("new-original");
	const next = fixture("pending-copy");
	const row: MediaAssetData = { id, name: disk.name, type: "image", size: disk.size, lastModified: disk.lastModified };
	(service as unknown as { getProjectMediaAdapters: () => unknown }).getProjectMediaAdapters = () => ({
		mediaAssetsAdapter: { get: async () => disk }, mediaMetadataAdapter: { get: async () => row },
	});
	const read = async (projectId: string) => {
		const asset = await service.loadMediaAsset({ projectId, id });
		try { return asset && await asset.file.text(); } finally { if (asset?.url) URL.revokeObjectURL(asset.url); }
	};
	const a = Promise.withResolvers<void>(), b = Promise.withResolvers<void>();
	try {
		trackStore(id, a.promise, original, "project-A");
		expect(await read("project-A")).toBe("new-original");
		expect(await read("project-B")).toBe("copy-on-disk");
		trackStore(id, b.promise, next, "project-B");
		expect(await read("project-B")).toBe("pending-copy");
		expect(await read("project-A")).toBe("new-original");
		b.resolve();
		await whenStored(id, "project-B");
		expect(await read("project-A")).toBe("new-original");
		expect(await read("project-B")).toBe("copy-on-disk");
	} finally {
		a.resolve(); b.resolve(); await Promise.all([a.promise, b.promise]);
	}
});
