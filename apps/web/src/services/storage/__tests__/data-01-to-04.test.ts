import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import {
	clearRecoveryJournalAsync,
	getRecoveryJournalState,
	projectBackups,
	readRecoveryJournalAnywhere,
	recoverySnapshotTime,
	utf8ByteLength,
	writeRecoveryJournal,
	writeRecoveryJournalWithReceipt,
	type ProjectBackup,
	type RecoveryJournalEntry,
} from "../recovery";
import {
	configureDiskCopyTimeouts,
	copyToDiskSoon,
	flushPendingDiskCopy,
	getDiskCopyHealth,
	listDiskCopies,
	removeDiskCopy,
	type ProjectDiskCopy,
} from "../disk-copies";
import * as projectFiles from "../server/project-files";
import { storageService } from "../service";
import { resetTombstoneMemoryForTests } from "../tombstones";
import type { SerializedProject } from "../types";
import { readJournal, writeJournal } from "@/studio/server/journal";

function makeSerialized(id: string, name: string, updatedAtIso: string): SerializedProject {
	return {
		metadata: {
			id,
			name,
			duration: 0,
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: updatedAtIso,
		},
		scenes: [
			{
				id: `scene-${id}`,
				name: "Main scene",
				isMain: true,
				tracks: {
					main: { id: `main-${id}`, name: "Main", type: "video", isMain: true, elements: [] },
					overlay: [],
					audio: [],
				},
				bookmarks: [],
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: updatedAtIso,
			},
		],
		currentSceneId: `scene-${id}`,
		settings: {
			fps: { numerator: 25, denominator: 1 },
			canvasSize: { width: 1920, height: 1080 },
			canvasSizeMode: "preset",
			lastCustomCanvasSize: null,
			originalCanvasSize: null,
			background: { type: "color", color: "#000000" },
		},
		version: 31,
		timelineModel: 1,
	} as unknown as SerializedProject;
}

