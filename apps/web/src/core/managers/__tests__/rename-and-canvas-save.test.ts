import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import { emptyDoc, makeNode } from "@/nodes/model";
import { useNodesStore } from "@/nodes/store";
import type { TProject } from "@/project/types";
import { projectBackups } from "@/services/storage/recovery";
import { storageService } from "@/services/storage/service";
import type { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import type { SerializedProject } from "@/services/storage/types";
import { buildDefaultScene } from "@/timeline/scenes";
import { mediaTime } from "@/wasm";

const id = "project";
const initialTime = new Date(1_700_000_000_000);

function start() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	Reflect.set(editor.project, "isLoading", false);
	spyOn(projectBackups, "add").mockResolvedValue();
	spyOn(editor.media, "isLoadingMedia").mockReturnValue(false);
	const scene = buildDefaultScene({ name: "Timeline", isMain: true });
	const project: TProject = {
		metadata: { id, name: "Old name", createdAt: initialTime, updatedAt: initialTime, duration: mediaTime({ ticks: 0 }) },
		scenes: [scene],
		currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31,
	};
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: [scene], currentSceneId: scene.id });
	return { editor, project };
}

function gate() {
	let release!: () => void;
	const wait = new Promise<void>((resolve) => { release = resolve; });
	return { wait, release };
}

function docWithNode() {
	const doc = emptyDoc();
	doc.list[0].nodes.push(makeNode("text", { x: 0, y: 0 }, { params: { text: "Synthetic content" } }));
	return doc;
}

afterEach(() => {
	const editor = EditorCore.peekInstance();
	useNodesStore.getState().unload();
	editor?.save.stop();
	mock.restore();
	EditorCore.reset();
});

test("active rename waits for an older direct save and retains newer Canvas and settings", async () => {
	const { editor, project } = start();
	const writes: SerializedProject[] = [];
	const first = gate();
	const commitFirst = gate();
	spyOn(storageService, "saveSerializedProject").mockImplementation(async ({ serialized }) => {
		if (!writes.length) {
			first.release();
			await commitFirst.wait;
		}
		writes.push(serialized);
	});
	const older = editor.project.saveCurrentProject();
	await first.wait;
	const boards = docWithNode();
	editor.project.setActiveProject({ project: { ...project, boards, settings: { ...project.settings, canvasSize: { width: 640, height: 360 } } } });
	const rename = editor.project.renameProject({ id, name: " New name " });
	expect(editor.project.getActive().metadata.name).toBe("New name");
	commitFirst.release();
	await Promise.all([older, rename]);
	expect(writes.map((saved) => saved.metadata.name)).toEqual(["Old name", "New name"]);
	expect(writes[1].boards).toEqual(boards);
	expect(writes[1].settings.canvasSize).toEqual({ width: 640, height: 360 });
	expect(editor.project.getActive().boards).toEqual(boards);
});

test("inactive project rename patches the latest transaction row and preserves edits made before it", async () => {
	const { editor, project } = start();
	const inactive = { ...project, metadata: { ...project.metadata, id: "inactive" } };
	const edited = { ...inactive, boards: docWithNode(), settings: { ...inactive.settings, canvasSize: { width: 640, height: 360 } } };
	const store = storageService as unknown as {
		projectsAdapter: IndexedDBAdapter<SerializedProject>;
		ensureMigrations(): Promise<void>;
	};
	spyOn(store, "ensureMigrations").mockResolvedValue();
	let persisted = storageService.serializeProject({ project: inactive });
	spyOn(store.projectsAdapter, "replaceIf").mockImplementation(async (key, choose) => {
		expect(key).toBe("inactive");
		// The editor's most recent committed data is what the metadata update sees in the transaction.
		persisted = storageService.serializeProject({ project: edited });
		const next = choose(persisted);
		if (next) persisted = next;
		return { value: persisted, replaced: next !== null };
	});
	await editor.project.renameProject({ id: "inactive", name: "New inactive name" });
	expect(persisted.metadata.name).toBe("New inactive name");
	expect(persisted.boards).toEqual(edited.boards);
	expect(persisted.settings).toEqual(edited.settings);
	expect(editor.project.getActive().metadata.name).toBe("Old name");
});

