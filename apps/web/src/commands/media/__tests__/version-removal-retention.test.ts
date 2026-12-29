import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { TimelineElement } from "@/timeline/types";
import type { MediaAssetData, SerializedProject } from "@/services/storage/types";

let core: typeof import("@/core");
let storage: typeof import("@/services/storage/service").storageService;
let recovery: typeof import("@/services/storage/recovery");
let removal: typeof import("../remove-media-asset");
let scenes: typeof import("@/timeline/scenes");
let wasm: typeof import("@/wasm");
beforeAll(async () => {
	await installOpenCutWasm();
	[core, recovery, removal, scenes, wasm] = await Promise.all([
		import("@/core"), import("@/services/storage/recovery"), import("../remove-media-asset"),
		import("@/timeline/scenes"), import("@/wasm"),
	]);
	({ storageService: storage } = await import("@/services/storage/service"));
});
afterEach(() => { mock.restore(); core.EditorCore.reset(); });

const sample = async (file: string, name: string) => new File([
	await Bun.file(new URL("../../../relink/__tests__/fixtures/" + file, import.meta.url)).arrayBuffer(),
], name, { type: "video/mp4" });
const bytes = async (file: File) => new Uint8Array(await file.arrayBuffer());

async function fixture() {
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const id = crypto.randomUUID(), mediaId = "historical-clip", originalId = "historical-original", unusedId = "unused";
	const scene = scenes.buildDefaultScene({ name: "Original cut", isMain: true });
	scene.tracks.main.elements = [{
		id: "clip-v1", type: "video", mediaId, name: "Historical shot.mp4",
		startTime: wasm.ZERO_MEDIA_TIME, duration: wasm.mediaTime({ ticks: wasm.TICKS_PER_SECOND }),
		trimStart: wasm.ZERO_MEDIA_TIME, trimEnd: wasm.ZERO_MEDIA_TIME, params: {},
	} as TimelineElement & { type: "video" }];
	const project = {
		metadata: { id, name: "Synthetic version retention", duration: wasm.mediaTime({ ticks: wasm.TICKS_PER_SECOND }), createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 5, denominator: 1 }, canvasSize: { width: 96, height: 64 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	const projects = new Map<string, SerializedProject>();
	const allFiles = new Map<string, Map<string, File>>();
	const allMetadata = new Map<string, Map<string, MediaAssetData>>();
	const bucket = <T,>(all: Map<string, Map<string, T>>, id: string) => {
		let own = all.get(id);
		if (!own) all.set(id, own = new Map());
		return own;
	};
	const deleted: Array<{ projectId: string; key: string }> = [];
	spyOn(storage as unknown as { getProjectMediaAdapters: (args: { projectId: string }) => unknown }, "getProjectMediaAdapters").mockImplementation(({ projectId }) => {
		const files = bucket(allFiles, projectId), metadata = bucket(allMetadata, projectId);
		return {
			mediaAssetsAdapter: {
				get: async (key: string) => files.get(key) ?? null,
				set: async ({ key, value }: { key: string; value: File }) => { files.set(key, value); },
				remove: async (key: string) => { deleted.push({ projectId, key }); files.delete(key); },
				removeLeftovers: async () => 0,
				list: async () => [...files.keys()],
				clear: async () => { files.clear(); },
			},
			mediaMetadataAdapter: {
				getAll: async () => [...metadata.values()],
				get: async (key: string) => metadata.get(key) ?? null,
				list: async () => [...metadata.keys()],
				set: async ({ key, value }: { key: string; value: MediaAssetData }) => { metadata.set(key, value); },
				remove: async (key: string) => { metadata.delete(key); },
				clear: async () => { metadata.clear(); },
			},
		};
	});
	spyOn(storage as unknown as { copyToDisk: () => void }, "copyToDisk").mockImplementation(() => {});
	spyOn(storage, "saveSerializedProject").mockImplementation(async ({ serialized }) => { projects.set(serialized.metadata.id, structuredClone(serialized)); });
	spyOn(storage, "loadProject").mockImplementation(async ({ id }) => {
		const serialized = projects.get(id);
		return serialized ? { project: storage.deserializeProject({ serializedProject: serialized }) } : null;
	});
	// Actual ProjectBackupStore methods run against a synthetic in-memory adapter.
	const records = new Map<string, unknown>();
	spyOn(recovery.projectBackups as unknown as { getAdapter: () => unknown }, "getAdapter").mockReturnValue({
		get: async (key: string) => records.get(key) ?? null,
		list: async () => [...records.keys()],
		set: async ({ key, value }: { key: string; value: unknown }) => { records.set(key, structuredClone(value)); },
		remove: async (key: string) => { records.delete(key); },
	});
	const original = await sample("camera-red.mp4", "Camera original.mp4"), copy = await sample("relinked-green.mp4", "Historical shot.mp4");
	const base = { type: "video" as const, width: 96, height: 64, duration: 1, fps: 5 };
	await storage.saveMediaAsset({ projectId: id, mediaAsset: { ...base, id: mediaId, name: copy.name, file: copy, editingOriginalId: originalId } });
	await storage.saveMediaAsset({ projectId: id, mediaAsset: { ...base, id: originalId, name: original.name, file: original, editingOriginalOf: mediaId } });
	await storage.saveMediaAsset({ projectId: id, mediaAsset: { ...base, id: unusedId, name: "Never used.mp4", file: copy } });
	const v1 = storage.serializeProject({ project });
	await storage.saveSerializedProject({ serialized: v1 });
	const saved = await recovery.projectBackups.addVerified({ serialized: v1, reason: "save" });
	editor.project.setActiveProject({ project: storage.deserializeProject({ serializedProject: v1 }) });
	editor.scenes.initializeScenes({ scenes: editor.project.getActiveOrNull()!.scenes, currentSceneId: scene.id });
	await editor.media.loadProjectMedia({ projectId: id });
	expect(editor.media.getAssets().some(asset => asset.id === mediaId)).toBe(true);
	editor.media.removeMediaAsset({ projectId: id, id: mediaId });
	editor.media.removeMediaAsset({ projectId: id, id: unusedId });
	expect(editor.media.getAssets()).toEqual([]);
	expect(editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(0);
	const latest = { ...editor.project.getActiveOrNull()!, scenes: editor.scenes.getScenes() };
	await storage.saveSerializedProject({ serialized: storage.serializeProject({ project: latest }) });
	return { editor, id, mediaId, originalId, unusedId, saved, latest, projects, allFiles, allMetadata, records, deleted, original, copy };
}

test.each(["flush", "purge"] as const)("actual %s must keep media of a retained version independently restorable while hiding it from the latest edit", async mode => {
	const f = await fixture();
	try {
		if (mode === "flush") await removal.flushRemovedMedia(f.id);
		f.editor.project.closeProject();
		if (mode === "purge") await removal.purgeRemovedMedia(f.id);
		// Actual Restore previous version -> As new project copies required stored media.
		const restored = await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt });
		expect(restored).not.toBeNull();
		expect(await bytes(f.allFiles.get(restored!)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(restored!)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(f.allFiles.get(f.id)!.has(f.unusedId)).toBe(false);
		f.editor.project.setActiveProject({ project: f.latest });
		f.editor.scenes.initializeScenes({ scenes: f.latest.scenes, currentSceneId: f.latest.currentSceneId });
		await f.editor.media.loadProjectMedia({ projectId: f.id, opening: true });
		expect(f.editor.media.getAssets()).toEqual([]);
	} finally {
		for (const id of [f.mediaId, f.originalId, f.unusedId]) removal.holdOutOfUseMedia(f.id, id, false);
	}
});

function releaseFixture(f: Awaited<ReturnType<typeof fixture>>) {
	for (const id of [f.mediaId, f.originalId, f.unusedId]) removal.holdOutOfUseMedia(f.id, id, false);
}

test("when synthetic retained history expires, only then may its hidden media be collected", async () => {
	const f = await fixture();
	try {
		await removal.flushRemovedMedia(f.id);
		expect(f.allFiles.get(f.id)!.has(f.mediaId)).toBe(true);
		expect(f.allFiles.get(f.id)!.has(f.originalId)).toBe(true);
		expect(removal.isHeldForRemoval(f.id, f.mediaId)).toBe(true);
		expect(f.allFiles.get(f.id)!.has(f.unusedId)).toBe(false);
		f.editor.project.closeProject();
		// This is the fixture's in-memory backup store, not a user project.
		await recovery.projectBackups.removeAll({ projectId: f.id });
		await removal.purgeRemovedMedia(f.id);
		expect(f.allFiles.get(f.id)!.size).toBe(0);
		expect(removal.isHeldForRemoval(f.id, f.mediaId)).toBe(false);
		expect(removal.isHeldForRemoval(f.id, f.originalId)).toBe(false);
	} finally { releaseFixture(f); }
});

test("unreadable retained history fails closed; known unrelated files can be collected on a later retry", async () => {
	const f = await fixture();
	const read = recovery.projectBackups.list.bind(recovery.projectBackups);
	spyOn(recovery.projectBackups, "list").mockRejectedValueOnce(new Error("synthetic versions database unavailable")).mockImplementation(read);
	try {
		await removal.flushRemovedMedia(f.id);
		expect(f.deleted).toEqual([]);
		expect(removal.isHeldForRemoval(f.id, f.unusedId)).toBe(true);
		await removal.flushRemovedMedia(f.id);
		expect(f.deleted.map(entry => entry.key)).toEqual([f.unusedId]);
		expect(f.allFiles.get(f.id)!.has(f.mediaId)).toBe(true);
		expect(f.allFiles.get(f.id)!.has(f.originalId)).toBe(true);
	} finally { releaseFixture(f); }
});

test("an in-flight backup write can still name a removed asset and prevents reclamation until its version is known", async () => {
	const f = await fixture();
	const adapter = (recovery.projectBackups as unknown as { getAdapter(): { set(args: { key: string; value: unknown }): Promise<void> } }).getAdapter();
	const realSet = adapter.set.bind(adapter);
	const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	adapter.set = async (args) => { started.resolve(); await finish.promise; await realSet(args); };
	const snapshot = structuredClone(f.saved.project);
	(snapshot.scenes![0].tracks.main.elements[0] as { mediaId: string }).mediaId = f.unusedId;
	const saving = recovery.projectBackups.add({ serialized: snapshot, reason: "save" });
	try {
		await started.promise;
		expect(recovery.projectBackups.mediaRetentionRevision(f.id)).toBeNull();
		await removal.flushRemovedMedia(f.id);
		expect(f.deleted).toEqual([]);
		finish.resolve(); await saving;
		await removal.flushRemovedMedia(f.id);
		expect(f.deleted).toEqual([]);
		expect(f.allFiles.get(f.id)!.has(f.unusedId)).toBe(true);
	} finally { finish.resolve(); await saving.catch(() => {}); releaseFixture(f); }
});

test("transitive sources and authoritative originals needed by an older rendered result are protected", async () => {
	const f = await fixture();
	try {
		await recovery.projectBackups.removeAll({ projectId: f.id });
		await storage.saveMediaAsset({ projectId: f.id, mediaAsset: {
			id: "saved-effect", name: "Rendered effect.mp4", type: "video", file: f.copy,
			neural: { effect: "ai.autoColor", label: "Synthetic effect", key: "test", params: {}, sourceId: f.mediaId, originalId: f.mediaId, offset: 0 },
		}});
		const snapshot = structuredClone(f.saved.project);
		(snapshot.scenes![0].tracks.main.elements[0] as { mediaId: string }).mediaId = "saved-effect";
		const version = await recovery.projectBackups.addVerified({ serialized: snapshot, reason: "save" });
		await removal.flushRemovedMedia(f.id);
		f.editor.project.closeProject();
		const restored = await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: version.createdAt });
		expect(await bytes(f.allFiles.get(restored!)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(restored!)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(f.allFiles.get(f.id)!.has(f.unusedId)).toBe(false);
	} finally { releaseFixture(f); }
});

test("a genuine local recovery snapshot keeps its referenced removed source until recovery is cleared", async () => {
	const f = await fixture();
	const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const local = new Map<string, string>();
	Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
		getItem: (key: string) => local.get(key) ?? null,
		setItem: (key: string, value: string) => { local.set(key, String(value)); },
		removeItem: (key: string) => { local.delete(key); },
	}});
	try {
		const snapshot = structuredClone(f.saved.project);
		(snapshot.scenes![0].tracks.main.elements[0] as { mediaId: string }).mediaId = f.unusedId;
		const savedAt = recovery.recoverySnapshotTime();
		expect(recovery.writeRecoveryJournal({ serialized: snapshot, reason: "save-failed", savedAt })).toBe(true);
		await removal.flushRemovedMedia(f.id);
		expect(f.deleted).toEqual([]);
		expect(f.allFiles.get(f.id)!.has(f.unusedId)).toBe(true);
		await recovery.clearRecoveryJournalAsync({ projectId: f.id, through: savedAt });
		await removal.flushRemovedMedia(f.id);
		expect(f.deleted.map(entry => entry.key)).toEqual([f.unusedId]);
		expect(f.allFiles.get(f.id)!.has(f.mediaId)).toBe(true);
	} finally {
		releaseFixture(f);
		if (previous) Object.defineProperty(globalThis, "localStorage", previous);
		else delete (globalThis as { localStorage?: Storage }).localStorage;
	}
});