describe("DATA-01: confirm recovery journal before promising survival", () => {
	const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const originalFetch = globalThis.fetch;
	let tempDir: string;
	let prevDataDir: string | undefined;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-data01-"));
		prevDataDir = process.env.STUDIO_DATA_DIR;
		process.env.STUDIO_DATA_DIR = tempDir;
		Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
		else Reflect.deleteProperty(globalThis, "localStorage");
		if (prevDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
		else process.env.STUDIO_DATA_DIR = prevDataDir;
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	test("throwing localStorage + HTTP 503 or rejected fetch never promises survival", async () => {
		const projectId = `data01-fail-${crypto.randomUUID()}`;
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: () => null,
				setItem: () => {
					throw new Error("localStorage blocked");
				},
				removeItem: () => {},
			},
		});
		globalThis.fetch = (async () => new Response("unavailable", { status: 503 })) as unknown as typeof fetch;

		const rev1 = recoverySnapshotTime();
		expect(
			writeRecoveryJournal({
				serialized: makeSerialized(projectId, "Cut 1", "2026-01-01T00:00:01.000Z"),
				reason: "save-failed",
				savedAt: rev1,
			}),
		).toBe(false);

		const receipt503 = writeRecoveryJournalWithReceipt({
			serialized: makeSerialized(projectId, "Cut 2", "2026-01-01T00:00:02.000Z"),
			reason: "save-failed",
			savedAt: recoverySnapshotTime(),
		});
		expect(receipt503.localSaved).toBe(false);
		expect(receipt503.mirrorQueued).toBe(true);
		const res503 = await receipt503.mirrorConfirmed;
		expect(res503.ok).toBe(false);
		expect(res503.status).toBe(503);
		expect(getRecoveryJournalState(projectId).acknowledgedMirrorAt).toBe(0);

		globalThis.fetch = (async () => {
			throw new Error("network down");
		}) as unknown as typeof fetch;
		const receiptErr = writeRecoveryJournalWithReceipt({
			serialized: makeSerialized(projectId, "Cut 3", "2026-01-01T00:00:03.000Z"),
			reason: "save-failed",
			savedAt: recoverySnapshotTime(),
		});
		expect(receiptErr.localSaved).toBe(false);
		expect((await receiptErr.mirrorConfirmed).ok).toBe(false);
		expect(getRecoveryJournalState(projectId).acknowledgedMirrorAt).toBe(0);
	});

	test("delayed ack for revision 7 cannot clear warning for revision 8; confirmed rev 8 survives restart", async () => {
		const projectId = `data01-rev-${crypto.randomUUID()}`;
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: () => null,
				setItem: () => {
					throw new Error("localStorage blocked");
				},
				removeItem: () => {},
			},
		});

		const rev7Deferred = Promise.withResolvers<Response>();
		let postCount = 0;
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			if (init?.method === "POST") {
				postCount++;
				const body = String(init.body);
				if (postCount === 1) {
					return rev7Deferred.promise.then((r) => {
						if (r.ok) writeJournal(projectId, body);
						return r;
					});
				}
				writeJournal(projectId, body);
				return Response.json({ ok: true });
			}
			const raw = readJournal(projectId);
			return raw ? new Response(raw, { status: 200 }) : new Response("", { status: 404 });
		}) as typeof fetch;

		const rev7 = recoverySnapshotTime();
		const rev8 = recoverySnapshotTime();
		const receipt7 = writeRecoveryJournalWithReceipt({
			serialized: makeSerialized(projectId, "Rev 7", "2026-01-01T00:00:07.000Z"),
			reason: "save-failed",
			savedAt: rev7,
		});
		const receipt8 = writeRecoveryJournalWithReceipt({
			serialized: makeSerialized(projectId, "Rev 8 — финал 🎬", "2026-01-01T00:00:08.000Z"),
			reason: "save-failed",
			savedAt: rev8,
		});

		const res8 = await receipt8.mirrorConfirmed;
		expect(res8.ok).toBe(true);
		expect(res8.stale).toBeUndefined();

		// Now resolve delayed rev 7: it is stale relative to rev 8 and server keeps rev 8!
		rev7Deferred.resolve(Response.json({ ok: true }));
		const res7 = await receipt7.mirrorConfirmed;
		expect(res7.stale).toBe(true);
		expect(getRecoveryJournalState(projectId).acknowledgedMirrorAt).toBe(rev8);

		// Simulate restart and read back from server
		const recovered = await readRecoveryJournalAnywhere({ projectId });
		expect(recovered?.savedAt).toBe(rev8);
		expect(recovered?.project.metadata.name).toBe("Rev 8 — финал 🎬");
	});

	test("keepalive limit is computed in UTF-8 bytes for multibyte project names", async () => {
		const projectId = `data01-utf8-${crypto.randomUUID()}`;
		const observedKeepalive: boolean[] = [];
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			observedKeepalive.push(Boolean(init?.keepalive));
			return Response.json({ ok: true });
		}) as typeof fetch;

		// 25,000 Cyrillic chars = 25,000 UTF-16 code units (< 60,000), but 50,000+ UTF-8 bytes;
		// 35,000 Cyrillic chars = 35,000 UTF-16 code units (< 60,000), but 70,000 UTF-8 bytes (> 60,000)!
		const multibyteName = "Привет".repeat(6000); // 36,000 code units, 72,000 UTF-8 bytes
		const serialized = makeSerialized(projectId, multibyteName, "2026-01-01T00:00:09.000Z");
		const entryRaw = JSON.stringify({ projectId, savedAt: 1, reason: "save-failed", project: serialized });
		expect(entryRaw.length).toBeLessThan(60_000);
		expect(utf8ByteLength(entryRaw)).toBeGreaterThan(60_000);

		const receipt = writeRecoveryJournalWithReceipt({
			serialized,
			reason: "save-failed",
			savedAt: recoverySnapshotTime(),
		});
		expect(receipt.keepalive).toBe(false);
		expect(observedKeepalive).toEqual([false]);
		await receipt.mirrorConfirmed;
	});
});

