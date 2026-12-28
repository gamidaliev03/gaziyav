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