test("a backup requested during actual media reclamation cannot publish a snapshot referencing bytes being erased", async () => {
	const f = await fixture();
	const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	const remove = storage.deleteMediaAsset.bind(storage);
	spyOn(storage, "deleteMediaAsset").mockImplementation(async args => {
		if (args.id === f.unusedId) { started.resolve(); await finish.promise; }
		return remove(args);
	});
	const cleaning = removal.flushRemovedMedia(f.id);
	try {
		await started.promise;
		expect(recovery.projectBackups.mediaRetentionRevision(f.id)).toBeNull();
		const snapshot = structuredClone(f.saved.project);
		(snapshot.scenes![0].tracks.main.elements[0] as { mediaId: string }).mediaId = f.unusedId;
		await expect(recovery.projectBackups.add({ serialized: snapshot, reason: "save" })).rejects.toThrow("cleanup is in progress");
		expect(await f.editor.project.backupNow()).toBe(false);
		expect(await recovery.projectBackups.list({ projectId: f.id })).toHaveLength(1);
		finish.resolve(); await cleaning;
		expect(f.allFiles.get(f.id)!.has(f.unusedId)).toBe(false);
		expect(f.allFiles.get(f.id)!.has(f.mediaId)).toBe(true);
		// A fresh current snapshot, not the outdated rejected one, can be saved.
		expect(await f.editor.project.backupNow()).toBe(true);
		expect(await recovery.projectBackups.list({ projectId: f.id })).toHaveLength(2);
	} finally { finish.resolve(); await cleaning.catch(() => {}); releaseFixture(f); }
});


test("a failed storage delete releases the lease and the actual manual backup can succeed before retry", async () => {
	const f = await fixture();
	const remove = storage.deleteMediaAsset.bind(storage);
	spyOn(storage, "deleteMediaAsset").mockRejectedValueOnce(new Error("synthetic interrupted removal")).mockImplementation(remove);
	try {
		await removal.flushRemovedMedia(f.id);
		expect(removal.isHeldForRemoval(f.id, f.unusedId)).toBe(true);
		expect(typeof recovery.projectBackups.mediaRetentionRevision(f.id)).toBe("number");
		expect(await f.editor.project.backupNow()).toBe(true);
		await removal.flushRemovedMedia(f.id);
		expect(f.allFiles.get(f.id)!.has(f.unusedId)).toBe(false);
		expect(f.allFiles.get(f.id)!.has(f.mediaId)).toBe(true);
	} finally { releaseFixture(f); }
});