describe("DATA-02: require verified before-restore checkpoint and prevent concurrent overwrites", () => {
	const store = new Map<string, SerializedProject>();
	const backups = new Map<string, ProjectBackup[]>();
	let toastErrorSpy: ReturnType<typeof spyOn>;
	let toastWarnSpy: ReturnType<typeof spyOn>;
	let toastSuccessSpy: ReturnType<typeof spyOn>;
	let readStoredSpy: ReturnType<typeof spyOn>;
	let replaceIfSpy: ReturnType<typeof spyOn>;
	let saveSerializedSpy: ReturnType<typeof spyOn>;
	let loadAllMetaSpy: ReturnType<typeof spyOn>;
	let restoreLostSpy: ReturnType<typeof spyOn>;
	let backupListSpy: ReturnType<typeof spyOn>;
	let backupAddSpy: ReturnType<typeof spyOn>;

	let failNextBeforeRestore = false;
	let onBeforeRestoreWrite: (() => void) | null = null;

	beforeEach(() => {
		store.clear();
		backups.clear();
		failNextBeforeRestore = false;
		onBeforeRestoreWrite = null;

		toastErrorSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		toastWarnSpy = spyOn(toast, "warning").mockImplementation(() => "" as never);
		toastSuccessSpy = spyOn(toast, "success").mockImplementation(() => "" as never);

		readStoredSpy = spyOn(storageService, "readStoredProject").mockImplementation(async ({ id }) => {
			return store.get(id) ?? null;
		});
		replaceIfSpy = spyOn(storageService, "replaceProjectIf").mockImplementation(
			async ({ id, expectedUpdatedAt, serialized }) => {
				const current = store.get(id);
				if (!current) return { replaced: false, conflict: false, missing: true };
				if (current.metadata.updatedAt !== expectedUpdatedAt) {
					return { replaced: false, conflict: true, missing: false };
				}
				store.set(id, serialized);
				return { replaced: true, conflict: false, missing: false };
			},
		);
		saveSerializedSpy = spyOn(storageService, "saveSerializedProject").mockImplementation(
			async ({ serialized }) => {
				store.set(serialized.metadata.id, serialized);
			},
		);
		loadAllMetaSpy = spyOn(storageService, "loadAllProjectsMetadata").mockResolvedValue([]);
		restoreLostSpy = spyOn(storageService, "restoreLostProjects").mockResolvedValue([]);

		let backupSeq = 1000;
		backupListSpy = spyOn(projectBackups, "list").mockImplementation(async ({ projectId }) => {
			return [...(backups.get(projectId) ?? [])].sort((a, b) => b.createdAt - a.createdAt);
		});
		backupAddSpy = spyOn(projectBackups, "add").mockImplementation(async ({ serialized, reason }) => {
			if (reason === "before-restore") {
				onBeforeRestoreWrite?.();
				if (failNextBeforeRestore) {
					failNextBeforeRestore = false;
					throw new Error("Injected checkpoint failure");
				}
			}
			const list = backups.get(serialized.metadata.id) ?? [];
			list.push({
				projectId: serialized.metadata.id,
				createdAt: ++backupSeq,
				reason,
				project: serialized,
			});
			backups.set(serialized.metadata.id, list);
		});
	});

	afterEach(() => {
		toastErrorSpy.mockRestore();
		toastWarnSpy.mockRestore();
		toastSuccessSpy.mockRestore();
		readStoredSpy.mockRestore();
		replaceIfSpy.mockRestore();
		saveSerializedSpy.mockRestore();
		loadAllMetaSpy.mockRestore();
		restoreLostSpy.mockRestore();
		backupListSpy.mockRestore();
		backupAddSpy.mockRestore();
		EditorCore.getInstance().project.closeProject();
	});

	test("restoreVersion fails closed on checkpoint rejection, failed current read, and concurrent edit", async () => {
		const editor = EditorCore.getInstance();
		const id = `data02-ver-${crypto.randomUUID()}`;
		const cutA = makeSerialized(id, "Cut A", "2026-01-01T00:00:10.000Z");
		const cutB = makeSerialized(id, "Cut B", "2026-01-01T00:00:05.000Z");
		store.set(id, cutA);
		backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: cutB }]);

		// 1. Reject before-restore backup -> cut A remains intact
		failNextBeforeRestore = true;
		expect(await editor.project.restoreVersion({ id, createdAt: 500 })).toBe(false);
		expect(store.get(id)?.metadata.name).toBe("Cut A");

		// 2. Reject current-record read -> fails closed, cut A remains intact
		readStoredSpy.mockRejectedValueOnce(new Error("IDB read error"));
		expect(await editor.project.restoreVersion({ id, createdAt: 500 })).toBe(false);
		expect(store.get(id)?.metadata.name).toBe("Cut A");

		// 3. Competing edit lands during checkpoint -> conflict, competing edit is NOT overwritten
		const cutC = makeSerialized(id, "Cut C (concurrent)", "2026-01-01T00:00:15.000Z");
		onBeforeRestoreWrite = () => {
			store.set(id, cutC);
		};
		expect(await editor.project.restoreVersion({ id, createdAt: 500 })).toBe(false);
		expect(store.get(id)?.metadata.name).toBe("Cut C (concurrent)");
		onBeforeRestoreWrite = null;

		// 4. Clean restore succeeds and produces a retrievable pre-restore backup matching Cut C
		backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: cutB }]);
		expect(await editor.project.restoreVersion({ id, createdAt: 500 })).toBe(true);
		expect(store.get(id)?.metadata.name).toBe("Cut B");
		const preRestore = (backups.get(id) ?? []).filter((b) => b.reason === "before-restore");
		expect(preRestore).toHaveLength(1);
		expect(preRestore[0].project.metadata.name).toBe("Cut C (concurrent)");
	});

	test("applyRecovery preserves Cut A, undo stack, and recovery candidate on checkpoint failure or conflict", async () => {
		const editor = EditorCore.getInstance();
		const id = `data02-rec-${crypto.randomUUID()}`;
		const cutA = makeSerialized(id, "Cut A", "2026-01-01T00:00:10.000Z");
		const journalB = makeSerialized(id, "Journal B", "2026-01-01T00:00:20.000Z");
		store.set(id, cutA);

		const activeA = storageService.deserializeProject({ serializedProject: cutA });
		editor.project.setActiveProject({ project: activeA });
		editor.scenes.initializeScenes({ scenes: activeA.scenes, currentSceneId: activeA.currentSceneId });
		editor.command.push({ command: { execute: () => undefined, undo: () => {}, redo: () => {} } as never });
		const entry: RecoveryJournalEntry = { projectId: id, savedAt: Date.now() + 1000, reason: "unload", project: journalB };
		(editor.project as unknown as { recoveryEntry: RecoveryJournalEntry | null }).recoveryEntry = entry;

		// 1. Checkpoint failure leaves A, undo depth (1), and recovery candidate intact
		failNextBeforeRestore = true;
		expect(await editor.project.applyRecovery()).toBe(false);
		expect(editor.project.getActive().metadata.name).toBe("Cut A");
		expect(editor.command.depth()).toBe(1);
		expect(editor.project.getRecoveryCandidate()?.projectId).toBe(id);

		// 2. Concurrent edit during checkpoint leaves A, undo stack, and recovery candidate intact
		onBeforeRestoreWrite = () => {
			editor.command.push({ command: { execute: () => undefined, undo: () => {}, redo: () => {} } as never });
		};
		expect(await editor.project.applyRecovery()).toBe(false);
		expect(editor.project.getActive().metadata.name).toBe("Cut A");
		expect(editor.command.depth()).toBe(2);
		expect(editor.project.getRecoveryCandidate()?.projectId).toBe(id);
		onBeforeRestoreWrite = null;

		// 3. Successful restore switches to Journal B, clears recovery candidate, and keeps pre-restore Cut A
		backups.set(id, []);
		expect(await editor.project.applyRecovery()).toBe(true);
		expect(editor.project.getActive().metadata.name).toBe("Journal B");
		expect(editor.project.getRecoveryCandidate()).toBeNull();
		const preRestore = (backups.get(id) ?? []).filter((b) => b.reason === "before-restore");
		expect(preRestore).toHaveLength(1);
		expect(preRestore[0].project.metadata.name).toBe("Cut A");
	});
	test.each(["version", "journal"] as const)("successful active %s restore releases previous selection and captured same-ID body menu", async (kind) => {
		const { installOpenCutWasm } = await import("@/commands/__tests__/wasm-setup");
		await installOpenCutWasm();
		const { buildTextElement } = await import("@/timeline/element-utils");
		const { mediaTimeFromSeconds } = await import("@/wasm");
		const { captureClipMenuTarget, isClipMenuTargetCurrent, selectMenuClip } = await import("@/extend/clip-menu-target");
		const { deleteLiveSelection } = await import("@/actions/delete-selection");
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const id = "restore-selection-"+crypto.randomUUID();
		const ref = { trackId: "stable-text-row", elementId: "stable-text-clip" };
		const snapshot = (name: string, modified: string, text: string) => {
			const project = storageService.deserializeProject({ serializedProject: makeSerialized(id, name, modified) });
			const scene = project.scenes[0];
			const built = buildTextElement({ raw: { name: text, duration: mediaTimeFromSeconds({ seconds: 2 }) }, startTime: mediaTimeFromSeconds({ seconds: 0 }) });
			if (built.type !== "text") throw new Error("Expected synthetic text clip");
			const element = { ...built, id: ref.elementId };
			scene.tracks = { ...scene.tracks, overlay: [{ id: ref.trackId, name: "Text", type: "text", hidden: false, elements: [element] }] };
			return storageService.serializeProject({ project });
		};
		const active = snapshot("Live cut", "2026-01-01T00:00:10.000Z", "Live selection");
		const restored = snapshot("Restored cut", "2026-01-01T00:00:05.000Z", "Restored text");
		store.set(id, active);
		const original = storageService.deserializeProject({ serializedProject: active });
		editor.project.setActiveProject({ project: original });
		editor.scenes.initializeScenes({ scenes: original.scenes, currentSceneId: original.currentSceneId });
		editor.selection.setSelectedElements({ elements: [ref] });
		const captured = captureClipMenuTarget(editor, ref, .5)!;
		expect(captured).toBeTruthy();
		if (kind === "version") {
			backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: restored }]);
			expect(await editor.project.restoreVersion({ id, createdAt: 500 })).toBe(true);
		} else {
			const entry: RecoveryJournalEntry = { projectId: id, savedAt: Date.now() + 1000, reason: "unload", project: restored };
			(editor.project as unknown as { recoveryEntry: RecoveryJournalEntry | null }).recoveryEntry = entry;
			expect(await editor.project.applyRecovery()).toBe(true);
		}
		const before = editor.scenes.getActiveScene().tracks;
		expect(editor.project.getActive().metadata.name).toBe("Restored cut");
		expect(before.overlay[0].elements[0].name).toBe("Restored text");
		expect(editor.command.depth()).toBe(0);
		// Generic Delete must not silently operate on the selection from the replaced edit.
		deleteLiveSelection({ editor });
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.command.depth()).toBe(0);
		expect(editor.selection.getActiveSelectionKind()).toBeNull();
		// An old context-menu click must not re-select and delete the restored same-ID clip.
		if (selectMenuClip(editor, captured)) deleteLiveSelection({ editor });
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.command.depth()).toBe(0);
		expect(isClipMenuTargetCurrent(editor, captured)).toBe(false);
		// A new explicit menu is legitimate and one Undo restores its exact result.
		const fresh = captureClipMenuTarget(editor, ref, .5)!;
		expect(selectMenuClip(editor, fresh)).toBe(true);
		expect(deleteLiveSelection({ editor })).toBe(1);
		expect(editor.command.depth()).toBe(1);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	});

});

