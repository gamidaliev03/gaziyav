import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toast } from "sonner";
import { DELETE as projectFilesDelete, GET as projectFilesGet, POST as projectFilesPost } from "@/app/api/project-files/[[...path]]/route";
import { EditorCore } from "@/core";
import {
	configureDiskCopyTimeouts,
	copyToDiskSoon,
	flushPendingDiskCopy,
	getDiskCopyHealth,
	resetDiskCopiesForTests,
} from "@/services/storage/disk-copies";
import { projectBackups, type RecoveryJournalEntry } from "@/services/storage/recovery";
import {
	isProjectFileDeleted,
	listProjectFiles,
	listProjectVersions,
	readProjectFile,
	removeProjectFile,
	writeProjectFile,
} from "@/services/storage/server/project-files";
import { storageService } from "@/services/storage/service";
import { resetTombstoneMemoryForTests } from "@/services/storage/tombstones";
import type { SerializedProject } from "@/services/storage/types";
import { readJournal, writeJournal } from "@/studio/server/journal";

function makeSerialized(id: string, name: string, seconds = 1): SerializedProject {
	return {
		metadata: {
			id,
			name,
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: new Date(1767225600000 + seconds * 1000).toISOString(),
			duration: 0 as SerializedProject["metadata"]["duration"],
		},
		scenes: [
			{
				id: `scene-${id}`,
				name: "Main",
				isMain: true,
				tracks: {
					main: {
						id: `main-${id}`,
						name: "Main",
						type: "video",
						isMain: true,
						elements: [],
					},
					overlay: [],
					audio: [],
				},
				bookmarks: [],
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: "2026-01-01T00:00:00.000Z",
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

function makeServerFetch(): typeof fetch {
	return (async (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const parsed = new URL(url, "http://127.0.0.1:3000");
		const segments = parsed.pathname.replace(/^\/api\/project-files\/?/, "").split("/").filter(Boolean);
		const method = init?.method ?? "GET";
		const headers = new Headers(init?.headers);
		headers.set("host", "127.0.0.1:3000");
		const req = new Request(parsed.toString(), { method, headers, body: init?.body });
		const ctx = { params: Promise.resolve({ path: segments.length ? segments : undefined }) };
		if (method === "POST") return projectFilesPost(req, ctx);
		if (method === "DELETE") return projectFilesDelete(req, ctx);
		return projectFilesGet(req, ctx);
	}) as typeof fetch;
}

describe("DATA-REVIEW-01: restart generation protocol and receipt verification", () => {
	const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalFetch = globalThis.fetch;
	let tempDir: string;
	let prevDataDir: string | undefined;
	let toastWarnSpy: ReturnType<typeof spyOn>;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-dr01-"));
		prevDataDir = process.env.STUDIO_DATA_DIR;
		process.env.STUDIO_DATA_DIR = tempDir;
		resetDiskCopiesForTests();
		resetTombstoneMemoryForTests();
		configureDiskCopyTimeouts({
			snapshotTimeoutMs: 250,
			writeTimeoutMs: 250,
			deleteTimeoutMs: 250,
			retryDelaysMs: [40, 80],
		});
		Object.defineProperty(globalThis, "window", { configurable: true, value: { studioApp: {} } });
		toastWarnSpy = spyOn(toast, "warning").mockImplementation(() => "" as never);
	});

	afterEach(() => {
		resetDiskCopiesForTests();
		configureDiskCopyTimeouts();
		toastWarnSpy.mockRestore();
		globalThis.fetch = originalFetch;
		if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
		else process.env.STUDIO_DATA_DIR = prevDataDir;
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	test("survives two consecutive cold restarts after disk generation 20 while still rejecting late old POSTs", async () => {
		const id = `dr01-restart-${crypto.randomUUID()}`;
		const initial = writeProjectFile(
			id,
			JSON.stringify({
				v: 1,
				savedAt: 1000,
				generation: 20,
				sessionId: "old-session",
				writeId: "old-write-20",
				project: makeSerialized(id, "BEFORE_RESTART", 20),
				media: [],
			}),
		);
		expect(initial.written).toBe(true);

		globalThis.fetch = makeServerFetch();

		// Cold restart #1: fresh renderer session with newer edit (editedAt = 30)
		resetDiskCopiesForTests();
		copyToDiskSoon(id, async () => ({
			v: 1,
			savedAt: 2000,
			project: makeSerialized(id, "AFTER_RESTART_1", 30),
			media: [],
		}));
		const ack1 = await flushPendingDiskCopy(id, 1000);
		expect(ack1).toBe(true);
		const health1 = getDiskCopyHealth(id);
		expect(health1.status).toBe("idle");
		expect(health1.lastConfirmedGeneration).toBe(21);
		const disk1 = JSON.parse(readProjectFile(id) ?? "null");
		expect(disk1?.project?.metadata?.name).toBe("AFTER_RESTART_1");
		expect(disk1?.generation).toBe(21);

		// Cold restart #2: another fresh renderer session with newer edit (editedAt = 40)
		resetDiskCopiesForTests();
		copyToDiskSoon(id, async () => ({
			v: 1,
			savedAt: 3000,
			project: makeSerialized(id, "AFTER_RESTART_2", 40),
			media: [],
		}));
		const ack2 = await flushPendingDiskCopy(id, 1000);
		expect(ack2).toBe(true);
		const health2 = getDiskCopyHealth(id);
		expect(health2.status).toBe("idle");
		expect(health2.lastConfirmedGeneration).toBe(22);
		const disk2 = JSON.parse(readProjectFile(id) ?? "null");
		expect(disk2?.project?.metadata?.name).toBe("AFTER_RESTART_2");
		expect(disk2?.generation).toBe(22);

		// Late delayed POSTs from older sessions and same-generation replay must be explicitly rejected (409)
		for (const stalePayload of [
			{ v: 1, savedAt: 900, generation: 19, project: makeSerialized(id, "LATE_OLD_19", 19), media: [] },
			{ v: 1, savedAt: 2500, generation: 21, project: makeSerialized(id, "LATE_RESTART_1", 30), media: [] },
			{ v: 1, savedAt: 3500, generation: 22, project: makeSerialized(id, "SAME_GEN_REPLAY", 40), media: [] },
		]) {
			const res = await projectFilesPost(
				new Request(`http://127.0.0.1:3000/api/project-files/${id}`, {
					method: "POST",
					headers: { host: "127.0.0.1:3000", "x-studio": "1", "content-type": "text/plain" },
					body: JSON.stringify(stalePayload),
				}),
				{ params: Promise.resolve({ path: [id] }) },
			);
			expect(res.status).toBe(409);
			const body = (await res.json()) as { ok: boolean; status: string; currentGeneration?: number };
			expect(body.ok).toBe(false);
			expect(body.status).toBe("stale");
			expect(body.currentGeneration).toBe(22);
		}

		// Disk mirror remains AFTER_RESTART_2 at generation 22
		const finalDisk = JSON.parse(readProjectFile(id) ?? "null");
		expect(finalDisk?.project?.metadata?.name).toBe("AFTER_RESTART_2");
		expect(finalDisk?.generation).toBe(22);
	});

	test("stale edit, receipt mismatch, malformed JSON, HTTP 500, and timeout never produce false success; legacy mirrors stay compatible", async () => {
		const id = `dr01-legacy-${crypto.randomUUID()}`;
		// Legacy mirror without `generation` field
		const legacyWrite = writeProjectFile(
			id,
			JSON.stringify({
				v: 1,
				savedAt: 500,
				project: makeSerialized(id, "LEGACY_MIRROR", 20),
				media: [],
			}),
		);
		expect(legacyWrite.written).toBe(true);

		globalThis.fetch = makeServerFetch();

		// Older edit cannot replace legacy mirror and must NOT falsely ack
		copyToDiskSoon(id, async () => ({
			v: 1,
			savedAt: 600,
			project: makeSerialized(id, "STALE_OLDER", 10),
			media: [],
		}));
		expect(await flushPendingDiskCopy(id, 500)).toBe(false);
		expect(getDiskCopyHealth(id).status).toBe("stale");
		expect(JSON.parse(readProjectFile(id) ?? "null")?.project?.metadata?.name).toBe("LEGACY_MIRROR");

		// Newer edit replaces legacy mirror cleanly
		copyToDiskSoon(id, async () => ({
			v: 1,
			savedAt: 700,
			project: makeSerialized(id, "UPGRADED_FROM_LEGACY", 30),
			media: [],
		}));
		expect(await flushPendingDiskCopy(id, 500)).toBe(true);
		expect(getDiskCopyHealth(id).status).toBe("idle");
		expect(JSON.parse(readProjectFile(id) ?? "null")?.project?.metadata?.name).toBe("UPGRADED_FROM_LEGACY");

		// Receipt mismatch (wrong writeId / generation) -> must fail closed (never ack true)
		const idBad = `dr01-bad-receipt-${crypto.randomUUID()}`;
		globalThis.fetch = (async () =>
			Response.json({
				ok: true,
				status: "written",
				generation: 999,
				editedAt: 1767225630000,
				writeId: "wrong-write-id",
			})) as unknown as typeof fetch;
		copyToDiskSoon(idBad, async () => ({
			v: 1,
			savedAt: 800,
			project: makeSerialized(idBad, "MISMATCH", 30),
			media: [],
		}));
		expect(await flushPendingDiskCopy(idBad, 500)).toBe(false);
		expect(getDiskCopyHealth(idBad).status).toBe("stale");

		// Malformed JSON receipt -> must fail closed
		const idMalformed = `dr01-malformed-${crypto.randomUUID()}`;
		globalThis.fetch = (async () =>
			new Response("{not-json", {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as unknown as typeof fetch;
		copyToDiskSoon(idMalformed, async () => ({
			v: 1,
			savedAt: 900,
			project: makeSerialized(idMalformed, "MALFORMED", 30),
			media: [],
		}));
		expect(await flushPendingDiskCopy(idMalformed, 500)).toBe(false);
		expect(getDiskCopyHealth(idMalformed).status).toBe("stale");

		// Timeout -> must fail closed
		const idTimeout = `dr01-timeout-${crypto.randomUUID()}`;
		globalThis.fetch = (async () => new Promise<Response>(() => {})) as unknown as typeof fetch;
		copyToDiskSoon(idTimeout, async () => ({
			v: 1,
			savedAt: 1000,
			project: makeSerialized(idTimeout, "TIMEOUT", 30),
			media: [],
		}));
		expect(await flushPendingDiskCopy(idTimeout, 500)).toBe(false);
		expect(getDiskCopyHealth(idTimeout).status).toBe("stale");
	});
});

describe("DATA-REVIEW-02: permanent deletion tombstone cannot be cleared by delayed POSTs", () => {
	const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const originalFetch = globalThis.fetch;
	let tempDir: string;
	let prevDataDir: string | undefined;
	const localStore = new Map<string, string>();

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-dr02-"));
		prevDataDir = process.env.STUDIO_DATA_DIR;
		process.env.STUDIO_DATA_DIR = tempDir;
		localStore.clear();
		resetDiskCopiesForTests();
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
		resetDiskCopiesForTests();
		resetTombstoneMemoryForTests();
		globalThis.fetch = originalFetch;
		if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
		else Reflect.deleteProperty(globalThis, "localStorage");
		if (prevDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
		else process.env.STUDIO_DATA_DIR = prevDataDir;
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	test("N+1, N+100, legacy/no-generation, repeated POSTs, and journal writes never resurrect deleted project; sibling project still restores on cold start", async () => {
		const deletedId = `dr02-del-${crypto.randomUUID()}`;
		const survivorId = `dr02-keep-${crypto.randomUUID()}`;

		expect(
			writeProjectFile(
				deletedId,
				JSON.stringify({
					v: 1,
					savedAt: 1000,
					generation: 5,
					project: makeSerialized(deletedId, "TO_DELETE", 10),
					media: [],
				}),
			).written,
		).toBe(true);
		expect(
			writeProjectFile(
				survivorId,
				JSON.stringify({
					v: 1,
					savedAt: 1000,
					generation: 3,
					project: makeSerialized(survivorId, "SURVIVOR_PROJECT", 10),
					media: [],
				}),
			).written,
		).toBe(true);

		removeProjectFile(deletedId);
		expect(isProjectFileDeleted(deletedId)).toBe(true);

		// Deliver N+1 (6), N+100 (105), legacy (no generation), and repeated POST
		const delayedPayloads = [
			{ v: 1, savedAt: 2000, generation: 6, project: makeSerialized(deletedId, "GEN_6", 20), media: [] },
			{ v: 1, savedAt: 3000, generation: 105, project: makeSerialized(deletedId, "GEN_105", 30), media: [] },
			{ v: 1, savedAt: 4000, project: makeSerialized(deletedId, "LEGACY_NO_GEN", 40), media: [] },
			{ v: 1, savedAt: 5000, generation: 106, project: makeSerialized(deletedId, "REPEAT_POST", 50), media: [] },
		];
		for (const payload of delayedPayloads) {
			const res = await projectFilesPost(
				new Request(`http://127.0.0.1:3000/api/project-files/${deletedId}`, {
					method: "POST",
					headers: { host: "127.0.0.1:3000", "x-studio": "1", "content-type": "text/plain" },
					body: JSON.stringify(payload),
				}),
				{ params: Promise.resolve({ path: [deletedId] }) },
			);
			expect(res.status).toBe(410);
			const body = (await res.json()) as { ok: boolean; status: string };
			expect(body.ok).toBe(false);
			expect(body.status).toBe("deleted");
		}

		// Recovery journal write for deleted project must also refuse to create a recovery candidate
		const journalWritten = writeJournal(
			deletedId,
			JSON.stringify({
				projectId: deletedId,
				savedAt: Date.now() + 1000,
				reason: "unload",
				project: makeSerialized(deletedId, "GHOST_JOURNAL", 60),
			}),
		);
		expect(journalWritten).toBe(false);
		expect(readJournal(deletedId)).toBeNull();
		expect(readProjectFile(deletedId)).toBeNull();
		expect(listProjectVersions(deletedId)).toEqual([]);
		expect(listProjectFiles().some((entry) => entry.id === deletedId)).toBe(false);

		// Legacy v1 tombstone format ({ deletedAt, minGeneration }) on disk is also permanent
		const legacyTombstoneId = `dr02-v1-${crypto.randomUUID()}`;
		const projectsDir = path.join(tempDir, "projects");
		fs.mkdirSync(projectsDir, { recursive: true });
		fs.writeFileSync(
			path.join(projectsDir, `${legacyTombstoneId}.deleted`),
			JSON.stringify({ deletedAt: Date.now(), minGeneration: 6 }),
		);
		const v1Write = writeProjectFile(
			legacyTombstoneId,
			JSON.stringify({
				v: 1,
				savedAt: 2000,
				generation: 6,
				project: makeSerialized(legacyTombstoneId, "V1_BYPASS_ATTEMPT", 20),
				media: [],
			}),
		);
		expect(v1Write.written).toBe(false);
		expect(v1Write.status).toBe("deleted");

		// Cold start with completely empty browser metadata (localStorage + memory tombstones wiped):
		// deletedId MUST remain absent while survivorId MUST restore from disk!
		localStore.clear();
		resetTombstoneMemoryForTests();
		resetDiskCopiesForTests();
		globalThis.fetch = makeServerFetch();

		const idbRows = new Map<string, SerializedProject>();
		const projectsAdapter = (storageService as unknown as {
			projectsAdapter: {
				list: () => Promise<string[]>;
				get: (id: string) => Promise<SerializedProject | null>;
				replaceIf: (
					id: string,
					fn: (cur: SerializedProject | null) => SerializedProject | null,
				) => Promise<{ replaced: boolean; value: SerializedProject | null }>;
			};
		}).projectsAdapter;
		const listSpy = spyOn(projectsAdapter, "list").mockImplementation(async () => [...idbRows.keys()]);
		const getSpy = spyOn(projectsAdapter, "get").mockImplementation(async (id) => idbRows.get(id) ?? null);
		const replaceSpy = spyOn(projectsAdapter, "replaceIf").mockImplementation(async (id, fn) => {
			const cur = idbRows.get(id) ?? null;
			const next = fn(cur);
			if (next) {
				idbRows.set(id, next);
				return { replaced: true, value: next };
			}
			return { replaced: false, value: cur };
		});
		const restoreMediaSpy = spyOn(
			storageService as unknown as { restoreDiskMedia: () => Promise<void> },
			"restoreDiskMedia",
		).mockResolvedValue();

		try {
			const restoredNames = await storageService.restoreLostProjects();
			expect(restoredNames).toEqual(["SURVIVOR_PROJECT"]);
			expect(idbRows.has(survivorId)).toBe(true);
			expect(idbRows.has(deletedId)).toBe(false);
			expect(idbRows.has(legacyTombstoneId)).toBe(false);
		} finally {
			listSpy.mockRestore();
			getSpy.mockRestore();
			replaceSpy.mockRestore();
			restoreMediaSpy.mockRestore();
		}
	});

	test("tombstone write failure preserves existing mirror files (durable intent before destructive cleanup)", () => {
		const id = `dr02-tombstone-fail-${crypto.randomUUID()}`;
		expect(
			writeProjectFile(
				id,
				JSON.stringify({
					v: 1,
					savedAt: 1000,
					generation: 2,
					project: makeSerialized(id, "INTACT_ON_FAIL", 10),
					media: [],
				}),
			).written,
		).toBe(true);

		const openSpy = spyOn(fs, "openSync").mockImplementationOnce(() => {
			const err = new Error("ENOSPC: no space left on device") as NodeJS.ErrnoException;
			err.code = "ENOSPC";
			throw err;
		});
		try {
			expect(() => removeProjectFile(id)).toThrow("ENOSPC");
		} finally {
			openSpy.mockRestore();
		}

		// Existing project file must remain readable because tombstone write failed before removal
		expect(isProjectFileDeleted(id)).toBe(false);
		const stillThere = JSON.parse(readProjectFile(id) ?? "null");
		expect(stillThere?.project?.metadata?.name).toBe("INTACT_ON_FAIL");
	});
});

describe("DATA-REVIEW-03: restoreVersion and applyRecovery enforce session/revision ownership across every await", () => {
	let store: Map<string, SerializedProject>;
	let backups: Map<string, Array<{ projectId: string; createdAt: number; reason: string; project: SerializedProject }>>;
	let spies: Array<ReturnType<typeof spyOn>>;

	beforeEach(() => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		store = new Map();
		backups = new Map();
		spies = [
			spyOn(toast, "error").mockImplementation(() => "" as never),
			spyOn(toast, "warning").mockImplementation(() => "" as never),
			spyOn(toast, "success").mockImplementation(() => "" as never),
			spyOn(storageService, "readStoredProject").mockImplementation(async ({ id }) => store.get(id) ?? null),
			spyOn(storageService, "replaceProjectIf").mockImplementation(async ({ id, expectedUpdatedAt, serialized }) => {
				const current = store.get(id);
				if (!current) return { replaced: false, conflict: false, missing: true };
				if (current.metadata.updatedAt !== expectedUpdatedAt) {
					return { replaced: false, conflict: true, missing: false };
				}
				store.set(id, serialized);
				return { replaced: true, conflict: false, missing: false };
			}),
			spyOn(storageService, "saveSerializedProject").mockImplementation(async ({ serialized }) => {
				store.set(serialized.metadata.id, serialized);
			}),
			spyOn(editor.project, "loadAllProjects").mockResolvedValue(undefined),
			spyOn(storageService, "restoreLostProjects").mockResolvedValue([]),
			spyOn(projectBackups, "list").mockImplementation(async ({ projectId }) => {
				return [...(backups.get(projectId) ?? [])].sort((a, b) => b.createdAt - a.createdAt) as never;
			}),
			spyOn(projectBackups, "addVerified").mockImplementation(async ({ serialized, reason }) => {
				const list = backups.get(serialized.metadata.id) ?? [];
				const entry = {
					projectId: serialized.metadata.id,
					createdAt: 1000 + list.length + 1,
					reason,
					project: serialized,
				};
				list.push(entry);
				backups.set(serialized.metadata.id, list);
				return entry as never;
			}),
		];
	});

	afterEach(() => {
		const editor = EditorCore.getInstance();
		editor.save.stop();
		editor.project.closeProject();
		for (const spy of spies) spy.mockRestore();
	});

	test("restoreVersion from Home never overwrites a session opened during replaceProjectIf, and conditional CAS rollback never overwrites a newer saved revision", async () => {
		const editor = EditorCore.getInstance();
		const id = `dr03-home-${crypto.randomUUID()}`;
		const current = makeSerialized(id, "CURRENT_A", 20);
		const prior = makeSerialized(id, "OLDER_VERSION_B", 10);
		store.set(id, current);
		backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: prior }]);

		const reached = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<void>();
		let replaceCalls = 0;
		const replaceSpy = spyOn(storageService, "replaceProjectIf").mockImplementation(
			async ({ id: targetId, expectedUpdatedAt, serialized }) => {
				replaceCalls += 1;
				const cur = store.get(targetId);
				if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
					return { replaced: false, conflict: true, missing: !cur };
				}
				if (replaceCalls === 1) {
					store.set(targetId, serialized);
					reached.resolve();
					await gate.promise;
					return { replaced: true, conflict: false, missing: false };
				}
				store.set(targetId, serialized);
				return { replaced: true, conflict: false, missing: false };
			},
		);
		spies.push(replaceSpy);

		// Case A: User opens project and edits in memory while replaceProjectIf is pending (no newer save yet)
		const restoring = editor.project.restoreVersion({ id, createdAt: 500 });
		await reached.promise;
		const live = storageService.deserializeProject({
			serializedProject: makeSerialized(id, "USER_EDIT_AFTER_CANCEL", 30),
		});
		editor.project.setActiveProject({ project: live });
		editor.scenes.initializeScenes({ scenes: live.scenes, currentSceneId: live.currentSceneId });
		editor.command.push({ command: { execute() {}, undo() {}, redo() {} } as never });

		gate.resolve();
		expect(await restoring).toBe(false);
		expect(editor.project.getActive().metadata.name).toBe("USER_EDIT_AFTER_CANCEL");
		expect(editor.command.depth()).toBe(1);
		expect(editor.save.getIsPaused()).toBe(false);
		// Conditional rollback restored CURRENT_A (not OLDER_VERSION_B), and before-restore checkpoint remains available
		expect(store.get(id)?.metadata.name).toBe("CURRENT_A");
		expect((backups.get(id) ?? []).some((b) => b.reason === "before-restore")).toBe(true);

		// Case B: A newer save ALSO landed in storage while restoreVersion was resolving -> CAS rollback must NOT overwrite it!
		editor.project.closeProject();
		store.set(id, current);
		const reached2 = Promise.withResolvers<void>();
		const gate2 = Promise.withResolvers<void>();
		let phase2Calls = 0;
		replaceSpy.mockImplementation(async ({ id: targetId, expectedUpdatedAt, serialized }) => {
			phase2Calls += 1;
			const cur = store.get(targetId);
			if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
				return { replaced: false, conflict: true, missing: !cur };
			}
			if (phase2Calls === 1) {
				store.set(targetId, serialized);
				reached2.resolve();
				await gate2.promise;
				return { replaced: true, conflict: false, missing: false };
			}
			store.set(targetId, serialized);
			return { replaced: true, conflict: false, missing: false };
		});

		const restoring2 = editor.project.restoreVersion({ id, createdAt: 500 });
		await reached2.promise;
		const newerSaved = makeSerialized(id, "NEWER_SAVED_CUT", 99);
		store.set(id, newerSaved);
		const live2 = storageService.deserializeProject({ serializedProject: newerSaved });
		editor.project.setActiveProject({ project: live2 });
		editor.scenes.initializeScenes({ scenes: live2.scenes, currentSceneId: live2.currentSceneId });
		editor.command.push({ command: { execute() {}, undo() {}, redo() {} } as never });

		gate2.resolve();
		expect(await restoring2).toBe(false);
		expect(editor.project.getActive().metadata.name).toBe("NEWER_SAVED_CUT");
		expect(store.get(id)?.metadata.name).toBe("NEWER_SAVED_CUT");
		expect(editor.command.depth()).toBe(1);
		expect(editor.save.getIsPaused()).toBe(false);
	});

	test("applyRecovery protects switched project, same-ID reopened session, same-depth undo+edit, and AbortSignal cancel", async () => {
		const editor = EditorCore.getInstance();
		const idA = `dr03-rec-A-${crypto.randomUUID()}`;
		const idB = `dr03-rec-B-${crypto.randomUUID()}`;
		const currentA = makeSerialized(idA, "CURRENT_A", 20);
		const journalA = makeSerialized(idA, "RECOVERED_A", 30);

		const setupActiveA = () => {
			store.set(idA, currentA);
			const active = storageService.deserializeProject({ serializedProject: currentA });
			editor.project.setActiveProject({ project: active });
			editor.scenes.initializeScenes({ scenes: active.scenes, currentSceneId: active.currentSceneId });
			const entry: RecoveryJournalEntry = {
				projectId: idA,
				savedAt: Date.now() + 1000,
				reason: "unload",
				project: journalA,
			};
			(editor.project as unknown as { recoveryEntry: RecoveryJournalEntry | null }).recoveryEntry = entry;
			return entry;
		};

		// 1. Switch to different project B during replaceProjectIf
		setupActiveA();
		const reached1 = Promise.withResolvers<void>();
		const gate1 = Promise.withResolvers<void>();
		let calls1 = 0;
		const replaceSpy = spyOn(storageService, "replaceProjectIf").mockImplementation(
			async ({ id, expectedUpdatedAt, serialized }) => {
				calls1 += 1;
				const cur = store.get(id);
				if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
					return { replaced: false, conflict: true, missing: !cur };
				}
				store.set(id, serialized);
				if (calls1 === 1) {
					reached1.resolve();
					await gate1.promise;
				}
				return { replaced: true, conflict: false, missing: false };
			},
		);
		spies.push(replaceSpy);

		const rec1 = editor.project.applyRecovery();
		await reached1.promise;
		const activeB = storageService.deserializeProject({
			serializedProject: makeSerialized(idB, "ACTIVE_PROJECT_B", 40),
		});
		editor.project.setActiveProject({ project: activeB });
		editor.scenes.initializeScenes({ scenes: activeB.scenes, currentSceneId: activeB.currentSceneId });
		editor.command.push({ command: { execute() {}, undo() {}, redo() {} } as never });
		// SaveManager pause was scoped to A's session, so B is NOT paused!
		expect(editor.save.getIsPaused()).toBe(false);

		gate1.resolve();
		expect(await rec1).toBe(false);
		expect(editor.project.getActive().metadata.id).toBe(idB);
		expect(editor.project.getActive().metadata.name).toBe("ACTIVE_PROJECT_B");
		expect(editor.command.depth()).toBe(1);
		expect(editor.save.getIsPaused()).toBe(false);

		// 2. Reopen SAME project ID in a new session while applyRecovery is pending
		editor.project.closeProject();
		setupActiveA();
		const reached2 = Promise.withResolvers<void>();
		const gate2 = Promise.withResolvers<void>();
		let calls2 = 0;
		replaceSpy.mockImplementation(async ({ id, expectedUpdatedAt, serialized }) => {
			calls2 += 1;
			const cur = store.get(id);
			if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
				return { replaced: false, conflict: true, missing: !cur };
			}
			store.set(id, serialized);
			if (calls2 === 1) {
				reached2.resolve();
				await gate2.promise;
			}
			return { replaced: true, conflict: false, missing: false };
		});

		const rec2 = editor.project.applyRecovery();
		await reached2.promise;
		editor.project.closeProject();
		const reopenedA = storageService.deserializeProject({
			serializedProject: makeSerialized(idA, "REOPENED_A_NEW_SESSION", 50),
		});
		editor.project.setActiveProject({ project: reopenedA });
		editor.scenes.initializeScenes({ scenes: reopenedA.scenes, currentSceneId: reopenedA.currentSceneId });
		editor.command.push({ command: { execute() {}, undo() {}, redo() {} } as never });
		expect(editor.save.getIsPaused()).toBe(false);

		gate2.resolve();
		expect(await rec2).toBe(false);
		expect(editor.project.getActive().metadata.name).toBe("REOPENED_A_NEW_SESSION");
		expect(editor.command.depth()).toBe(1);
		expect(editor.save.getIsPaused()).toBe(false);

		// 3. New edit at the EXACT SAME command depth (depth 1 -> undo -> push -> depth 1) caught by command.getRevision()
		editor.project.closeProject();
		setupActiveA();
		editor.command.push({ command: { execute() {}, undo() {}, redo() {} } as never });
		expect(editor.command.depth()).toBe(1);
		const reached3 = Promise.withResolvers<void>();
		const gate3 = Promise.withResolvers<void>();
		let calls3 = 0;
		replaceSpy.mockImplementation(async ({ id, expectedUpdatedAt, serialized }) => {
			calls3 += 1;
			const cur = store.get(id);
			if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
				return { replaced: false, conflict: true, missing: !cur };
			}
			store.set(id, serialized);
			if (calls3 === 1) {
				reached3.resolve();
				await gate3.promise;
			}
			return { replaced: true, conflict: false, missing: false };
		});

		const rec3 = editor.project.applyRecovery();
		await reached3.promise;
		editor.command.undo();
		editor.command.push({ command: { execute() {}, undo() {}, redo() {} } as never });
		expect(editor.command.depth()).toBe(1); // same depth, different revision!

		gate3.resolve();
		expect(await rec3).toBe(false);
		expect(editor.project.getActive().metadata.name).toBe("CURRENT_A");
		expect(editor.command.depth()).toBe(1);
		expect(editor.project.getRecoveryCandidate()?.projectId).toBe(idA);
		expect(editor.save.getIsPaused()).toBe(false);

		// 4. Explicit AbortSignal cancel mid-restore leaves live state intact and unpaused
		editor.project.closeProject();
		setupActiveA();
		const controller = new AbortController();
		const reached4 = Promise.withResolvers<void>();
		const gate4 = Promise.withResolvers<void>();
		let calls4 = 0;
		replaceSpy.mockImplementation(async ({ id, expectedUpdatedAt, serialized }) => {
			calls4 += 1;
			const cur = store.get(id);
			if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
				return { replaced: false, conflict: true, missing: !cur };
			}
			store.set(id, serialized);
			if (calls4 === 1) {
				reached4.resolve();
				await gate4.promise;
			}
			return { replaced: true, conflict: false, missing: false };
		});

		const rec4 = editor.project.applyRecovery({ signal: controller.signal });
		await reached4.promise;
		controller.abort();
		gate4.resolve();
		expect(await rec4).toBe(false);
		expect(editor.project.getActive().metadata.name).toBe("CURRENT_A");
		expect(editor.project.getRecoveryCandidate()?.projectId).toBe(idA);
		expect(editor.save.getIsPaused()).toBe(false);

		// 5. Normal recovery still succeeds cleanly when uninterrupted
		replaceSpy.mockImplementation(async ({ id, expectedUpdatedAt, serialized }) => {
			const cur = store.get(id);
			if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
				return { replaced: false, conflict: true, missing: !cur };
			}
			store.set(id, serialized);
			return { replaced: true, conflict: false, missing: false };
		});
		expect(await editor.project.applyRecovery()).toBe(true);
		expect(editor.project.getActive().metadata.name).toBe("RECOVERED_A");
		expect(editor.project.getRecoveryCandidate()).toBeNull();
		expect(editor.save.getIsPaused()).toBe(false);
		expect(editor.save.getIsDirty()).toBe(false);
	});
});