for (const afterLookup of [false, true]) {
	test(`close preserves a pending Canvas-only edit ${afterLookup ? "made during the storage lookup" : "made before closing"}`, async () => {
		const { editor } = start();
		spyOn(storageService, "saveProject").mockResolvedValue();
		const draft = await editor.project.createNewProject({ name: "Untitled", discardBlankOnClose: true });
		const nodes = useNodesStore.getState();
		const release = nodes.setSaver((projectId, boards) => {
			const project = editor.project.getActive();
			if (project.metadata.id !== projectId) return false;
			editor.project.setActiveProject({ project: { ...project, boards } });
			editor.save.markDirty();
			return true;
		});
		try {
			nodes.openFor(draft, undefined);
			const addNode = () => nodes.addNode("text", { x: 0, y: 0 }, { params: { text: "Only on the Canvas" } });
			const lookup = gate();
			const allowLookup = gate();
			spyOn(storageService, "hasStoredMedia").mockImplementation(async () => {
				if (afterLookup) {
					lookup.release();
					await allowLookup.wait;
				}
				return false;
			});
			const remove = spyOn(editor.project, "deleteProjects").mockResolvedValue([draft]);
			const save = spyOn(storageService, "saveSerializedProject").mockResolvedValue();
			let nodeId = afterLookup ? "" : addNode();
			expect(editor.project.getActive().boards).toBeUndefined();
			const closed = editor.project.prepareExit();
			if (afterLookup) {
				await lookup.wait;
				nodeId = addNode();
				allowLookup.release();
			}
			expect(await closed).toBe(true);
			expect(remove).not.toHaveBeenCalled();
			expect(save.mock.calls.at(-1)?.[0].serialized.boards?.list[0].nodes.some((node) => node.id === nodeId)).toBe(true);
		} finally {
			release();
		}
	});
}

test("an untouched new blank draft with one empty Canvas board is still discarded", async () => {
	const { editor } = start();
	spyOn(storageService, "saveProject").mockResolvedValue();
	const draft = await editor.project.createNewProject({ name: "Untitled", discardBlankOnClose: true });
	const project = editor.project.getActive();
	editor.project.setActiveProject({ project: { ...project, boards: emptyDoc() } });
	spyOn(storageService, "hasStoredMedia").mockResolvedValue(false);
	const remove = spyOn(editor.project, "deleteProjects").mockResolvedValue([draft]);
	expect(await editor.project.discardIfEmpty()).toBe(true);
	expect(remove).toHaveBeenCalledWith({ ids: [draft] });
});

test("close never discards a previously saved empty-looking project or an intentional project", async () => {
	const { editor, project } = start();
	editor.project.setActiveProject({ project: { ...project, boards: emptyDoc() } });
	const lookup = spyOn(storageService, "hasStoredMedia").mockResolvedValue(false);
	const remove = spyOn(editor.project, "deleteProjects").mockResolvedValue([]);
	expect(await editor.project.discardIfEmpty()).toBe(false);
	spyOn(storageService, "saveProject").mockResolvedValue();
	await editor.project.createNewProject({ name: "Named project" });
	expect(await editor.project.discardIfEmpty()).toBe(false);
	expect(lookup).not.toHaveBeenCalled();
	expect(remove).not.toHaveBeenCalled();
});

test("a draft with saved Canvas work survives close after its active board becomes empty", async () => {
	const { editor } = start();
	spyOn(storageService, "saveProject").mockResolvedValue();
	spyOn(storageService, "saveSerializedProject").mockResolvedValue();
	await editor.project.createNewProject({ name: "Untitled", discardBlankOnClose: true });
	const draft = editor.project.getActive();
	editor.project.setActiveProject({ project: { ...draft, boards: docWithNode() } });
	await editor.project.saveCurrentProject();
	editor.project.setActiveProject({ project: { ...editor.project.getActive(), boards: emptyDoc() } });
	const remove = spyOn(editor.project, "deleteProjects").mockResolvedValue([]);
	expect(await editor.project.discardIfEmpty()).toBe(false);
	expect(remove).not.toHaveBeenCalled();
});

