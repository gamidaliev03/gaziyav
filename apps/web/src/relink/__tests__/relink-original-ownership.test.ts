// Silent generated color clips; actual media storage and relink, only browser decoding
// capability is simulated so the ownership assertion also runs in Bun.
import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { TimelineElement } from "@/timeline/types";
import type { MediaAsset } from "@/media/types";
import type { MediaAssetData } from "@/services/storage/types";

let core: typeof import("@/core");
let storage: typeof import("@/services/storage/service").storageService;
let scenes: typeof import("@/timeline/scenes");
let processing: typeof import("@/media/processing");
let decode: typeof import("@/media/mediabunny");
let relink: typeof import("@/relink/offline");
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	[core, scenes, processing, decode, relink, wasm] = await Promise.all([
		import("@/core"), import("@/timeline/scenes"), import("@/media/processing"),
		import("@/media/mediabunny"), import("@/relink/offline"), import("@/wasm"),
	]);
	({ storageService: storage } = await import("@/services/storage/service"));
});
afterEach(() => { mock.restore(); core.EditorCore.reset(); });

const sample = async (file: string, name: string) => new File([
	await Bun.file(new URL("./fixtures/" + file, import.meta.url)).arrayBuffer(),
], name, { type: "video/mp4" });
const bytes = async (file: File) => new Uint8Array(await file.arrayBuffer());
async function fixture() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const id = crypto.randomUUID(), mediaId = "missing-edit-copy", oldOriginalId = "old-camera";
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	scene.tracks.main.elements = [{
		id: "clip", type: "video", mediaId, name: "Take.mp4", startTime: wasm.ZERO_MEDIA_TIME,
		duration: wasm.mediaTime({ ticks: wasm.TICKS_PER_SECOND }), trimStart: wasm.ZERO_MEDIA_TIME,
		trimEnd: wasm.ZERO_MEDIA_TIME, params: {},
	} as TimelineElement & { type: "video" }];
	const project = {
		metadata: { id, name: "Synthetic Relink", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 5, denominator: 1 }, canvasSize: { width: 96, height: 64 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: scene.id });
	const camera = await sample("camera-red.mp4", "Camera.mp4");
	const replacement = await sample("relinked-green.mp4", "Take.mp4");
	const files = new Map<string, File>(), metadata = new Map<string, MediaAssetData>();
	spyOn(storage as unknown as { getProjectMediaAdapters: () => unknown }, "getProjectMediaAdapters").mockReturnValue({
		mediaAssetsAdapter: {
			get: async (key: string) => files.get(key) ?? null,
			set: async ({ key, value }: { key: string; value: File }) => { files.set(key, value); },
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
	const base = { type: "video" as const, width: 96, height: 64, duration: 1, fps: 5 };
	await storage.saveMediaAsset({ projectId: id, mediaAsset: { ...base, id: mediaId, name: "Take.mp4", file: replacement } });
	await storage.saveMediaAsset({ projectId: id, mediaAsset: { ...base, id: oldOriginalId, editingOriginalOf: mediaId, name: camera.name, file: camera } });
	// Only this synthetic editing copy is absent; the separately saved camera original survives.
	files.delete(mediaId);
	await editor.media.loadProjectMedia({ projectId: id });
	expect(relink.projectOfflineClips(editor)).toHaveLength(1);
	expect(editor.media.getEditingOriginal(mediaId)?.id).toBe(oldOriginalId);
	spyOn(decode, "canDecodeVideoFile").mockResolvedValue(true);
	spyOn(processing, "processMediaAssets").mockResolvedValue([{ ...base, name: replacement.name, file: replacement }]);
	return { editor, project, id, mediaId, oldOriginalId, camera, replacement, files, metadata, base };
}

test("manual Relink must export the chosen replacement instead of an older hidden camera original", async () => {
	const f = await fixture();
	const result = await relink.relinkCandidateSelection(f.editor, { mediaId: f.mediaId, file: f.replacement });
	expect(result.ok).toBe(true);
	expect(relink.projectOfflineClips(f.editor)).toHaveLength(0);
	const preview = f.editor.media.getAssets()[0];
	expect(await bytes(preview.file)).toEqual(await bytes(f.replacement));
	const exported = await f.editor.media.withExportOriginals([preview]);
	expect(await bytes(exported[0].file)).toEqual(await bytes(f.replacement));
	// Relink must never delete the other original's bytes as a shortcut.
	expect(await bytes(f.files.get(f.oldOriginalId)!)).toEqual(await bytes(f.camera));
});

async function reopen(f: Awaited<ReturnType<typeof fixture>>) {
	f.editor.media.clearAllAssets();
	await f.editor.media.loadProjectMedia({ projectId: f.id, opening: true });
	return f.editor.media.getAssets()[0];
}

test("folder Relink also persists the chosen source and ignores old reverse originals after reopen", async () => {
	const f = await fixture();
	const probes = await import("@/media/probe");
	spyOn(probes, "probeMedia").mockResolvedValue(null);
	const result = await relink.relinkFromFiles(f.editor, [f.replacement]);
	expect(result.relinked).toEqual([f.mediaId]);
	expect(f.metadata.get(f.mediaId)?.editingOriginalId).toBeNull();
	const preview = await reopen(f);
	expect(preview.editingOriginalId).toBeNull();
	expect(f.editor.media.getEditingOriginal(f.mediaId)).toBeUndefined();
	expect(await bytes((await f.editor.media.withExportOriginals([preview]))[0].file)).toEqual(await bytes(f.replacement));
	expect(await bytes(f.files.get(f.oldOriginalId)!)).toEqual(await bytes(f.camera));
});

test.each(["manual", "folder"] as const)("%s Relink with a new converted source selects its exact original despite old reverse records and different enumeration order", async (method) => {
	const f = await fixture();
	const probes = await import("@/media/probe");
	spyOn(probes, "probeMedia").mockResolvedValue(null);
	// A simulated editor conversion supplies a small preview and the actual
	// green chosen file as camera original. Two reverse records will coexist.
	const proxy = new File([f.camera], "Preview.mp4", { type: "video/mp4" });
	spyOn(processing, "processMediaAssets").mockResolvedValue([{ ...f.base, name: f.replacement.name, file: proxy, editingOriginal: f.replacement }]);
	if (method === "manual") expect((await relink.relinkCandidateSelection(f.editor, { mediaId: f.mediaId, file: f.replacement })).ok).toBe(true);
	else expect((await relink.relinkFromFiles(f.editor, [f.replacement])).relinked).toEqual([f.mediaId]);
	const chosen = f.metadata.get(f.mediaId)?.editingOriginalId;
	expect(typeof chosen).toBe("string");
	expect(chosen).not.toBe(f.oldOriginalId);
	expect(f.metadata.get(chosen!)?.editingOriginalOf).toBe(f.mediaId);
	expect(await bytes(f.files.get(chosen!)!)).toEqual(await bytes(f.replacement));
	// Old reverse association is deliberately still present and listed last.
	const old = f.metadata.get(f.oldOriginalId)!;
	f.metadata.delete(f.oldOriginalId); f.metadata.set(f.oldOriginalId, old);
	const preview = await reopen(f);
	expect(preview.editingOriginalId).toBe(chosen);
	expect(f.editor.media.getEditingOriginal(f.mediaId)?.id).toBe(chosen!);
	expect(await bytes((await f.editor.media.withExportOriginals([preview]))[0].file)).toEqual(await bytes(f.replacement));
	expect(await bytes(f.files.get(f.oldOriginalId)!)).toEqual(await bytes(f.camera));
});

test("a later optional proxy explicitly rebinds the camera original to the new authoritative source", async () => {
	const f = await fixture();
	expect((await relink.relinkCandidateSelection(f.editor, { mediaId: f.mediaId, file: f.replacement })).ok).toBe(true);
	const live = f.editor.media.getAssets()[0];
	expect(live.editingOriginalId).toBeNull();
	const manager = f.editor.media as unknown as { swapInEditingCopy(args: { projectId: string; asset: MediaAsset; copy: File }): Promise<boolean> };
	expect(await manager.swapInEditingCopy({ projectId: f.id, asset: live, copy: new File([f.camera], "Editing copy.mp4", { type: "video/mp4" }) })).toBe(true);
	const chosen = f.metadata.get(f.mediaId)?.editingOriginalId;
	expect(typeof chosen).toBe("string");
	expect(chosen).not.toBe(f.oldOriginalId);
	expect(live.editingOriginalId).toBe(chosen);
	expect(await bytes((await f.editor.media.withExportOriginals([live]))[0].file)).toEqual(await bytes(f.replacement));
	const preview = await reopen(f);
	expect(preview.editingOriginalId).toBe(chosen);
	expect(await bytes((await f.editor.media.withExportOriginals([preview]))[0].file)).toEqual(await bytes(f.replacement));
	expect(await bytes(f.files.get(f.oldOriginalId)!)).toEqual(await bytes(f.camera));
});

test("if saving the newly selected original fails, export uses its saved preview, never a stale original", async () => {
	const f = await fixture();
	spyOn(processing, "processMediaAssets").mockResolvedValue([{ ...f.base, name: f.replacement.name, file: f.replacement, editingOriginal: f.replacement }]);
	const realSave = storage.saveMediaAsset.bind(storage);
	spyOn(storage, "saveMediaAsset").mockImplementation(args => {
		if (args.mediaAsset.editingOriginalOf === f.mediaId) return Promise.reject(new Error("synthetic camera backup IO failure"));
		return realSave(args);
	});
	expect((await relink.relinkCandidateSelection(f.editor, { mediaId: f.mediaId, file: f.replacement })).ok).toBe(true);
	const preview = await reopen(f);
	expect(typeof preview.editingOriginalId).toBe("string");
	expect(f.editor.media.getEditingOriginal(f.mediaId)).toBeUndefined();
	expect(await bytes((await f.editor.media.withExportOriginals([preview]))[0].file)).toEqual(await bytes(f.replacement));
	expect(await bytes(f.files.get(f.oldOriginalId)!)).toEqual(await bytes(f.camera));
});

test("a damaged retained-but-unselected original cannot warn about the new direct replacement", async () => {
	const f = await fixture();
	expect((await relink.relinkCandidateSelection(f.editor, { mediaId: f.mediaId, file: f.replacement })).ok).toBe(true);
	const damaged = await import("@/relink/damaged");
	try {
		// Simulate damage in a historical record, not the selected source.
		f.files.set(f.oldOriginalId, new File(["short"], f.camera.name, { type: "video/mp4" }));
		await reopen(f);
		expect(damaged.damagedOriginalOf(f.mediaId, f.id)).toBeNull();
		expect(await bytes((await f.editor.media.withExportOriginals(f.editor.media.getAssets()))[0].file)).toEqual(await bytes(f.replacement));
	} finally { damaged.forgetDamaged(f.oldOriginalId, { originalOf: f.mediaId, projectId: f.id }); }
});

test("a healthy retained old original cannot hide damage in the explicitly selected converted source", async () => {
	const f = await fixture();
	spyOn(processing, "processMediaAssets").mockResolvedValue([{ ...f.base, name: f.replacement.name, file: f.replacement, editingOriginal: f.replacement }]);
	expect((await relink.relinkCandidateSelection(f.editor, { mediaId: f.mediaId, file: f.replacement })).ok).toBe(true);
	const selected = f.metadata.get(f.mediaId)!.editingOriginalId!;
	const damaged = await import("@/relink/damaged");
	try {
		f.files.set(selected, new File(["short"], f.replacement.name, { type: "video/mp4" }));
		const old = f.metadata.get(f.oldOriginalId)!;
		f.metadata.delete(f.oldOriginalId); f.metadata.set(f.oldOriginalId, old);
		const preview = await reopen(f);
		expect(damaged.damagedOriginalOf(f.mediaId, f.id)).toBe(f.replacement.name);
		expect(f.editor.media.getEditingOriginal(f.mediaId)).toBeUndefined();
		expect(await bytes((await f.editor.media.withExportOriginals([preview]))[0].file)).toEqual(await bytes(f.replacement));
		expect(await bytes(f.files.get(f.oldOriginalId)!)).toEqual(await bytes(f.camera));
	} finally { damaged.forgetDamaged(selected, { originalOf: f.mediaId, projectId: f.id }); }
});

const parkedWrite = () => {
	let start!: () => void, release!: () => void;
	let fail!: (reason: Error) => void;
	const started = new Promise<void>(resolve => { start = resolve; });
	const gate = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
	return { start, started, gate, release, fail };
};

type TestFileAdapter = { set(args: { key: string; value: File }): Promise<void> };
const fileAdapter = (id: string) => (storage as unknown as {
	getProjectMediaAdapters(args: { projectId: string }): { mediaAssetsAdapter: TestFileAdapter };
}).getProjectMediaAdapters({ projectId: id }).mediaAssetsAdapter;

for (const method of ["manual", "folder"] as const) {
	for (const stage of ["visible", "camera"] as const) {
		test(`${method} Relink: native close waits for the accepted ${stage} write without publishing a pending import`, async () => {
			const f = await fixture();
			const tracker = await import("@/media/store-tracker");
			const probes = await import("@/media/probe");
			spyOn(probes, "probeMedia").mockResolvedValue(null);
			const proxy = new File([f.camera], "Preview.mp4", { type: "video/mp4" });
			spyOn(processing, "processMediaAssets").mockResolvedValue([{ ...f.base, name: f.replacement.name, file: proxy, editingOriginal: f.replacement }]);
			const IO = parkedWrite(), adapter = fileAdapter(f.id);
			const save = adapter.set.bind(adapter);
			spyOn(adapter, "set").mockImplementation(async args => {
				if (stage === "visible" ? args.key === f.mediaId : args.key !== f.mediaId) {
					IO.start(); await IO.gate;
				}
				await save(args);
			});
			const notices: string[] = [];
			const off = tracker.onStored(id => notices.push(id));
			const operation = method === "manual"
				? relink.relinkCandidateSelection(f.editor, { mediaId: f.mediaId, file: f.replacement })
				: relink.relinkFromFiles(f.editor, [f.replacement]);
			try {
				await IO.started;
				expect(tracker.hasPendingMediaStores()).toBe(true);
				expect(await tracker.flushPendingMediaStores(10)).toBe(false);
				// A Relink receipt must not enter the import lookup: a reopen
				// may have its own asset and listeners must not see a new import.
				expect(tracker.isStoring(f.mediaId, f.id)).toBe(false);
				expect(tracker.fileBeingStored(f.mediaId, f.id)).toBeUndefined();
				expect(notices).toEqual([]);
				const chosen = f.metadata.get(f.mediaId)?.editingOriginalId;
				expect(typeof chosen).toBe("string");
				if (stage === "camera") expect(await bytes(f.files.get(f.mediaId)!)).toEqual(await bytes(proxy));
				IO.release();
				const result = await operation;
				if ("ok" in result) expect(result.ok).toBe(true);
				else expect(result.relinked).toEqual([f.mediaId]);
				expect(await tracker.flushPendingMediaStores()).toBe(true);
				const preview = await reopen(f);
				expect(preview.editingOriginalId).toBe(chosen);
				expect(await bytes((await f.editor.media.withExportOriginals([preview]))[0].file)).toEqual(await bytes(f.replacement));
				expect(await bytes(f.files.get(f.oldOriginalId)!)).toEqual(await bytes(f.camera));
				expect(notices).toEqual([]);
			} finally { IO.release(); await operation; off(); await tracker.flushPendingMediaStores(); }
		});
	}

	test(`${method} Relink: failed accepted write refuses pending close then releases cleanly for retry`, async () => {
		const f = await fixture();
		const tracker = await import("@/media/store-tracker");
		const probes = await import("@/media/probe");
		spyOn(probes, "probeMedia").mockResolvedValue(null);
		const IO = parkedWrite(), adapter = fileAdapter(f.id);
		const save = adapter.set.bind(adapter);
		const spy = spyOn(adapter, "set").mockImplementation(async args => {
			if (args.key === f.mediaId) { IO.start(); await IO.gate; }
			await save(args);
		});
		const run = () => method === "manual"
			? relink.relinkCandidateSelection(f.editor, { mediaId: f.mediaId, file: f.replacement })
			: relink.relinkFromFiles(f.editor, [f.replacement]);
		const operation = run();
		try {
			await IO.started;
			const closing = tracker.flushPendingMediaStores();
			IO.fail(new Error("synthetic Relink write failure"));
			expect(await closing).toBe(false);
			const result = await operation;
			if ("ok" in result) expect(result.ok).toBe(false);
			else expect(result.relinked).toEqual([]);
			expect(tracker.hasPendingMediaStores()).toBe(false);
			expect(await tracker.flushPendingMediaStores()).toBe(true);
			expect(f.files.has(f.mediaId)).toBe(false);
			expect(await bytes(f.files.get(f.oldOriginalId)!)).toEqual(await bytes(f.camera));
			spy.mockRestore();
			const retry = await run();
			if ("ok" in retry) expect(retry.ok).toBe(true);
			else expect(retry.relinked).toEqual([f.mediaId]);
			expect(await bytes((await reopen(f)).file)).toEqual(await bytes(f.replacement));
		} finally { IO.release(); await operation; await tracker.flushPendingMediaStores(); }
	});
}
