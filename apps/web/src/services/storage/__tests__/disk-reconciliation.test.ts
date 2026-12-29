import { afterEach, beforeEach, expect, spyOn, test, mock } from "bun:test";
import { storageService } from "@/services/storage/service";
import { projectBackups } from "@/services/storage/recovery";
import * as tombstones from "@/services/storage/tombstones";
import { reconcileDiskProject, type ProjectDiskCopy } from "@/services/storage/project-copy";
import type { MediaAssetData, SerializedProject } from "@/services/storage/types";
import type { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";

const id = "test-project";
const instant = (seconds: number) => new Date(1_700_000_000_000 + seconds * 1000).toISOString();
const project = (seconds: number, name: string, mediaId?: string): SerializedProject => ({
	metadata: { id, name, createdAt: instant(0), updatedAt: instant(seconds), duration: 0 as SerializedProject["metadata"]["duration"] },
	version: 31,
	currentSceneId: "scene",
	settings: { canvasSize: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, background: { type: "color", color: "#000" } },
	scenes: [{ id: "scene", name: "Scene", isMain: true, createdAt: instant(0), updatedAt: instant(seconds), bookmarks: [],
		tracks: { overlay: [], audio: [], main: { id: "track", type: "video", name: "Video", hidden: false, muted: false,
			elements: mediaId ? [{ id: "clip", type: "video", mediaId, name: "Clip", startTime: 0, duration: 1, trimStart: 0, trimEnd: 0, params: {} } as never] : [] } },
	}],
});
const diskCopy = (snapshot: SerializedProject, media: MediaAssetData[] = []): ProjectDiskCopy =>
	({ v: 1, savedAt: Date.parse(instant(100)), project: snapshot, media });
const asset = (mediaId: string, name: string): MediaAssetData => ({ id: mediaId, name, size: 26, lastModified: 1, type: "video" });

const service = storageService as unknown as {
	projectsAdapter: IndexedDBAdapter<SerializedProject>;
	ensureMigrations(): Promise<void>;
	getProjectMediaAdapters(arg: { projectId: string }): { mediaMetadataAdapter: IndexedDBAdapter<MediaAssetData> };
	diskCopyOf(projectId: string): Promise<ProjectDiskCopy | null>;
	copyToDisk(id: string): void;
};

let local: SerializedProject | null;
let copy: ProjectDiskCopy | null;
let dbMedia: Map<string, MediaAssetData>;
let race: (() => void) | undefined;
const originalFetch = globalThis.fetch;
const windowBefore = Object.getOwnPropertyDescriptor(globalThis, "window");

beforeEach(() => {
	local = null;
	copy = null;
	dbMedia = new Map();
	race = undefined;
	Object.defineProperty(globalThis, "window", { configurable: true, value: { studioApp: {} } });
	globalThis.fetch = (async (arg: string | URL | Request) => {
		const request = typeof arg === "string" ? arg : arg.toString();
		if (request !== `/api/project-files/${id}`) throw new Error(`Unexpected request: ${request}`);
		return Response.json(copy);
	}) as typeof fetch;
	spyOn(service, "ensureMigrations").mockResolvedValue();
	spyOn(service, "copyToDisk").mockImplementation(() => {});
	spyOn(projectBackups, "list").mockResolvedValue([]);
});

afterEach(() => {
	mock.restore();
	globalThis.fetch = originalFetch;
	if (windowBefore) Object.defineProperty(globalThis, "window", windowBefore);
	else Reflect.deleteProperty(globalThis, "window");
});

function installStorage() {
	const get = spyOn(service.projectsAdapter, "get").mockImplementation(async () => local);
	const put = spyOn(service.projectsAdapter, "replaceIf").mockImplementation(async (_key, choose) => {
		race?.();
		const selected = choose(local);
		if (selected) local = selected;
		return { value: local, replaced: selected !== null };
	});
	const mediaAdapter = {
		list: mock(async () => [...dbMedia.keys()]),
		getAll: mock(async () => [...dbMedia.values()]),
		replaceIf: mock(async (key: string, choose: (current: MediaAssetData | null) => MediaAssetData | null) => {
			const current = dbMedia.get(key) ?? null;
			const updated = choose(current);
			if (updated) dbMedia.set(key, updated);
			return { value: updated ?? current, replaced: updated !== null };
		}),
	};
	spyOn(service, "getProjectMediaAdapters").mockReturnValue({ mediaMetadataAdapter: mediaAdapter as unknown as IndexedDBAdapter<MediaAssetData> });
	return { get, put, mediaAdapter };
}

function olderProject(name: string): SerializedProject {
	const snapshot = project(2, name, "used");
	snapshot.version = 30;
	Object.assign(snapshot.scenes[0].tracks.main.elements[0], { masks: [{ type: "custom" }] });
	return snapshot;
}

test("a pre-upgrade disk mirror is upgraded before restoring its newer edit", async () => {
	installStorage();
	local = project(1, "Earlier");
	copy = diskCopy(olderProject("Disk edit"));
	const result = await storageService.loadProjectOrBackup({ id });
	expect(result?.project.version).toBe(31);
	expect(local?.scenes[0].tracks.main.elements[0]).toMatchObject({ masks: [{ type: "freeform" }] });
	expect(copy.project.scenes[0].tracks.main.elements[0]).toMatchObject({ masks: [{ type: "custom" }] });
});

test("an older browser backup gets migrated before publishing the fallback row", async () => {
	const { put } = installStorage();
	spyOn(projectBackups, "list").mockResolvedValue([
		{ projectId: id, project: olderProject("Browser backup"), createdAt: 1, reason: "open" },
	]);
	const result = await storageService.loadProjectOrBackup({ id });
	expect(result?.project.version).toBe(31);
	expect(result?.fromBackup).toBe(1);
	expect(result?.project.scenes[0].tracks.main.elements[0]).toMatchObject({ masks: [{ type: "freeform" }] });
	expect(put).toHaveBeenCalledTimes(1);
});

test("a newer disk timeline is restored without replacing a present imported media row", async () => {
	installStorage();
	local = project(1, "Earlier");
	dbMedia.set("clip-media", asset("clip-media", "Collected copy"));
	copy = diskCopy(project(2, "Disk edit", "clip-media"), [{ ...asset("clip-media", "Old link"), inPlace: true, source: { path: "/tmp/a.mov", size: 26, lastModified: 1 } }]);
	const result = await storageService.loadProjectOrBackup({ id });
	expect(result?.project.metadata.name).toBe("Disk edit");
	expect(result?.fromBackup).toBe(copy.savedAt);
	expect(local?.metadata.name).toBe("Disk edit");
	expect(dbMedia.get("clip-media")?.name).toBe("Collected copy");
	expect(dbMedia.get("clip-media")?.source).toBeUndefined();
});

test("a newer edit restores missing referenced media, but does not re-add unused media", async () => {
	installStorage();
	local = project(1, "Earlier");
	copy = diskCopy(project(2, "Disk edit", "used"), [asset("used", "Used"), asset("unused", "Removed from Media")]);
	expect((await storageService.loadProjectOrBackup({ id }))?.project.metadata.name).toBe("Disk edit");
	expect([...dbMedia.keys()]).toEqual(["used"]);
});

test("an older mirror with later disk write time cannot replace IndexedDB", async () => {
	const { put, mediaAdapter } = installStorage();
	local = project(3, "Newer edit");
	copy = diskCopy(project(2, "Old mirrored document"));
	expect((await storageService.loadProjectOrBackup({ id }))?.project.metadata.name).toBe("Newer edit");
	expect(put).not.toHaveBeenCalled();
	expect(mediaAdapter.list).not.toHaveBeenCalled();
});

test("a stalled disk GET is aborted and still opens the valid local project", async () => {
	const { put } = installStorage();
	local = project(2, "Local edit");
	const stop = new AbortController();
	const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(stop.signal);
	globalThis.fetch = ((_arg: RequestInfo | URL, init?: RequestInit) => new Promise((_, reject) => {
		expect(init?.method ?? "GET").toBe("GET");
		expect(init?.signal).toBe(stop.signal);
		init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
		queueMicrotask(() => stop.abort());
	})) as typeof fetch;
	const result = await storageService.loadProjectOrBackup({ id });
	expect(timeout).toHaveBeenCalledWith(2_500);
	expect(result?.project.metadata.name).toBe("Local edit");
	expect(result?.fromBackup).toBeUndefined();
	expect(put).not.toHaveBeenCalled();
});

test.each(["older", "equal", "unavailable"] as const)("a later IndexedDB edit while the %s mirror GET waits is the cut that opens", async (mirror) => {
	const { put } = installStorage();
	local = project(2, "Initially read", "old-media");
	const earlier = local;
	copy = mirror === "unavailable" ? null : diskCopy(project(mirror === "older" ? 1 : 2, "Mirror", "old-media"));
	globalThis.fetch = Object.assign(async () => {
		local = project(3, "Newer committed edit", "new-media");
		return Response.json(copy);
	}, { preconnect: originalFetch.preconnect });
	const opened = await storageService.loadProjectOrBackup({ id });
	expect(opened?.project.metadata.name).toBe("Newer committed edit");
	expect(opened?.project.scenes[0].tracks.main.elements[0]).toMatchObject({ mediaId: "new-media" });
	expect(local).not.toBe(earlier);
	expect(put).not.toHaveBeenCalled();
	expect(opened?.fromBackup).toBeUndefined();
});

test("a project deleted while awaiting its mirror must not reopen the deleted document", async () => {
	const { put } = installStorage();
	local = project(2, "Deleted project", "old-media");
	copy = diskCopy(local);
	let deleted = false;
	spyOn(tombstones, "loadDeletionTombstones").mockImplementation(async () => deleted
		? new Map([[id, { id, deletedAt: 3, generation: 1, mirrorRemoved: false }]])
		: new Map());
	globalThis.fetch = Object.assign(async () => {
		deleted = true;
		local = null;
		return Response.json(copy);
	}, { preconnect: originalFetch.preconnect });
	expect(await storageService.loadProjectOrBackup({ id })).toBeNull();
	expect(put).not.toHaveBeenCalled();
	expect(local).toBeNull();
});

test("an unreadable current row after the mirror wait is not safe to reopen from the initial snapshot", async () => {
	const { get, put } = installStorage();
	local = project(2, "Earlier", "old-media");
	copy = diskCopy(project(1, "Older mirror"));
	let returnedMirror = false;
	get.mockImplementation(async () => {
		if (returnedMirror) throw new Error("current browser row unavailable");
		return local;
	});
	globalThis.fetch = Object.assign(async () => {
		returnedMirror = true;
		return Response.json(copy);
	}, { preconnect: originalFetch.preconnect });
	await expect(storageService.loadProjectOrBackup({ id })).rejects.toThrow("current browser row unavailable");
	expect(put).not.toHaveBeenCalled();
});

test("an IndexedDB save during reconciliation wins within the transaction", async () => {
	installStorage();
	local = project(1, "Earlier");
	copy = diskCopy(project(2, "Disk edit"));
	race = () => { local = project(3, "Concurrent edit"); };
	expect((await storageService.loadProjectOrBackup({ id }))?.project.metadata.name).toBe("Concurrent edit");
	expect(local?.metadata.name).toBe("Concurrent edit");
});

test("a project row damaged during reconciliation still falls back to a whole copy", async () => {
	installStorage();
	local = project(1, "Earlier");
	copy = diskCopy(project(2, "Whole disk copy"));
	race = () => {
		race = undefined;
		local = project(3, "Damaged store");
		Reflect.deleteProperty(local.settings, "canvasSize");
	};
	const result = await storageService.loadProjectOrBackup({ id });
	expect(result?.project.metadata.name).toBe("Whole disk copy");
	expect(result?.fromBackup).toBe(copy.savedAt);
});

test("a disk copy for another valid project cannot populate the requested project", async () => {
	const { put } = installStorage();
	const wrong = project(2, "Wrong project");
	wrong.metadata.id = "wrong";
	copy = diskCopy(wrong);
	expect(await storageService.loadProjectOrBackup({ id })).toBeNull();
	expect(put).not.toHaveBeenCalled();
});

test("a failed media-metadata read never produces a new empty mirror", async () => {
	const { mediaAdapter } = installStorage();
	local = project(3, "Live project");
	mediaAdapter.getAll.mockRejectedValueOnce(new Error("IndexedDB unavailable"));
	await expect(service.diskCopyOf(id)).rejects.toThrow("IndexedDB unavailable");
	expect(await service.diskCopyOf(id)).toMatchObject({ project: { metadata: { name: "Live project" } }, media: [] });
});

test("a newer revision of a matching disk board leaves the newer IndexedDB timeline and board selection intact", () => {
	const browser = project(4, "IndexedDB timeline");
	const server = project(2, "Older disk timeline");
	const board = { id: "shared", name: "Board", nodes: [], edges: [], updatedAt: 1, view: { x: 0, y: 0, zoom: 1 } };
	browser.boards = { v: 1, shown: "shared", list: [board] };
	server.boards = { v: 1, shown: "extra", list: [{ ...board, name: "Newer matching board", updatedAt: 2 }, { ...board, id: "extra", updatedAt: 2 }] };
	expect(reconcileDiskProject(browser, server)).toMatchObject({
		metadata: { name: "IndexedDB timeline" },
		boards: { shown: "shared", list: [{ id: "shared", name: "Newer matching board" }] },
	});
});