test("when an old version becomes the current edit, its held base and authoritative original become live again", async () => {
	const f = await fixture();
	try {
		await removal.flushRemovedMedia(f.id);
		f.editor.project.closeProject();
		// Only the synthetic stored edit is restored; the real open/purge then
		// must distinguish currently-used IDs from backup-only held ones.
		await storage.saveSerializedProject({ serialized: f.saved.project });
		const restored = storage.deserializeProject({ serializedProject: f.saved.project });
		f.editor.project.setActiveProject({ project: restored });
		f.editor.scenes.initializeScenes({ scenes: restored.scenes, currentSceneId: restored.currentSceneId });
		await f.editor.media.loadProjectMedia({ projectId: f.id, opening: true });
		expect(f.editor.media.getAssets().map(asset => asset.id)).toEqual([f.mediaId]);
		expect(removal.isHeldForRemoval(f.id, f.mediaId)).toBe(false);
		expect(removal.isHeldForRemoval(f.id, f.originalId)).toBe(false);
		expect(f.editor.media.getEditingOriginal(f.mediaId)?.id).toBe(f.originalId);
		expect(await bytes(f.editor.media.getEditingOriginal(f.mediaId)!.file)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

test("duplicating the latest project cannot consume the source project's live media undo", async () => {
	const f = await fixture();
	try {
		// A recent import may not occur in any retained checkpoint. History
		// is intentionally empty in this synthetic project.
		await recovery.projectBackups.removeAll({ projectId: f.id });
		const [copyId] = await f.editor.project.duplicateProjects({ ids: [f.id] });
		expect(copyId).not.toBe(f.id);
		expect(f.projects.get(copyId)!.scenes![0].tracks.main.elements).toHaveLength(0);
		expect([...f.allFiles.get(copyId)?.keys() ?? []]).toEqual([]);
		expect(f.deleted).toEqual([]);
		const source = f.allFiles.get(f.id)!;
		expect(source.has(f.mediaId)).toBe(true);
		expect(source.has(f.originalId)).toBe(true);
		expect(source.has(f.unusedId)).toBe(true);
		// Normal Undo commands restore both assets and timeline clip.
		f.editor.command.undo();
		f.editor.command.undo();
		expect(f.editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(1);
		expect(f.editor.media.getAssets().map(asset => asset.id).sort()).toEqual([f.mediaId, f.unusedId].sort());
		expect(await bytes(await storage.loadStoredMediaFile({ projectId: f.id, id: f.mediaId, name: f.copy.name }) as File)).toEqual(await bytes(f.copy));
		expect(await bytes(await storage.loadStoredMediaFile({ projectId: f.id, id: f.originalId, name: f.original.name }) as File)).toEqual(await bytes(f.original));
		// After current project is saved again, the genuine reopened project
		// must still be self-contained rather than an in-memory Undo illusion.
		const undone = { ...f.editor.project.getActiveOrNull()!, scenes: f.editor.scenes.getScenes() };
		await storage.saveSerializedProject({ serialized: storage.serializeProject({ project: undone }) });
		f.editor.project.closeProject();
		const stored = (await storage.loadProject({ id: f.id }))!.project;
		f.editor.project.setActiveProject({ project: stored });
		f.editor.scenes.initializeScenes({ scenes: stored.scenes, currentSceneId: stored.currentSceneId });
		await f.editor.media.loadProjectMedia({ projectId: f.id, opening: true });
		expect(f.editor.media.getAssets().map(asset => asset.id).sort()).toEqual([f.mediaId, f.unusedId].sort());
		expect(await bytes(f.editor.media.getEditingOriginal(f.mediaId)!.file)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

test("duplicating today's empty edit excludes backup-only bytes without altering retained versions in source", async () => {
	const f = await fixture();
	try {
		const [copyId] = await f.editor.project.duplicateProjects({ ids: [f.id] });
		expect(f.projects.get(copyId)!.scenes![0].tracks.main.elements).toHaveLength(0);
		expect([...f.allFiles.get(copyId)?.keys() ?? []]).toEqual([]);
		expect(f.deleted).toEqual([]);
		const restored = await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt });
		expect(restored).not.toBeNull();
		expect(await bytes(f.allFiles.get(restored!)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(restored!)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

test("copy of the saved cut keeps its referenced held original and all still-live media including locked scene", async () => {
	const f = await fixture();
	try {
		// Source was edited in memory, but duplicate reads a saved snapshot
		// that still has this locked clip. Its original is part of the copy.
		const snapshot = structuredClone(f.saved.project);
		snapshot.scenes![0].tracks.main.locked = true;
		await storage.saveSerializedProject({ serialized: snapshot });
		const liveId = "live-unplaced";
		await storage.saveMediaAsset({ projectId: f.id, mediaAsset: {
			id: liveId, type: "video", name: "Live unplaced.mp4", width: 96, height: 64,
			duration: 1, fps: 5, file: f.copy,
		} });
		await f.editor.media.loadProjectMedia({ projectId: f.id });
		expect(f.editor.media.getAssets().map(asset => asset.id)).toEqual([liveId]);
		const [copyId] = await f.editor.project.duplicateProjects({ ids: [f.id] });
		expect(f.projects.get(copyId)!.scenes![0].tracks.main.locked).toBe(true);
		expect(f.projects.get(copyId)!.scenes![0].tracks.main.elements).toHaveLength(1);
		expect([...f.allFiles.get(copyId)!.keys()].sort()).toEqual([f.mediaId, f.originalId, liveId].sort());
		expect(await bytes(f.allFiles.get(copyId)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(f.deleted).toEqual([]);
		expect(removal.isHeldForRemoval(f.id, f.unusedId)).toBe(true);
	} finally { releaseFixture(f); }
});

test.each(["timeline", "canvas"] as const)("Duplicate never publishes success after a required %s source read failed", async (kind) => {
	const f = await fixture();
	try {
		const snapshot = structuredClone(f.saved.project);
		const { emptyDoc, makeNode } = await import("@/nodes/model");
		const { makeGapClip } = await import("@/timeline/gaps");
		if (kind === "canvas") {
			snapshot.scenes![0].tracks.main.elements = [makeGapClip({ start: wasm.ZERO_MEDIA_TIME, duration: wasm.mediaTime({ ticks: wasm.TICKS_PER_SECOND }) }) as never];
			const boards = emptyDoc();
			boards.list[0].nodes.push(
				makeNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: f.mediaId } }),
				makeNode("video", { x: 200, y: 0 }, { mode: "generate", source: { from: "media", id: "missing-dormant" },
					takes: [{ type: "video", mediaId: "missing-dormant", madeAt: 0, sig: "old-optional-take" }] }),
			);
			snapshot.boards = boards;
		}
		await storage.saveSerializedProject({ serialized: snapshot });
		const internal = storage as unknown as { readMediaEntry(args: { projectId: string; id: string }): Promise<{ metadata: MediaAssetData | null; stored: File | null }> };
		const read = internal.readMediaEntry.bind(internal);
		let failed = false;
		const readSpy = spyOn(internal, "readMediaEntry").mockImplementation(async args => {
			if (!failed && args.projectId === f.id && args.id === f.mediaId) {
				failed = true;
				throw new Error("synthetic transient source read refusal");
			}
			return read(args);
		});
		const existing = [...f.projects.keys()];
		await expect(f.editor.project.duplicateProjects({ ids: [f.id] })).rejects.toThrow("required media");
		expect(failed).toBe(true);
		expect([...f.projects.keys()]).toEqual(existing);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(f.deleted.filter(row => row.projectId === f.id)).toEqual([]);
		readSpy.mockRestore();
		const [copyId] = await f.editor.project.duplicateProjects({ ids: [f.id] });
		expect(copyId).not.toBe(f.id);
		expect(await bytes(f.allFiles.get(copyId)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(copyId)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(f.projects.get(copyId)?.scenes?.[0].tracks.main.elements).toEqual(snapshot.scenes?.[0].tracks.main.elements);
		if (kind === "canvas") expect(f.projects.get(copyId)?.boards?.list[0].nodes).toHaveLength(2);
	} finally { releaseFixture(f); }
});

test.each(["duplicate", "restore"] as const)("%s refuses a missing explicit export camera even when the required editing preview is readable", async kind => {
	const f = await fixture();
	try {
		await storage.saveSerializedProject({ serialized: f.saved.project });
		const existing = [...f.projects.keys()];
		const internal = storage as unknown as { readMediaEntry(args: { projectId: string; id: string }): Promise<{ metadata: MediaAssetData | null; stored: File | null }> };
		const read = internal.readMediaEntry.bind(internal);
		let refused = false;
		const readSpy = spyOn(internal, "readMediaEntry").mockImplementation(async args => {
			if (!refused && args.projectId === f.id && args.id === f.originalId) {
				refused = true;
				throw new Error("synthetic selected-camera read failure");
			}
			return read(args);
		});
		const copy = async () => kind === "duplicate"
			? (await f.editor.project.duplicateProjects({ ids: [f.id] }))[0]
			: await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt });
		await expect(copy()).rejects.toThrow("required media");
		expect(refused).toBe(true);
		expect([...f.projects.keys()]).toEqual(existing);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		readSpy.mockRestore();
		const id = await copy();
		expect(id).not.toBeNull();
		expect(f.allMetadata.get(id!)!.get(f.mediaId)?.editingOriginalId).toBe(f.originalId);
		expect(f.allMetadata.get(id!)!.get(f.originalId)?.editingOriginalOf).toBe(f.mediaId);
		expect(await bytes(f.allFiles.get(id!)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(id!)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

test.each(["duplicate", "restore"] as const)("%s does not accept a selected camera owned by a different clip", async kind => {
	const f = await fixture();
	try {
		await storage.saveSerializedProject({ serialized: f.saved.project });
		const row = f.allMetadata.get(f.id)!.get(f.originalId)!;
		f.allMetadata.get(f.id)!.set(f.originalId, { ...row, editingOriginalOf: "other-clip" });
		const existing = [...f.projects.keys()];
		const copy = async () => kind === "duplicate"
			? (await f.editor.project.duplicateProjects({ ids: [f.id] }))[0]
			: await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt });
		await expect(copy()).rejects.toThrow("required media");
		expect([...f.projects.keys()]).toEqual(existing);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

test.each([undefined, null] as const)("legacy/explicit direct source (%j) without a usable optional camera can still be copied", async ownership => {
	const f = await fixture();
	try {
		await storage.saveSerializedProject({ serialized: f.saved.project });
		const row = f.allMetadata.get(f.id)!.get(f.mediaId)!;
		f.allMetadata.get(f.id)!.set(f.mediaId, { ...row, editingOriginalId: ownership });
		f.allFiles.get(f.id)!.delete(f.originalId); // synthetic optional original is genuinely absent
		const [duplicate] = await f.editor.project.duplicateProjects({ ids: [f.id] });
		const restored = await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt });
		for (const id of [duplicate, restored!]) {
			expect(await bytes(f.allFiles.get(id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
			expect(f.allMetadata.get(id)!.get(f.mediaId)?.editingOriginalId).toBe(ownership);
		}
	} finally { releaseFixture(f); }
});

test("real prepareExit never starts destructive media IO while the source command history can still undo", async () => {
	const f = await fixture();
	// The fixture's actual saved checkpoint predates the files to be
	// removed; no retained history requires their bytes in this case.
	await recovery.projectBackups.removeAll({ projectId: f.id });
	Reflect.set(f.editor.project, "isLoading", false);
	spyOn(f.editor.project, "refreshCard").mockResolvedValue();
	f.editor.save.start();
	const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	const remove = storage.deleteMediaAsset.bind(storage);
	spyOn(storage, "deleteMediaAsset").mockImplementation(async args => {
		if (args.projectId === f.id && args.id === f.mediaId) {
			entered.resolve();
			await finish.promise;
		}
		return remove(args);
	});
	const prepared = f.editor.project.prepareExit();
	try {
		const overlap = await Promise.race([
			entered.promise.then(() => "reclaim" as const),
			prepared.then(() => "prepared" as const),
		]);
		// The destructive IO, if it started in the old implementation,
		// is already accepted by the storage backend when Undo arrives.
		f.editor.command.undo();
		f.editor.command.undo();
		finish.resolve();
		await prepared;
		expect(f.editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(1);
		expect(f.deleted).toEqual([]);
		expect(overlap).toBe("prepared");
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { finish.resolve(); await prepared.catch(() => {}); f.editor.save.stop(); releaseFixture(f); }
});

test("normal exit reclaims removed media only after clearing Undo; same-project opener waits for its accepted cleanup", async () => {
	const f = await fixture();
	await recovery.projectBackups.removeAll({ projectId: f.id });
	Reflect.set(f.editor.project, "isLoading", false);
	spyOn(f.editor.project, "refreshCard").mockResolvedValue();
	f.editor.save.start();
	const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	const remove = storage.deleteMediaAsset.bind(storage);
	const observations: boolean[] = [];
	spyOn(storage, "deleteMediaAsset").mockImplementation(async args => {
		if (args.projectId === f.id) observations.push(!f.editor.project.getActiveOrNull() && !f.editor.command.canUndo());
		if (args.projectId === f.id && args.id === f.mediaId) {
			started.resolve();
			await finish.promise;
		}
		return remove(args);
	});
	let opening: Promise<void> | undefined;
	try {
		expect(await f.editor.project.exitProject()).toBe(true);
		expect(f.editor.project.getActiveOrNull()).toBeNull();
		await started.promise;
		expect(observations.every(Boolean)).toBe(true);
		// The normal loader, with only the migration adapter synthetic,
		// must not read a project until its already-accepted cleanup settles.
		spyOn(f.editor.project as unknown as { ensureStorageMigrations(): Promise<void> }, "ensureStorageMigrations").mockResolvedValue();
		spyOn(f.editor.project as unknown as { updateThumbnailFromTimeline(): Promise<boolean> }, "updateThumbnailFromTimeline").mockResolvedValue(false);
		const load = spyOn(storage, "loadProjectOrBackup").mockImplementation(async ({ id }) => storage.loadProject({ id }));
		opening = f.editor.project.loadProject({ id: f.id });
		await Promise.resolve();
		await Promise.resolve();
		expect(load).not.toHaveBeenCalled();
		finish.resolve();
		await opening;
		expect(load).toHaveBeenCalledTimes(1);
		expect(f.editor.project.getActiveOrNull()?.metadata.id).toBe(f.id);
		expect(f.editor.media.getAssets()).toEqual([]);
		expect([...f.allFiles.get(f.id)!.keys()]).toEqual([]);
		expect(f.editor.command.canUndo()).toBe(false);
	} finally { finish.resolve(); await opening?.catch(() => {}); f.editor.save.stop(); releaseFixture(f); }
});

test("accepted edit between preparation and actual Home close invalidates the ticket, preserves Undo and bytes", async () => {
	const f = await fixture();
	await recovery.projectBackups.removeAll({ projectId: f.id });
	Reflect.set(f.editor.project, "isLoading", false);
	spyOn(f.editor.project, "refreshCard").mockResolvedValue();
	f.editor.save.start();
	const prepare = f.editor.project.prepareExit.bind(f.editor.project);
	const interception = spyOn(f.editor.project, "prepareExit").mockImplementationOnce(async () => {
		const ok = await prepare();
		if (ok) {
			f.editor.command.undo();
			f.editor.command.undo();
		}
		return ok;
	}).mockImplementation(prepare);
	try {
		expect(await f.editor.project.exitProject()).toBe(false);
		expect(interception).toHaveBeenCalledTimes(1);
		expect(f.editor.project.getActiveOrNull()?.metadata.id).toBe(f.id);
		expect(f.editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(1);
		expect(f.deleted).toEqual([]);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		// A second ordinary Close now saves the accepted Undo and keeps
		// its source intact even after the editor history has ended.
		expect(await f.editor.project.exitProject()).toBe(true);
		expect(f.editor.project.getActiveOrNull()).toBeNull();
		expect(f.projects.get(f.id)!.scenes![0].tracks.main.elements).toHaveLength(1);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { f.editor.save.stop(); releaseFixture(f); }
});

async function restoreFixtureMedia(f: Awaited<ReturnType<typeof fixture>>) {
	// Actual Undo returns the source's current files to Media and its edit
	// to the timeline. Save a real current snapshot before duplicating it.
	f.editor.command.undo();
	f.editor.command.undo();
	const latest = { ...f.editor.project.getActiveOrNull()!, scenes: f.editor.scenes.getScenes() };
	await storage.saveSerializedProject({ serialized: storage.serializeProject({ project: latest }) });
}

test("interrupted duplicate media writes never publish a broken project or leave staged files", async () => {
	const f = await fixture();
	await restoreFixtureMedia(f);
	const copyWrite = storage.saveMediaAsset.bind(storage);
	const oneStored = Promise.withResolvers<void>();
	const releaseLate = Promise.withResolvers<void>();
	const lateStarted = Promise.withResolvers<void>();
	let destination = "";
	const seen: string[] = [];
	spyOn(storage, "saveMediaAsset").mockImplementation(async args => {
		if (args.projectId === f.id) return copyWrite(args);
		destination = args.projectId;
		seen.push(args.mediaAsset.id);
		if (args.mediaAsset.id === f.originalId) {
			await oneStored.promise;
			throw new Error("synthetic disk full while copying camera original");
		}
		if (args.mediaAsset.id === f.unusedId) {
			lateStarted.resolve();
			await releaseLate.promise;
		}
		const result = await copyWrite(args);
		if (args.mediaAsset.id === f.mediaId) oneStored.resolve();
		return result;
	});
	let duplicating: Promise<string[]> | undefined;
	try {
		duplicating = f.editor.project.duplicateProjects({ ids: [f.id] });
		// Retain a failure handler even while we wait for the accepted,
		// deliberately late write of another asset.
		const outcome = duplicating.then(() => "success", () => "failed");
		await lateStarted.promise;
		await oneStored.promise;
		// The baseline publishes metadata before copying media, so this
		// assertion sees a project pointing at a not-yet-complete file set.
		const visibleDuringStaging = [...f.projects.keys()];
		releaseLate.resolve();
		expect(await outcome).toBe("failed");
		expect(visibleDuringStaging).toEqual([f.id]);
		expect(seen.sort()).toEqual([f.mediaId, f.originalId, f.unusedId].sort());
		expect([...f.projects.keys()]).toEqual([f.id]);
		expect(f.allFiles.get(destination)?.size ?? 0).toBe(0);
		expect(f.allMetadata.get(destination)?.size ?? 0).toBe(0);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseLate.resolve(); await duplicating?.catch(() => {}); releaseFixture(f); }
});

test("successful duplicate publishes only once all media bytes and their original are staged", async () => {
	const f = await fixture();
	await restoreFixtureMedia(f);
	const save = storage.saveProject.bind(storage);
	const stagedAtPublish: Array<string[]> = [];
	spyOn(storage, "saveProject").mockImplementation(async args => {
		if (args.project.metadata.id !== f.id) {
			stagedAtPublish.push([...f.allFiles.get(args.project.metadata.id)?.keys() ?? []].sort());
			expect(await bytes(f.allFiles.get(args.project.metadata.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
			expect(await bytes(f.allFiles.get(args.project.metadata.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		}
		return save(args);
	});
	try {
		const [id] = await f.editor.project.duplicateProjects({ ids: [f.id] });
		expect(stagedAtPublish).toEqual([[f.mediaId, f.originalId, f.unusedId].sort()]);
		expect([...f.projects.keys()]).toEqual([f.id, id]);
		expect(f.projects.get(id)!.scenes![0].tracks.main.elements).toHaveLength(1);
	} finally { releaseFixture(f); }
});

for (const failure of ["absent", "committed", "unreadable"] as const) {
	test(`duplicate publication failure (${failure}) never deletes bytes of a published or unverified project`, async () => {
		const f = await fixture();
		await restoreFixtureMedia(f);
		const save = storage.saveProject.bind(storage);
		let destination = "";
		spyOn(storage, "saveProject").mockImplementation(async args => {
			if (args.project.metadata.id === f.id) return save(args);
			destination = args.project.metadata.id;
			if (failure === "committed") await save(args);
			throw new Error("synthetic metadata receipt failure");
		});
		spyOn(storage, "readStoredProject").mockImplementation(async ({ id }) => {
			if (failure === "unreadable" && id === destination) throw new Error("synthetic receipt lookup unavailable");
			return f.projects.get(id) ?? null;
		});
		try {
			await expect(f.editor.project.duplicateProjects({ ids: [f.id] })).rejects.toThrow("metadata receipt failure");
			expect(destination).not.toBe(f.id);
			expect(f.projects.has(destination)).toBe(failure === "committed");
			if (failure === "absent") {
				expect(f.allFiles.get(destination)?.size ?? 0).toBe(0);
				expect(f.allMetadata.get(destination)?.size ?? 0).toBe(0);
			} else {
				// A failed read must retain staged bytes: the row may exist.
				expect(await bytes(f.allFiles.get(destination)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
				expect(await bytes(f.allFiles.get(destination)!.get(f.originalId)!)).toEqual(await bytes(f.original));
			}
			expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
			expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		} finally { releaseFixture(f); }
	});
}

test("one failed member of a multi-project duplicate cannot publish any incomplete destinations", async () => {
	const f = await fixture();
	await restoreFixtureMedia(f);
	const other = crypto.randomUUID();
	const otherAsset = "second-source-only";
	const serialized = structuredClone(f.projects.get(f.id)!);
	serialized.metadata = { ...serialized.metadata, id: other, name: "Second synthetic project" };
	(serialized.scenes![0].tracks.main.elements[0] as { mediaId: string }).mediaId = otherAsset;
	await storage.saveSerializedProject({ serialized });
	await storage.saveMediaAsset({ projectId: other, mediaAsset: {
		id: otherAsset, type: "video", name: "Second source.mp4", file: f.copy,
		width: 96, height: 64, duration: 1, fps: 5,
	} });
	const copyWrite = storage.saveMediaAsset.bind(storage);
	const newIds = new Set<string>();
	spyOn(storage, "saveMediaAsset").mockImplementation(async args => {
		if (args.projectId === f.id || args.projectId === other) return copyWrite(args);
		newIds.add(args.projectId);
		if (args.mediaAsset.id === otherAsset) throw new Error("synthetic second-project copy failure");
		return copyWrite(args);
	});
	try {
		await expect(f.editor.project.duplicateProjects({ ids: [f.id, other] })).rejects.toThrow("second-project copy failure");
		expect(newIds.size).toBe(2);
		expect([...f.projects.keys()].sort()).toEqual([f.id, other].sort());
		for (const id of newIds) {
			expect(f.allFiles.get(id)?.size ?? 0).toBe(0);
			expect(f.allMetadata.get(id)?.size ?? 0).toBe(0);
		}
		expect(await bytes(f.allFiles.get(other)!.get(otherAsset)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

for (const mode of ["media", "file", "timeline"] as const) {
	test(`Restore as New cannot report success with a missing active Board ${mode} source`, async () => {
		const f = await fixture();
		const { emptyDoc, makeNode, immediateOutput } = await import("@/nodes/model");
		const snapshot = structuredClone(f.saved.project);
		const boards = emptyDoc();
		const board = boards.list[0];
		const picked = makeNode("video", { x: 0, y: 0 }, {
			mode,
			source: mode === "timeline"
				? { from: "clip", mediaId: f.unusedId, elementId: "old-clip", trackId: "old-track", name: "Historic input", type: "video" }
				: { from: "media", id: f.unusedId },
		});
		board.nodes.push(picked);
		snapshot.boards = boards;
		expect(immediateOutput(board, picked.id)?.mediaId).toBe(f.unusedId);
		const record = await recovery.projectBackups.addVerified({ serialized: snapshot, reason: "save" });
		// Simulate an already damaged historical media store, NOT a user
		// deletion: metadata still exists but this fixture's file is absent.
		f.allFiles.get(f.id)!.delete(f.unusedId);
		try {
			await expect(f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: record.createdAt })).rejects.toThrow("required media");
			expect([...f.projects.keys()]).toEqual([f.id]);
			expect([...f.allFiles.keys()]).toEqual([f.id]);
			expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
			expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		} finally { releaseFixture(f); }
	});
}

test("Restore as New keeps active Canvas picks with actual bytes, while dormant Generate picks and text/gaps remain optional", async () => {
	const f = await fixture();
	const { emptyDoc, makeNode, immediateOutput } = await import("@/nodes/model");
	const { makeGapClip } = await import("@/timeline/gaps");
	const snapshot = structuredClone(f.saved.project);
	const boards = emptyDoc();
	const board = boards.list[0];
	const picked = makeNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: f.mediaId } });
	const dormant = makeNode("video", { x: 200, y: 0 }, {
		mode: "generate", source: { from: "media", id: f.unusedId },
		takes: [{ type: "video", mediaId: f.unusedId, madeAt: 0, sig: "old-optional-take" }],
	});
	// Old saved boards omit the mode of a file-backed node; the actual
	// Canvas validator defaults it to File. Its source is real and present.
	const legacy = makeNode("video", { x: 300, y: 0 }, { source: { from: "media", id: f.mediaId } });
	delete legacy.mode;
	const text = makeNode("text", { x: 400, y: 0 }, {
		mode: "timeline", source: { from: "clip", mediaId: "", elementId: "words", trackId: "titles", name: "Title", type: "text", text: "Example" },
	});
	board.nodes.push(picked, dormant, legacy, text);
	snapshot.boards = boards;
	snapshot.scenes![0].tracks.main.elements.push(makeGapClip({ start: wasm.mediaTime({ ticks: wasm.TICKS_PER_SECOND }), duration: wasm.mediaTime({ ticks: wasm.TICKS_PER_SECOND }) }) as never);
	expect(immediateOutput(board,picked.id)?.mediaId).toBe(f.mediaId);
	expect(immediateOutput(board,dormant.id)).toBeUndefined();
	expect(immediateOutput(board,legacy.id)?.mediaId).toBe(f.mediaId);
	expect(immediateOutput(board,text.id)?.text).toBe("Example");
	const record = await recovery.projectBackups.addVerified({ serialized: snapshot, reason: "save" });
	f.allFiles.get(f.id)!.delete(f.unusedId);
	try {
		const id = await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: record.createdAt });
		expect(id).not.toBeNull();
		expect(f.projects.get(id!)!.boards?.list[0].nodes.find(node=>node.id===picked.id)?.source).toEqual(picked.source);
		expect(f.projects.get(id!)!.boards?.list[0].nodes.find(node=>node.id===legacy.id)?.source).toEqual(legacy.source);
		expect(await bytes(f.allFiles.get(id!)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(id!)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(f.projects.get(id!)!.scenes![0].tracks.main.elements).toHaveLength(2);
	} finally { releaseFixture(f); }
});

test("Restore as New cancellation after publication cannot erase copied files if removing the new project row fails", async () => {
	const f = await fixture();
	const ctrl = new AbortController();
	let destination = "";
	spyOn(storage, "saveSerializedProject").mockImplementation(async args => {
		f.projects.set(args.serialized.metadata.id, structuredClone(args.serialized));
		if (args.serialized.metadata.id !== f.id) {
			destination = args.serialized.metadata.id;
			ctrl.abort();
		}
	});
	spyOn(storage, "deleteProject").mockImplementation(async () => { throw new Error("synthetic tombstone store full"); });
	spyOn(storage, "readStoredProject").mockImplementation(async ({ id }) => f.projects.get(id) ?? null);
	try {
		const result = await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt, signal: ctrl.signal });
		expect(result).toBeNull();
		expect(destination).not.toBe(f.id);
		expect(f.projects.has(destination)).toBe(true);
		expect([...f.allFiles.get(destination)!.keys()].sort()).toEqual([f.mediaId, f.originalId, f.unusedId].sort());
		expect(await bytes(f.allFiles.get(destination)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(destination)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

test("Restore as New metadata receipt failure after a durable commit leaves that complete copy intact", async () => {
	const f = await fixture();
	let destination = "";
	spyOn(storage, "saveSerializedProject").mockImplementation(async args => {
		f.projects.set(args.serialized.metadata.id, structuredClone(args.serialized));
		if (args.serialized.metadata.id !== f.id) {
			destination = args.serialized.metadata.id;
			throw new Error("synthetic lost publication receipt");
		}
	});
	spyOn(storage, "readStoredProject").mockImplementation(async ({ id }) => f.projects.get(id) ?? null);
	try {
		await expect(f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt })).rejects.toThrow("save the restored project");
		expect(f.projects.has(destination)).toBe(true);
		expect([...f.allFiles.get(destination)!.keys()].sort()).toEqual([f.mediaId, f.originalId, f.unusedId].sort());
		expect(await bytes(f.allFiles.get(destination)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(destination)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

test("cancelled published Restore-as-New waits for document removal before reclaiming the copy's media", async () => {
	const f = await fixture();
	const controller = new AbortController();
	const started = Promise.withResolvers<void>(), proceed = Promise.withResolvers<void>();
	let destination = "";
	spyOn(storage, "saveSerializedProject").mockImplementation(async args => {
		f.projects.set(args.serialized.metadata.id, structuredClone(args.serialized));
		if (args.serialized.metadata.id !== f.id) {
			destination = args.serialized.metadata.id;
			controller.abort();
		}
	});
	spyOn(storage, "deleteProject").mockImplementation(async ({ id }) => {
		expect(id).toBe(destination);
		started.resolve();
		await proceed.promise;
		f.projects.delete(id);
	});
	spyOn(storage, "readStoredProject").mockImplementation(async ({ id }) => f.projects.get(id) ?? null);
	const restoring = f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt, signal: controller.signal });
	try {
		await started.promise;
		// All copied bytes stay available while the row is still visible
		// and the accepted metadata deletion awaits its durable receipt.
		expect(f.projects.has(destination)).toBe(true);
		expect(await bytes(f.allFiles.get(destination)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(destination)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		proceed.resolve();
		expect(await restoring).toBeNull();
		expect(f.projects.has(destination)).toBe(false);
		expect(f.allFiles.get(destination)?.size ?? 0).toBe(0);
		expect(f.allMetadata.get(destination)?.size ?? 0).toBe(0);
		expect(f.projects.has(f.id)).toBe(true);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
	} finally { proceed.resolve(); await restoring.catch(() => {}); releaseFixture(f); }
});

test("unknown Restore-as-New metadata receipt preserves staged bytes rather than assuming no project exists", async () => {
	const f = await fixture();
	let destination = "";
	spyOn(storage, "saveSerializedProject").mockImplementation(async args => {
		destination = args.serialized.metadata.id;
		throw new Error("synthetic save receipt unavailable");
	});
	spyOn(storage, "readStoredProject").mockImplementation(async ({ id }) => {
		if (id === destination) throw new Error("synthetic raw record unavailable");
		return f.projects.get(id) ?? null;
	});
	try {
		await expect(f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: f.saved.createdAt })).rejects.toThrow("save the restored project");
		expect(destination).not.toBe(f.id);
		expect(await bytes(f.allFiles.get(destination)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(destination)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

for (const mode of ["version", "recovery"] as const) {
	test(`in-place ${mode} restore makes retained historical media immediately readable in the live editor`, async () => {
		const f = await fixture();
		Reflect.set(f.editor.project, "isLoading", false);
		spyOn(storage, "readStoredProject").mockImplementation(async ({ id }) => f.projects.get(id) ?? null);
		spyOn(storage, "replaceProjectIf").mockImplementation(async ({ id, expectedUpdatedAt, serialized }) => {
			const previous = f.projects.get(id);
			if (!previous || previous.metadata.updatedAt !== expectedUpdatedAt) {
				return { replaced: false, conflict: !!previous, missing: !previous };
			}
			f.projects.set(id, structuredClone(serialized));
			return { replaced: true, conflict: false, missing: false };
		});
		spyOn(f.editor.project, "loadAllProjects").mockResolvedValue();
		try {
			expect(f.editor.media.getAssets()).toEqual([]);
			expect(f.editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(0);
			expect(removal.isHeldForRemoval(f.id, f.mediaId)).toBe(true);
			if (mode === "recovery") {
				Reflect.set(f.editor.project, "recoveryEntry", {
					projectId: f.id, savedAt: Date.now() + 2000, reason: "unload", project: f.saved.project,
				});
				expect(await f.editor.project.applyRecovery()).toBe(true);
			} else {
				expect(await f.editor.project.restoreVersion({ id: f.id, createdAt: f.saved.createdAt })).toBe(true);
			}
			expect(f.editor.project.getActiveOrNull()?.metadata.id).toBe(f.id);
			expect(f.editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(1);
			expect(f.projects.get(f.id)!.scenes![0].tracks.main.elements).toHaveLength(1);
			expect(f.editor.media.getAssets().map(a=>a.id)).toEqual([f.mediaId]);
			const live = f.editor.media.getAssets().find(asset=>asset.id===f.mediaId)!;
			expect(await bytes(live.file)).toEqual(await bytes(f.copy));
			expect(await bytes(f.editor.media.getEditingOriginal(f.mediaId)!.file)).toEqual(await bytes(f.original));
			expect(live.editingOriginalId).toBe(f.editor.media.getEditingOriginal(f.mediaId)!.id);
			expect(removal.isHeldForRemoval(f.id, f.mediaId)).toBe(false);
			expect(removal.isHeldForRemoval(f.id, f.originalId)).toBe(false);
			expect(removal.isHeldForRemoval(f.id, f.unusedId)).toBe(true);
			expect(f.deleted).toEqual([]);
			expect(f.editor.command.canUndo()).toBe(false);
		} finally { releaseFixture(f); }
	});
}

test("late in-place restore Media refresh cannot mutate a new project session or unhold old project files", async () => {
	const f = await fixture();
	Reflect.set(f.editor.project, "isLoading", false);
	spyOn(storage, "readStoredProject").mockImplementation(async ({ id }) => f.projects.get(id) ?? null);
	spyOn(storage, "replaceProjectIf").mockImplementation(async ({ id, expectedUpdatedAt, serialized }) => {
		const previous=f.projects.get(id);
		if(!previous||previous.metadata.updatedAt!==expectedUpdatedAt)return {replaced:false,conflict:!!previous,missing:!previous};
		f.projects.set(id,structuredClone(serialized));return {replaced:true,conflict:false,missing:false};
	});
	spyOn(f.editor.project, "loadAllProjects").mockResolvedValue();
	const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
	const load=storage.loadAllMediaAssets.bind(storage);
	spyOn(storage,"loadAllMediaAssets").mockImplementation(async args => {
		if (args.projectId===f.id) { entered.resolve(); await release.promise; }
		return load(args);
	});
	const restore=f.editor.project.restoreVersion({id:f.id,createdAt:f.saved.createdAt});
	try{
		await entered.promise;
		f.editor.project.closeProject();
		const otherId=crypto.randomUUID();
		const scene=scenes.buildDefaultScene({name:"New active project",isMain:true});
		const project={...f.latest,metadata:{...f.latest.metadata,id:otherId},scenes:[scene],currentSceneId:scene.id};
		f.editor.project.setActiveProject({project});
		f.editor.scenes.initializeScenes({scenes:project.scenes,currentSceneId:scene.id});
		const otherAsset={id:"new-live-asset",name:"other.mp4",type:"video" as const,file:f.copy,width:96,height:64,duration:1,fps:5};
		f.editor.media.setAssets({assets:[otherAsset]});
		release.resolve();
		expect(await restore).toBe(true); // old project committed before navigation
		expect(f.editor.project.getActiveOrNull()?.metadata.id).toBe(otherId);
		expect(f.editor.media.getAssets()).toEqual([otherAsset]);
		expect(removal.isHeldForRemoval(f.id,f.mediaId)).toBe(true);
		expect(removal.isHeldForRemoval(f.id,f.originalId)).toBe(true);
		expect(f.deleted).toEqual([]);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
	}finally{release.resolve();await restore.catch(()=>{});releaseFixture(f);}
});

test("Undo of an imported timeline clip cannot erase the full-quality media of a retained named version", async () => {
	const f = await fixture();
	const { AddMediaAssetCommand, flushPendingMediaWrites } = await import("../add-media-asset");
	const { BatchCommand } = await import("@/commands/batch-command");
	const { InsertElementCommand } = await import("@/commands/timeline/element/insert-element");
	const cmd = new AddMediaAssetCommand({ projectId: f.id, asset: {
		name: "New imported cut.mp4", type: "video", file: f.copy, width: 96, height: 64, duration: 1, fps: 5,
		editingOriginal: f.original,
	} });
	const assetId = cmd.getAssetId();
	let cameraId: string | undefined;
	try {
		const element = {
			id: "new-editor-clip", type: "video", mediaId: assetId, name: "New imported cut.mp4",
			startTime: wasm.ZERO_MEDIA_TIME, duration: wasm.mediaTime({ ticks: wasm.TICKS_PER_SECOND }),
			trimStart: wasm.ZERO_MEDIA_TIME, trimEnd: wasm.ZERO_MEDIA_TIME, params: {},
		} as TimelineElement & { type: "video" };
		f.editor.command.execute({ command: new BatchCommand([cmd, new InsertElementCommand({
			element, placement: { mode: "auto", trackType: "video" },
		})]) });
		await flushPendingMediaWrites(f.id);
		cameraId = f.editor.media.getEditingOriginal(assetId)?.id;
		expect(cameraId).toBeDefined();
		expect(f.allFiles.get(f.id)?.has(assetId)).toBe(true);
		expect(f.allFiles.get(f.id)?.has(cameraId!)).toBe(true);
		const importedEdit = { ...f.editor.project.getActiveOrNull()!, scenes: f.editor.scenes.getScenes() };
		const snapshot = storage.serializeProject({ project: importedEdit });
		await storage.saveSerializedProject({ serialized: snapshot });
		const version = await recovery.projectBackups.addVerified({ serialized: snapshot, reason: "save" });
		f.editor.command.undo();
		await flushPendingMediaWrites(f.id);
		expect(f.editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(0);
		expect(f.editor.media.getAssets().some(a => a.id === assetId)).toBe(false);
		await storage.saveSerializedProject({ serialized: storage.serializeProject({ project: { ...f.editor.project.getActiveOrNull()!, scenes: f.editor.scenes.getScenes() } }) });
		expect(f.allFiles.get(f.id)!.has(assetId)).toBe(true);
		expect(await bytes(f.allFiles.get(f.id)!.get(assetId)!)).toEqual(await bytes(f.copy));
		expect(f.allFiles.get(f.id)!.has(cameraId!)).toBe(true);
		expect(await bytes(f.allFiles.get(f.id)!.get(cameraId!)!)).toEqual(await bytes(f.original));
		expect(removal.isHeldForRemoval(f.id, assetId)).toBe(true);
		expect(removal.isHeldForRemoval(f.id, cameraId!)).toBe(true);
		f.editor.project.closeProject();
		const latest = (await storage.loadProject({ id: f.id }))!.project;
		f.editor.project.setActiveProject({ project: latest });
		f.editor.scenes.initializeScenes({ scenes: latest.scenes, currentSceneId: latest.currentSceneId });
		await f.editor.media.loadProjectMedia({ projectId: f.id, opening: true });
		expect(f.editor.media.getAssets().some(a => a.id === assetId)).toBe(false);
		expect(f.allFiles.get(f.id)!.has(assetId)).toBe(true);
		f.editor.project.closeProject();
		const restored = await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: version.createdAt });
		expect(restored).not.toBeNull();
		expect(await bytes(f.allFiles.get(restored!)!.get(assetId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(restored!)!.get(cameraId!)!)).toEqual(await bytes(f.original));
		// Only the synthetic original project's versions are now expired.
		await recovery.projectBackups.removeAll({ projectId: f.id });
		await removal.purgeRemovedMedia(f.id);
		expect(f.allFiles.get(f.id)!.has(assetId)).toBe(false);
		expect(f.allFiles.get(f.id)!.has(cameraId!)).toBe(false);
		expect(await bytes(f.allFiles.get(restored!)!.get(cameraId!)!)).toEqual(await bytes(f.original));
	} finally {
		removal.holdOutOfUseMedia(f.id, assetId, false);
		if (cameraId) removal.holdOutOfUseMedia(f.id, cameraId, false);
		releaseFixture(f);
	}
});

test("late Retry completion after Undo cannot erase media already captured in a retained version", async () => {
	const f = await fixture();
	const { AddMediaAssetCommand, flushPendingMediaWrites, getFailedMediaImports } = await import("../add-media-asset");
	const { InsertElementCommand } = await import("@/commands/timeline/element/insert-element");
	const command = new AddMediaAssetCommand({ projectId: f.id, asset: {
		name: f.copy.name, type: "video", file: f.copy, width: 96, height: 64, duration: 1, fps: 5, editingOriginal: f.original,
	} });
	const assetId = command.getAssetId();
	let cameraId: string | undefined;
	const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	let pending: Promise<boolean> | undefined;
	const save = storage.saveMediaAsset.bind(storage);
	let first = true;
	try {
		spyOn(storage, "saveMediaAsset").mockImplementation(async args => {
			if (args.projectId === f.id && args.mediaAsset.id === assetId && first) {
				first = false;
				throw new Error("synthetic initial import failure");
			}
			const result = await save(args);
			if (args.projectId === f.id && args.mediaAsset.editingOriginalOf === assetId) {
				entered.resolve();
				await release.promise; // bytes actually committed, receipt still pending
			}
			return result;
		});
		f.editor.command.execute({ command });
		await flushPendingMediaWrites(f.id);
		const notice = getFailedMediaImports(f.id)[0];
		expect(notice).toBeDefined();
		expect(f.editor.media.getAssets().some(a => a.id === assetId)).toBe(false);
		pending = notice.retry();
		await entered.promise;
		cameraId = f.editor.media.getEditingOriginal(assetId)?.id;
		expect(cameraId).toBeDefined();
		expect(await bytes(f.allFiles.get(f.id)!.get(assetId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(cameraId!)!)).toEqual(await bytes(f.original));
		const element = { id: "retried", type: "video", mediaId: assetId, name: f.copy.name,
			startTime: wasm.ZERO_MEDIA_TIME, duration: wasm.mediaTime({ ticks: wasm.TICKS_PER_SECOND }),
			trimStart: wasm.ZERO_MEDIA_TIME, trimEnd: wasm.ZERO_MEDIA_TIME, params: {},
		} as TimelineElement & { type: "video" };
		f.editor.command.execute({ command: new InsertElementCommand({ element, placement: { mode: "auto", trackType: "video" } }) });
		await storage.saveSerializedProject({ serialized: storage.serializeProject({ project: { ...f.editor.project.getActiveOrNull()!, scenes: f.editor.scenes.getScenes() } }) });
		expect(await f.editor.project.backupNow()).toBe(true);
		const version = (await recovery.projectBackups.list({ projectId: f.id })).find(item =>
			item.project.scenes?.some(scene => scene.tracks.main.elements.some(clip => "mediaId" in clip && clip.mediaId === assetId)))!;
		expect(version).toBeDefined();
		f.editor.command.undo();
		f.editor.command.undo();
		expect(f.editor.media.getAssets().some(a => a.id === assetId)).toBe(false);
		expect(f.editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(0);
		await storage.saveSerializedProject({ serialized: storage.serializeProject({ project: { ...f.editor.project.getActiveOrNull()!, scenes: f.editor.scenes.getScenes() } }) });
		release.resolve();
		expect(await pending).toBe(false);
		await flushPendingMediaWrites(f.id);
		expect(f.allFiles.get(f.id)!.has(assetId)).toBe(true);
		expect(f.allFiles.get(f.id)!.has(cameraId!)).toBe(true);
		expect(removal.isHeldForRemoval(f.id, assetId)).toBe(true);
		expect(removal.isHeldForRemoval(f.id, cameraId!)).toBe(true);
		f.editor.project.closeProject();
		const restored = await f.editor.project.restoreVersionAsNewProject({ id: f.id, createdAt: version.createdAt });
		expect(restored).not.toBeNull();
		expect(await bytes(f.allFiles.get(restored!)!.get(assetId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(restored!)!.get(cameraId!)!)).toEqual(await bytes(f.original));
		// Expiration is restricted to these synthetic backups and media.
		await recovery.projectBackups.removeAll({ projectId: f.id });
		await removal.purgeRemovedMedia(f.id);
		expect(f.allFiles.get(f.id)!.has(assetId)).toBe(false);
		expect(f.allFiles.get(f.id)!.has(cameraId!)).toBe(false);
		expect(await bytes(f.allFiles.get(restored!)!.get(cameraId!)!)).toEqual(await bytes(f.original));
	} finally {
		release.resolve();
		await pending?.catch(() => {});
		await flushPendingMediaWrites(f.id);
		removal.holdOutOfUseMedia(f.id, assetId, false);
		if (cameraId) removal.holdOutOfUseMedia(f.id, cameraId, false);
		releaseFixture(f);
	}
});

test("editor Versions → Open as a copy refuses to publish a snapshot missing a required clip", async () => {
	const f = await fixture();
	const { openVersionAsCopy } = await import("@/project/versions");
	try {
		// Simulate only the fixture's missing on-disk source, not any user files.
		f.allFiles.get(f.id)!.delete(f.mediaId);
		spyOn(f.editor.save, "flush").mockResolvedValue(true);
		const existing = new Set(f.projects.keys());
		await expect(openVersionAsCopy(f.id, {
			where: "browser", key: String(f.saved.createdAt), at: f.saved.createdAt, reason: "save",
		}, "Broken version")).rejects.toThrow("required media");
		expect(new Set(f.projects.keys())).toEqual(existing);
	} finally { releaseFixture(f); }
});

test("editor Versions → Open as a copy retains committed destination media when its publication receipt and rollback are uncertain", async () => {
	const f = await fixture();
	const { openVersionAsCopy } = await import("@/project/versions");
	let destination: string | undefined;
	try {
		spyOn(f.editor.save, "flush").mockResolvedValue(true);
		spyOn(storage, "saveSerializedProject").mockImplementation(async ({ serialized }) => {
			f.projects.set(serialized.metadata.id, structuredClone(serialized));
			if (serialized.metadata.id !== f.id) {
				destination = serialized.metadata.id;
				throw new Error("synthetic lost publication receipt");
			}
		});
		spyOn(storage, "readStoredProject").mockImplementation(async ({ id }) => f.projects.get(id) ?? null);
		spyOn(storage, "deleteProject").mockImplementation(async () => { throw new Error("synthetic metadata removal unavailable"); });
		await expect(openVersionAsCopy(f.id, {
			where: "browser", key: String(f.saved.createdAt), at: f.saved.createdAt, reason: "save",
		}, "Saved copy")).rejects.toThrow();
		expect(destination).toBeDefined();
		expect(f.projects.has(destination!)).toBe(true);
		expect(f.allFiles.get(destination!)!.has(f.mediaId)).toBe(true);
		expect(await bytes(f.allFiles.get(destination!)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(destination!)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { releaseFixture(f); }
});

test("editor disk version uses the same validated copy path and retains the chosen display name", async () => {
	const f = await fixture();
	const { openVersionAsCopy } = await import("@/project/versions");
	try {
		spyOn(f.editor.save, "flush").mockResolvedValue(true);
		const path = `/api/project-files/${encodeURIComponent(f.id)}/versions/synthetic.json`;
		spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: RequestInfo | URL) => {
			expect(String(input)).toBe(path);
			return new Response(JSON.stringify({ project: f.saved.project }), { status: 200 });
		}, { preconnect: globalThis.fetch.preconnect }));
		const result = await openVersionAsCopy(f.id, {
			where: "disk", key: "synthetic.json", at: f.saved.createdAt, reason: "kept",
		}, "Disk cut at noon");
		expect(result).not.toBeNull();
		expect(f.projects.get(result!)?.metadata.name).toBe("Disk cut at noon");
		expect(await bytes(f.allFiles.get(result!)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(result!)!.get(f.originalId)!)).toEqual(await bytes(f.original));
		expect(f.editor.project.getActiveOrNull()?.metadata.id).toBe(f.id);
	} finally { releaseFixture(f); }
});

test("editor Versions copy abandons only its staged destination if the same source project is reopened during copy", async () => {
	const f = await fixture();
	const { openVersionAsCopy } = await import("@/project/versions");
	const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	let destination: string | undefined;
	let pending: Promise<string | null> | undefined;
	try {
		spyOn(f.editor.save, "flush").mockResolvedValue(true);
		const save = storage.saveMediaAsset.bind(storage);
		spyOn(storage, "saveMediaAsset").mockImplementation(async args => {
			if (args.projectId !== f.id && !destination) {
				destination = args.projectId;
				entered.resolve();
				await release.promise;
			}
			return save(args);
		});
		pending = openVersionAsCopy(f.id, {
			where: "browser", key: String(f.saved.createdAt), at: f.saved.createdAt, reason: "save",
		}, "Abandoned copy");
		await entered.promise;
		f.editor.project.closeProject();
		f.editor.project.setActiveProject({ project: f.latest });
		f.editor.scenes.initializeScenes({ scenes: f.latest.scenes, currentSceneId: f.latest.currentSceneId });
		release.resolve();
		expect(await pending).toBeNull();
		expect(f.projects.has(destination!)).toBe(false);
		expect(f.allFiles.get(destination!)!.size).toBe(0);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally { release.resolve(); await pending?.catch(() => {}); releaseFixture(f); }
});

test("a native disk-only retained version protects its exact camera files after browser backups expire", async () => {
	const f = await fixture();
	const win = Object.getOwnPropertyDescriptor(globalThis, "window");
	const local = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const values = new Map<string, string>();
	try {
		await recovery.projectBackups.removeAll({ projectId: f.id });
		Object.defineProperty(globalThis, "window", { configurable: true, value: { studioApp: {} } });
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => values.set(key, value),
			removeItem: (key: string) => values.delete(key),
		} });
		spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === `/api/studio/journal/${f.id}`) return Response.json(null);
			if (url === `/api/project-files/${f.id}/media-retention`) return Response.json({ mediaIds: [f.mediaId, f.originalId] });
			throw new Error("Unexpected fixture request " + url);
		}, { preconnect: globalThis.fetch.preconnect }));
		await removal.flushRemovedMedia(f.id);
		expect(f.allFiles.get(f.id)!.has(f.mediaId)).toBe(true);
		expect(f.allFiles.get(f.id)!.has(f.originalId)).toBe(true);
		expect(f.allFiles.get(f.id)!.has(f.unusedId)).toBe(false);
		expect(removal.isHeldForRemoval(f.id, f.mediaId)).toBe(true);
		expect(await bytes(f.allFiles.get(f.id)!.get(f.mediaId)!)).toEqual(await bytes(f.copy));
		expect(await bytes(f.allFiles.get(f.id)!.get(f.originalId)!)).toEqual(await bytes(f.original));
	} finally {
		if (win) Object.defineProperty(globalThis, "window", win); else Reflect.deleteProperty(globalThis, "window");
		if (local) Object.defineProperty(globalThis, "localStorage", local); else Reflect.deleteProperty(globalThis, "localStorage");
		releaseFixture(f);
	}
});

test("Duplicate must not silently omit a currently visible unplaced media file after its transient read fails", async () => {
 const f = await fixture();
 try {
  // Today's saved edit is empty. The other retained files belong only to
  // older versions; this newly imported genuine file is visible in Media,
  // not used by the timeline or a Canvas node.
  const id = "new-visible-unplaced";
  await storage.saveMediaAsset({ projectId: f.id, mediaAsset: { id, name: "Unplaced camera.mp4", type: "video", width: 96, height: 64, duration: 1, fps: 5, file: f.original } });
  await f.editor.media.loadProjectMedia({ projectId: f.id });
  expect(f.editor.media.getAssets().map(asset => asset.id)).toContain(id);
  expect(f.editor.scenes.getActiveSceneOrNull()!.tracks.main.elements).toHaveLength(0);
  const read = (storage as unknown as { readMediaEntry: (args: { projectId: string; id: string }) => Promise<unknown> }).readMediaEntry.bind(storage);
  let refused = false;
  const spy = spyOn(storage as unknown as { readMediaEntry: (args: { projectId: string; id: string }) => Promise<unknown> }, "readMediaEntry").mockImplementation(args => {
   if (args.projectId === f.id && args.id === id && !refused) { refused = true; return Promise.reject(new Error("synthetic interrupted unplaced media read")); }
   return read(args);
  });
  const existing = [...f.projects.keys()];
  await expect(f.editor.project.duplicateProjects({ ids: [f.id] })).rejects.toThrow("required media");
  expect(refused).toBe(true);
  expect([...f.projects.keys()]).toEqual(existing);
  expect(await bytes(f.allFiles.get(f.id)!.get(id)!)).toEqual(await bytes(f.original));
  expect(f.deleted.filter(row => row.projectId === f.id)).toEqual([]);
  spy.mockRestore();
  const [copyId] = await f.editor.project.duplicateProjects({ ids: [f.id] });
  expect([...f.allFiles.get(copyId)!.keys()]).toEqual([id]);
  expect(await bytes(f.allFiles.get(copyId)!.get(id)!)).toEqual(await bytes(f.original));
  expect(f.projects.get(copyId)!.scenes![0].tracks.main.elements).toHaveLength(0);
 } finally { releaseFixture(f); }
});
