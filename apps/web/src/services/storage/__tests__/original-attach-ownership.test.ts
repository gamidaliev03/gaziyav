import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { ImportSource, MediaAssetData } from "../types";

let Service: typeof import("../service").StorageService;
beforeAll(async () => {
	await installOpenCutWasm();
	({ StorageService: Service } = await import("../service"));
});

function attachmentFixture(inPlace: boolean, useMovedReply: boolean, pauseRepair = false) {
	const service = new Service();
	const projectId = "synthetic-original-attach";
	const id = "clip";
	const old = new File(["<svg width='1' height='1'></svg>"], "old.svg", { type: "image/svg+xml", lastModified: 1 });
	const next = new File(["<svg width='2' height='2'></svg>"], "replacement.svg", { type: "image/svg+xml", lastModified: 2 });
	const source: ImportSource = { path: "/fixtures/old.svg", size: old.size, lastModified: old.lastModified, dev: 1, ino: 2 };
	const meta = new Map<string, MediaAssetData>([[id, { id, name: old.name, type: "image", source, inPlace: inPlace || undefined, size: old.size, lastModified: old.lastModified }]]);
	const files = new Map<string, File>([[id, new File(["cut"], old.name)]]);
	const removes: string[] = [];
	const start = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	const repairStart = Promise.withResolvers<void>(), repairFinish = Promise.withResolvers<void>();
	(service as unknown as { getProjectMediaAdapters: () => unknown }).getProjectMediaAdapters = () => ({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => {
				if (pauseRepair && value === old) { repairStart.resolve(); await repairFinish.promise; }
				files.set(key, value);
			},
			remove: async (key: string) => { removes.push(key); files.delete(key); },
			removeLeftovers: async () => 0,
		},
		mediaMetadataAdapter: {
			list: async () => [...meta.keys()],
			get: async (key: string) => meta.get(key) ? structuredClone(meta.get(key)!) : null,
			set: async ({ key, value }: { key: string; value: MediaAssetData }) => { meta.set(key, structuredClone(value)); },
			remove: async (key: string) => { meta.delete(key); },
		},
	});
	(service as unknown as { copyToDisk: () => void }).copyToDisk = () => {};
	const input = { files: [] as File[], setAttribute() {}, remove() {} };
	const win = Object.getOwnPropertyDescriptor(globalThis, "window");
	const doc = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "window", { configurable: true, value: { studioApp: {
		attachOriginals: async (_selector: string, sources: ImportSource[]) => {
			expect(sources).toEqual([source]);
			start.resolve();
			await finish.promise;
			input.files = [old];
			return [{ status: useMovedReply ? "moved" : "ok", path: useMovedReply ? "/fixtures/old-moved.svg" : source.path }];
		},
	} } });
	Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => input, body: { appendChild() {} } } });
	return { service, projectId, id, old, next, source, meta, files, removes,
		read: () => service.loadAllMediaAssets({ projectId, opening: true }),
		start: start.promise, finish: () => finish.resolve(), repairStart: repairStart.promise, repairFinish: () => repairFinish.resolve(),
		relink: () => service.saveMediaAsset({ projectId, mediaAsset: { id, name: next.name, type: "image", file: next } }),
		clean: () => {
			finish.resolve();
			repairFinish.resolve();
			if (win) Object.defineProperty(globalThis, "window", win); else Reflect.deleteProperty(globalThis, "window");
			if (doc) Object.defineProperty(globalThis, "document", doc); else Reflect.deleteProperty(globalThis, "document");
		},
	};
}

function revoke(assets: readonly MediaAsset[]) {
	for (const asset of assets) if (asset.url) URL.revokeObjectURL(asset.url);
}

async function staleAttachment(inPlace: boolean, useMovedReply: boolean) {
	const f = attachmentFixture(inPlace, useMovedReply);
	const read = f.read();
	try {
		await f.start;
		// A completed Relink writes the new source before the old attach returns.
		await f.relink();
		expect(f.files.get(f.id)).toBe(f.next);
		expect(f.meta.get(f.id)?.name).toBe(f.next.name);
		f.finish();
		const shown = await read;
		const loaded = await f.service.loadMediaAsset({ projectId: f.projectId, id: f.id });
		expect(f.meta.get(f.id)?.name).toBe(f.next.name);
		expect(f.meta.get(f.id)?.source).toBeUndefined();
		expect(f.files.get(f.id)).toBe(f.next);
		expect(f.removes).toEqual([]);
		expect(await shown[0]?.file.text()).toBe(await f.next.text());
		expect(await loaded?.file.text()).toBe(await f.next.text());
		revoke([...shown, ...(loaded ? [loaded] : [])]);
	} finally {
		f.finish();
		await read.catch(() => []);
		f.clean();
	}
}

test("late moved native in-place source cannot erase or restore metadata over a completed Relink", async () => {
	await staleAttachment(true, true);
});

test("late native crash-copy recovery cannot overwrite a completed Relink with old camera bytes", async () => {
	await staleAttachment(false, false);
});

test("a current moved original keeps a concurrent rename, follows the source and removes only its abandoned Collect copy", async () => {
	const f = attachmentFixture(true, true);
	const read = f.read();
	try {
		await f.start;
		await f.service.renameMediaAsset({ projectId: f.projectId, id: f.id, name: "Renamed camera.svg" });
		f.finish();
		const shown = await read;
		expect(f.meta.get(f.id)?.name).toBe("Renamed camera.svg");
		expect(f.meta.get(f.id)?.source?.path).toBe("/fixtures/old-moved.svg");
		expect(f.meta.get(f.id)?.inPlace).toBe(true);
		expect(f.removes).toEqual([f.id]);
		expect(shown[0]?.name).toBe("Renamed camera.svg");
		expect(await shown[0]?.file.text()).toBe(await f.old.text());
		revoke(shown);
	} finally {
		f.finish();
		await read.catch(() => []);
		f.clean();
	}
});

test("a native source attachment cannot resurrect metadata for a deleted media row", async () => {
	const f = attachmentFixture(true, true);
	const read = f.read();
	try {
		await f.start;
		await f.service.deleteMediaAsset({ projectId: f.projectId, id: f.id });
		f.finish();
		expect(await read).toEqual([]);
		expect(f.meta.has(f.id)).toBe(false);
		expect(f.files.has(f.id)).toBe(false);
		expect(f.removes).toEqual([f.id]);
	} finally {
		f.finish();
		await read.catch(() => []);
		f.clean();
	}
});

test("a valid background crash-copy repair leaves opening responsive and serializes a later Relink", async () => {
	const f = attachmentFixture(false, false, true);
	const read = f.read();
	let later: Promise<unknown> | undefined;
	try {
		await f.start;
		f.finish();
		await f.repairStart;
		const shown = await read; // Must not wait for the stalled background copy.
		expect(await shown[0]?.file.text()).toBe(await f.old.text());
		let completed = false;
		later = f.relink().then(() => { completed = true; });
		await new Promise(r => setTimeout(r, 0));
		const premature = completed;
		f.repairFinish();
		await later;
		expect(premature).toBe(false);
		expect(f.files.get(f.id)).toBe(f.next);
		expect(f.meta.get(f.id)?.name).toBe(f.next.name);
		revoke(shown);
	} finally {
		f.finish();
		f.repairFinish();
		await later?.catch(() => {});
		await read.catch(() => []);
		f.clean();
	}
});