describe("DATA-03: permanently deleted projects never return after restart", () => {
	const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const originalFetch = globalThis.fetch;
	let tempDir: string;
	let prevDataDir: string | undefined;
	const localStore = new Map<string, string>();

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-data03-"));
		prevDataDir = process.env.STUDIO_DATA_DIR;
		process.env.STUDIO_DATA_DIR = tempDir;
		localStore.clear();
		resetTombstoneMemoryForTests();
		Object.defineProperty(globalThis, "window", { configurable: true, value: { studioApp: {} } });
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: (k: string) => localStore.get(k) ?? null,
				setItem: (k: string, v: string) => localStore.set(k, v),
				removeItem: (k: string) => localStore.delete(k),
			},
		});
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		resetTombstoneMemoryForTests();
		if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
		else Reflect.deleteProperty(globalThis, "localStorage");
		if (prevDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
		else process.env.STUDIO_DATA_DIR = prevDataDir;
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	test("deleted project stays deleted across two cold restarts even when mirror DELETE returns 500, while another lost project still restores", async () => {
		const deletedId = `deleted-${crypto.randomUUID()}`;
		const survivorId = `survivor-${crypto.randomUUID()}`;
		const deletedSnap = makeSerialized(deletedId, "Should Stay Gone", "2026-01-01T00:00:10.000Z");
		const survivorSnap = makeSerialized(survivorId, "Should Restore", "2026-01-01T00:00:11.000Z");

		// Seed disk mirrors for both projects
		projectFiles.writeProjectFile(deletedId, JSON.stringify({ v: 1, savedAt: 10, generation: 1, project: deletedSnap, media: [] }));
		projectFiles.writeProjectFile(survivorId, JSON.stringify({ v: 1, savedAt: 11, generation: 1, project: survivorSnap, media: [] }));

		// Simulate IndexedDB store
		const idbProjects = new Map<string, SerializedProject>([[deletedId, deletedSnap]]);
		const projectsAdapter = (storageService as unknown as {
			projectsAdapter: {
				list: () => Promise<string[]>;
				remove: (id: string) => Promise<void>;
				replaceIf: (id: string, fn: (cur: SerializedProject | null) => SerializedProject | null) => Promise<{ value: SerializedProject | null; replaced: boolean }>;
			};
		}).projectsAdapter;
		const listSpy = spyOn(projectsAdapter, "list").mockImplementation(async () => [...idbProjects.keys()]);
		const removeSpy = spyOn(projectsAdapter, "remove").mockImplementation(async (id) => {
			idbProjects.delete(id);
		});
		const replaceSpy = spyOn(projectsAdapter, "replaceIf").mockImplementation(async (id, fn) => {
			const cur = idbProjects.get(id) ?? null;
			const next = fn(cur);
			if (next !== null) {
				idbProjects.set(id, next);
				return { value: next, replaced: true };
			}
			return { value: cur, replaced: false };
		});
		const backupRemoveSpy = spyOn(projectBackups, "removeAll").mockResolvedValue();

		let failDelete = true;
		let deleteAttempts = 0;
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(String(input), "http://127.0.0.1");
			if (url.pathname.startsWith("/api/studio/journal/")) {
				return Response.json({ ok: true });
			}
			if (url.pathname === "/api/project-files") {
				return Response.json(projectFiles.listProjectFiles());
			}
			const match = /^\/api\/project-files\/([^/]+)$/.exec(url.pathname);
			if (match) {
				const id = decodeURIComponent(match[1]);
				if (init?.method === "DELETE") {
					deleteAttempts++;
					if (failDelete) return Response.json({ error: "disk busy" }, { status: 500 });
					projectFiles.removeProjectFile(id);
					return Response.json({ ok: true });
				}
				if (init?.method === "POST") {
					projectFiles.writeProjectFile(id, String(init.body));
					return Response.json({ ok: true });
				}
				return new Response(projectFiles.readProjectFile(id) ?? "null");
			}
			return new Response(null, { status: 404 });
		}) as typeof fetch;

		try {
			// Permanently delete while mirror DELETE returns 500
			const result = await storageService.deleteProjectWithResult({ id: deletedId });
			expect(result.mirrorRemoved).toBe(false);
			expect(idbProjects.has(deletedId)).toBe(false);

			// Cold launch #1: reset in-memory state (simulating renderer restart); server DELETE still fails
			resetTombstoneMemoryForTests();
			const restored1 = await storageService.restoreLostProjects();
			expect(restored1).toEqual(["Should Restore"]);
			expect(idbProjects.has(deletedId)).toBe(false);
			expect(idbProjects.has(survivorId)).toBe(true);

			// Cold launch #2: server DELETE now succeeds -> idempotent retry removes mirror on disk
			failDelete = false;
			resetTombstoneMemoryForTests();
			const restored2 = await storageService.restoreLostProjects();
			expect(restored2).toEqual([]);
			await new Promise((r) => setTimeout(r, 20));
			expect(deleteAttempts).toBeGreaterThanOrEqual(2);
			expect(projectFiles.readProjectFile(deletedId)).toBeNull();

			// Delayed POST from earlier generation cannot resurrect deleted project on server
			projectFiles.writeProjectFile(
				deletedId,
				JSON.stringify({ v: 1, savedAt: 99, generation: 1, project: deletedSnap, media: [] }),
			);
			expect(projectFiles.readProjectFile(deletedId)).toBeNull();
			expect(projectFiles.listProjectFiles().some((p) => p.id === deletedId)).toBe(false);
		} finally {
			listSpy.mockRestore();
			removeSpy.mockRestore();
			replaceSpy.mockRestore();
			backupRemoveSpy.mockRestore();
			await clearRecoveryJournalAsync({ projectId: deletedId, through: Number.MAX_SAFE_INTEGER, force: true });
		}
	});
});