test("Home repair keeps an empty-looking project with Canvas work in its backup", async () => {
	const { editor, project } = start();
	const empty = { ...project, metadata: { ...project.metadata, id: "closed" }, boards: emptyDoc() };
	Reflect.set(editor.project, "savedProjects", [empty.metadata]);
	spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([]);
	const stale = spyOn(storageService, "loadProject").mockResolvedValue({ project: empty });
	spyOn(storageService, "loadProjectOrBackup").mockResolvedValue({ project: { ...empty, boards: docWithNode() }, fromBackup: initialTime.getTime() + 1000 });
	const remove = spyOn(editor.project, "deleteProjects").mockResolvedValue(["closed"]);
	const before = Object.getOwnPropertyDescriptor(globalThis, "window");
	try {
		if (typeof window === "undefined") Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
		await editor.project.repairThumbnails();
		expect(stale).not.toHaveBeenCalled();
		expect(remove).not.toHaveBeenCalled();
	} finally {
		if (before) Object.defineProperty(globalThis, "window", before);
		else Reflect.deleteProperty(globalThis, "window");
	}
});

test("closed-card repair skips a newer project row; a current repair only updates its card image", async () => {
	const { project } = start();
	const newer = { ...project, metadata: { ...project.metadata, updatedAt: new Date(initialTime.getTime() + 1000) }, boards: docWithNode() };
	let persisted = storageService.serializeProject({ project: newer });
	const store = storageService as unknown as {
		projectsAdapter: IndexedDBAdapter<SerializedProject>;
		ensureMigrations(): Promise<void>;
		copyToDisk(id: string): void;
	};
	spyOn(store, "ensureMigrations").mockResolvedValue();
	const mirror = spyOn(store, "copyToDisk").mockImplementation(() => {});
	spyOn(store.projectsAdapter, "replaceIf").mockImplementation(async (_key, choose) => {
		const next = choose(persisted);
		if (next) persisted = next;
		return { value: persisted, replaced: next !== null };
	});
	const thumbnail = "data:image/png;base64,newpicture";
	const thumbnailAt = new Date(initialTime.getTime() + 2000);
	expect(await storageService.repairProjectThumbnail({ id, thumbnail, thumbnailAt, basedOn: project.metadata })).toBe(false);
	expect(persisted.metadata.thumbnail).toBeUndefined();
	expect(await storageService.repairProjectThumbnail({ id, thumbnail, thumbnailAt, basedOn: newer.metadata })).toBe(true);
	expect(persisted.boards).toEqual(newer.boards);
	expect(persisted.metadata.updatedAt).toBe(newer.metadata.updatedAt.toISOString());
	expect(persisted.metadata.thumbnailAt).toBe(thumbnailAt.toISOString());
	expect(persisted.metadata.thumbnail).toBe(thumbnail);
	expect(await storageService.repairProjectThumbnail({ id, thumbnail: "old-card", thumbnailAt, basedOn: newer.metadata })).toBe(false);
	expect(persisted.metadata.thumbnail).toBe(thumbnail);
	expect(mirror).not.toHaveBeenCalled();
});

test("Projects page repair calls metadata-only storage instead of resaving a closed project", async () => {
	const { editor, project } = start();
	const closed = { ...project, metadata: { ...project.metadata, id: "closed" }, boards: docWithNode() };
	Reflect.set(editor.project, "savedProjects", [closed.metadata]);
	spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([{ id: "photo", type: "image", name: "Card", file: new File(["image"], "card.png"), thumbnailUrl: "data:image/png;base64,picture" }]);
	spyOn(storageService, "loadProject").mockResolvedValue({ project: closed });
	const patch = spyOn(storageService, "repairProjectThumbnail").mockResolvedValue(true);
	const fullSave = spyOn(storageService, "saveProject").mockResolvedValue();
	const before = Object.getOwnPropertyDescriptor(globalThis, "window");
	try {
		if (typeof window === "undefined") Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
		await editor.project.repairThumbnails();
		expect(patch).toHaveBeenCalledWith(expect.objectContaining({ id: "closed", basedOn: closed.metadata, thumbnail: "data:image/png;base64,picture" }));
		expect(fullSave).not.toHaveBeenCalled();
	} finally {
		if (before) Object.defineProperty(globalThis, "window", before);
		else Reflect.deleteProperty(globalThis, "window");
	}
});