describe("DATA-04: recover disk mirror queue after a stalled write", () => {
	const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalFetch = globalThis.fetch;
	let toastWarnSpy: ReturnType<typeof spyOn>;
	let toastDismissSpy: ReturnType<typeof spyOn>;
	let tempDir: string;
	let prevDataDir: string | undefined;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-data04-"));
		prevDataDir = process.env.STUDIO_DATA_DIR;
		process.env.STUDIO_DATA_DIR = tempDir;
		Object.defineProperty(globalThis, "window", { configurable: true, value: { studioApp: {} } });
		toastWarnSpy = spyOn(toast, "warning").mockImplementation(() => "" as never);
		toastDismissSpy = spyOn(toast, "dismiss").mockImplementation(() => "" as never);
		configureDiskCopyTimeouts({
			snapshotTimeoutMs: 40,
			writeTimeoutMs: 60,
			deleteTimeoutMs: 60,
			retryDelaysMs: [20, 40, 80],
		});
	});

	afterEach(() => {
		configureDiskCopyTimeouts();
		toastWarnSpy.mockRestore();
		toastDismissSpy.mockRestore();
		globalThis.fetch = originalFetch;
		if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
		else process.env.STUDIO_DATA_DIR = prevDataDir;
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	test("stalled rev 1 times out, emits one warning, retries once with rev 3, fences late rev 1, and never blocks project B", async () => {
		const idA = `stall-a-${crypto.randomUUID()}`;
		const idB = `ctrl-b-${crypto.randomUUID()}`;
		const writesA: Array<{ savedAt: number; generation?: number }> = [];
		const writesB: number[] = [];
		let stallFirstA = true;
		const rev1Started = Promise.withResolvers<void>();
		const rev1Deferred = Promise.withResolvers<Response>();
		let rev1Body = "";

		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(String(input), "http://127.0.0.1");
			const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
			if (init?.method === "DELETE") return Response.json({ ok: true });
			if (init?.method !== "POST") return Response.json([]);
			const body = String(init.body);
			const copy = JSON.parse(body) as ProjectDiskCopy;
			if (id === idA) {
				writesA.push({ savedAt: copy.savedAt, generation: copy.generation });
				if (stallFirstA) {
					stallFirstA = false;
					rev1Body = body;
					rev1Started.resolve();
					// Deliberately ignore abort signal to verify hard deadline recovery!
					return rev1Deferred.promise;
				}
				const resA = projectFiles.writeProjectFile(idA, body);
				return resA.written
					? Response.json({
							ok: true,
							status: "written",
							generation: resA.generation,
							editedAt: resA.editedAt,
							writeId: resA.writeId,
						})
					: Response.json({ ok: false, ...resA }, { status: resA.status === "deleted" ? 410 : 409 });
			}
			if (id === idB) {
				writesB.push(copy.savedAt);
				const resB = projectFiles.writeProjectFile(idB, body);
				return resB.written
					? Response.json({
							ok: true,
							status: "written",
							generation: resB.generation,
							editedAt: resB.editedAt,
							writeId: resB.writeId,
						})
					: Response.json({ ok: false, ...resB }, { status: resB.status === "deleted" ? 410 : 409 });
			}
			return Response.json({ ok: true });
		}) as typeof fetch;

		const queueCopy = (projectId: string, rev: number) =>
			copyToDiskSoon(projectId, async () => ({
				v: 1,
				savedAt: rev,
				project: makeSerialized(projectId, `Rev ${rev}`, `2026-01-01T00:00:0${rev}.000Z`),
				media: [],
			}));

		// Start rev 1 on A and let it stall
		queueCopy(idA, 1);
		const cp1 = flushPendingDiskCopy(idA, 25);
		await rev1Started.promise;

		// Queue rev 2 and rev 3 while rev 1 is stalled
		queueCopy(idA, 2);
		queueCopy(idA, 3);
		// First checkpoint reports incomplete
		expect(await cp1).toBe(false);

		// Control project B completes independently while A is stalled
		queueCopy(idB, 1);
		expect(await flushPendingDiskCopy(idB, 100)).toBe(true);
		expect(writesB).toEqual([1]);

		// Wait for A's write deadline + single retry carrying rev 3
		await new Promise((r) => setTimeout(r, 150));

		expect(toastWarnSpy).toHaveBeenCalledTimes(1);
		expect(writesA.map((w) => w.savedAt)).toEqual([1, 3]);
		expect(writesA[1].generation).toBeGreaterThan(writesA[0].generation ?? 0);
		expect(getDiskCopyHealth(idA).status).toBe("idle");

		// Even if late rev 1 now arrives at the server, generation fence keeps rev 3!
		projectFiles.writeProjectFile(idA, rev1Body);
		const onDisk = JSON.parse(projectFiles.readProjectFile(idA)!) as ProjectDiskCopy;
		expect(onDisk.savedAt).toBe(3);
		expect(onDisk.project.metadata.name).toBe("Rev 3");

		rev1Deferred.resolve(Response.json({ ok: true }));
		await removeDiskCopy(idA);
		await removeDiskCopy(idB);
	});

	test("deletion during a stalled write cancels retries for that generation", async () => {
		const id = `stall-del-${crypto.randomUUID()}`;
		const posts: number[] = [];
		const started = Promise.withResolvers<void>();

		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			if (init?.method === "DELETE") return Response.json({ ok: true });
			if (init?.method === "POST") {
				const copy = JSON.parse(String(init.body)) as ProjectDiskCopy;
				posts.push(copy.savedAt);
				started.resolve();
				return new Promise<Response>(() => {});
			}
			return Response.json([]);
		}) as typeof fetch;

		copyToDiskSoon(id, async () => ({
			v: 1,
			savedAt: 1,
			project: makeSerialized(id, "Stalled", "2026-01-01T00:00:01.000Z"),
			media: [],
		}));
		void flushPendingDiskCopy(id, 200);
		await started.promise;

		const removed = await removeDiskCopy(id);
		expect(removed).toBe(true);
		expect(await listDiskCopies()).not.toContain(id);

		// Wait past write deadline + retry delay -> zero retries and zero warnings
		await new Promise((r) => setTimeout(r, 140));
		expect(posts).toEqual([1]);
		expect(toastWarnSpy).toHaveBeenCalledTimes(0);
	});
});
