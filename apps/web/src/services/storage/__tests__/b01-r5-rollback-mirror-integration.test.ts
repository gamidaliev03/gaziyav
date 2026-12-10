import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toast } from "sonner";
import { GET, POST } from "@/app/api/project-files/[[...path]]/route";
import { UpdateProjectSettingsCommand } from "@/commands/project/update-project-settings";
import { EditorCore } from "@/core";
import {
	configureDiskCopyTimeouts,
	flushPendingDiskCopy,
	getDiskCopyHealth,
	resetDiskCopiesForTests,
} from "@/services/storage/disk-copies";
import { projectBackups, type RecoveryJournalEntry } from "@/services/storage/recovery";
import * as files from "@/services/storage/server/project-files";
import { storageService } from "@/services/storage/service";
import { resetTombstoneMemoryForTests } from "@/services/storage/tombstones";
import type { SerializedProject } from "@/services/storage/types";

function makeProject(
	id: string,
	name: string,
	seconds = 1,
	color = "#000000",
	mediaId?: string,
): SerializedProject {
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
						elements: mediaId
							? [
									{
										id: `el-${mediaId}`,
										name: `clip-${mediaId}`,
										type: "video",
										mediaId,
										startTime: 0,
										duration: 240000,
										trimStart: 0,
										trimEnd: 0,
									},
								]
							: [],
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
			background: { type: "color", color },
		},
		version: 31,
		timelineModel: 1,
	} as unknown as SerializedProject;
}

interface IntegrationHarness {
	ed: EditorCore;
	store: Map<string, SerializedProject>;
	backups: Map<string, Array<{ projectId: string; createdAt: number; reason: string; project: SerializedProject }>>;
	requests: Array<{
		sent: string;
		sentUpdatedAt: string;
		status: number;
		receipt: Record<string, unknown>;
	}>;
	reached: ReturnType<typeof Promise.withResolvers<void>>;
	gate: ReturnType<typeof Promise.withResolvers<void>>;
	readonlyQueued: ReturnType<typeof Promise.withResolvers<void>>;
	setPauseFirstReplace: (pause: boolean) => void;
	setOnAfterFirstReplace: (fn: (() => void) | null) => void;
	setDelayFirstPost: (deferred: ReturnType<typeof Promise.withResolvers<void>> | null) => void;
	drainAdapter: () => Promise<void>;
	cleanup: () => Promise<void>;
}

function createIntegrationHarness(): IntegrationHarness {
	EditorCore.reset();
	const ed = EditorCore.getInstance();
	ed.save.stop();
	resetDiskCopiesForTests();
	resetTombstoneMemoryForTests();
	configureDiskCopyTimeouts({ snapshotTimeoutMs: 1500, writeTimeoutMs: 1500, deleteTimeoutMs: 1500, retryDelaysMs: [] });

	const store = new Map<string, SerializedProject>();
	const backups = new Map<
		string,
		Array<{ projectId: string; createdAt: number; reason: string; project: SerializedProject }>
	>();
	const spies: Array<ReturnType<typeof spyOn>> = [];
	const requests: IntegrationHarness["requests"] = [];

	let chain: Promise<unknown> = Promise.resolve();
	let replaceCalls = 0;
	let forwardPending = false;
	let pauseFirstReplace = true;
	let onAfterFirstReplace: (() => void) | null = null;
	let delayFirstPost: ReturnType<typeof Promise.withResolvers<void>> | null = null;
	let delayedPostUsed = false;

	const reached = Promise.withResolvers<void>();
	const gate = Promise.withResolvers<void>();
	const readonlyQueued = Promise.withResolvers<void>();

	const enqueue = <T>(fn: () => Promise<T> | T): Promise<T> => {
		const p = chain.then(fn);
		chain = p.then(
			() => {},
			() => {},
		);
		return p;
	};

	// Deterministic FIFO adapter modeling IndexedDB transaction ordering:
	// a readonly get queued behind an active write observes that write before any subsequent rollback write.
	const adapter = {
		get(key: string) {
			if (forwardPending) readonlyQueued.resolve();
			return enqueue(() => structuredClone(store.get(key) ?? null));
		},
		set({ key, value }: { key: string; value: SerializedProject }) {
			return enqueue(() => {
				store.set(key, structuredClone(value));
			});
		},
		replaceIf(key: string, choose: (v: SerializedProject | null) => SerializedProject | null) {
			const call = ++replaceCalls;
			return enqueue(async () => {
				if (call === 1 && pauseFirstReplace) {
					forwardPending = true;
					reached.resolve();
					await gate.promise;
					forwardPending = false;
				}
				let value = structuredClone(store.get(key) ?? null);
				const next = choose(value);
				if (next !== null) {
					value = structuredClone(next);
					store.set(key, value);
				}
				if (call === 1 && onAfterFirstReplace) {
					onAfterFirstReplace();
				}
				return { value, replaced: next !== null };
			});
		},
		list() {
			return enqueue(() => [...store.keys()]);
		},
		getAll() {
			return enqueue(() => [...store.values()].map((v) => structuredClone(v)));
		},
	};

	const svc = storageService as unknown as {
		projectsAdapter: unknown;
		migrationsPromise: Promise<void> | null;
		getProjectMediaAdapters: () => unknown;
		[key: string]: unknown;
	};
	// Guard against unrelated earlier test files in the same Bun process that shadow prototype
	// methods on the `storageService` singleton (e.g. `service.saveSerializedProject = ...`).
	const shadowedKeys = [
		"saveProject",
		"saveSerializedProject",
		"replaceProjectIf",
		"readStoredProject",
		"loadProject",
		"loadProjectOrBackup",
	] as const;
	const savedOwnDescriptors = new Map<string, PropertyDescriptor | undefined>();
	for (const key of shadowedKeys) {
		savedOwnDescriptors.set(key, Object.getOwnPropertyDescriptor(svc, key));
		if (Object.prototype.hasOwnProperty.call(svc, key)) {
			Reflect.deleteProperty(svc, key);
		}
	}
	const oldAdapter = svc.projectsAdapter;
	const oldMigration = svc.migrationsPromise;
	svc.projectsAdapter = adapter;
	svc.migrationsPromise = Promise.resolve();

	spies.push(
		spyOn(svc, "getProjectMediaAdapters").mockImplementation(() => ({
			mediaMetadataAdapter: { getAll: async () => [], list: async () => [] },
		})),
		spyOn(projectBackups, "list").mockImplementation(async ({ projectId }) => {
			return [...(backups.get(projectId) ?? [])].sort((a, b) => b.createdAt - a.createdAt) as never;
		}),
		spyOn(projectBackups, "add").mockResolvedValue(undefined),
		spyOn(projectBackups, "addVerified").mockImplementation(async ({ serialized, reason }) => {
			const list = backups.get(serialized.metadata.id) ?? [];
			const entry = {
				projectId: serialized.metadata.id,
				createdAt: 500 + list.length + 1,
				reason,
				project: structuredClone(serialized),
			};
			list.push(entry);
			backups.set(serialized.metadata.id, list);
			return entry as never;
		}),
		spyOn(ed.project, "loadAllProjects").mockResolvedValue(undefined),
	);
	for (const name of ["error", "warning", "success", "info", "dismiss"] as const) {
		spies.push(spyOn(toast, name).mockImplementation(() => "" as never));
	}

	const oldFetch = globalThis.fetch;
	const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: {
			studioApp: {},
			setTimeout: globalThis.setTimeout.bind(globalThis),
			clearTimeout: globalThis.clearTimeout.bind(globalThis),
		},
	});

	globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
		const url = new URL(String(input), "http://localhost:19107");
		if (!url.pathname.startsWith("/api/project-files/")) {
			throw new Error(`Unexpected fixture request ${url.pathname}`);
		}
		if (init.method === "POST" && delayFirstPost && !delayedPostUsed) {
			delayedPostUsed = true;
			await delayFirstPost.promise;
		}
		const ctx = { params: Promise.resolve({ path: [decodeURIComponent(url.pathname.split("/").at(-1)!)] }) };
		const req = new Request(url, { ...init, headers: { ...init.headers, host: "localhost:19107" } });
		const response = init.method === "POST" ? await POST(req, ctx) : await GET(req, ctx);
		if (init.method === "POST") {
			const parsed = JSON.parse(String(init.body));
			requests.push({
				sent: parsed.project.metadata.name,
				sentUpdatedAt: parsed.project.metadata.updatedAt,
				status: response.status,
				receipt: (await response.clone().json()) as Record<string, unknown>,
			});
		}
		return response;
	}) as unknown as typeof fetch;

	let cleaned = false;
	const cleanup = async () => {
		if (cleaned) return;
		cleaned = true;
		gate.resolve();
		delayFirstPost?.resolve();
		await chain;
		resetDiskCopiesForTests();
		resetTombstoneMemoryForTests();
		configureDiskCopyTimeouts();
		globalThis.fetch = oldFetch;
		if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
		else Reflect.deleteProperty(globalThis, "window");
		ed.save.stop();
		ed.project.closeProject();
		for (const spy of spies.reverse()) spy.mockRestore();
		svc.projectsAdapter = oldAdapter;
		svc.migrationsPromise = oldMigration;
		for (const [key, desc] of savedOwnDescriptors) {
			if (desc) Object.defineProperty(svc, key, desc);
			else Reflect.deleteProperty(svc, key);
		}
	};

	return {
		ed,
		store,
		backups,
		requests,
		reached,
		gate,
		readonlyQueued,
		setPauseFirstReplace: (pause) => {
			pauseFirstReplace = pause;
		},
		setOnAfterFirstReplace: (fn) => {
			onAfterFirstReplace = fn;
		},
		setDelayFirstPost: (deferred) => {
			delayFirstPost = deferred;
		},
		drainAdapter: async () => {
			await chain;
		},
		cleanup,
	};
}

describe("B01-R5 / DATA-REVIEW-03-R2: cancelled restore compensation stays authoritative across disk mirror and reopen", () => {
	let tempDir: string;
	let prevDataDir: string | undefined;
	const activeCleanups: Array<() => Promise<void>> = [];

	function makeHarness(): IntegrationHarness {
		const h = createIntegrationHarness();
		activeCleanups.push(h.cleanup);
		return h;
	}

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-b01r5-"));
		prevDataDir = process.env.STUDIO_DATA_DIR;
		process.env.STUDIO_DATA_DIR = tempDir;
	});

	afterEach(async () => {
		while (activeCleanups.length > 0) {
			const fn = activeCleanups.pop();
			if (fn) await fn().catch(() => {});
		}
		if (prevDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
		else process.env.STUDIO_DATA_DIR = prevDataDir;
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	for (const overlap of [false, true]) {
		test(`restoreVersion cancel with readonly disk snapshot overlap=${overlap} keeps KEPT_CURRENT across local, disk mirror, and loadProjectOrBackup`, async () => {
			const h = makeHarness();
			try {
				const id = `b01r5-ver-${overlap ? "overlap" : "control"}-${crypto.randomUUID()}`;
				const current = makeProject(id, "KEPT_CURRENT", 20, "#000000", "media-keep-1");
				const prior = makeProject(id, "CANCELLED_OLD_VERSION", 10, "#111111", "media-old-1");
				h.backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: prior }]);

				files.writeProjectFile(id, JSON.stringify({ v: 1, savedAt: Date.now(), project: current, media: [] }));
				await storageService.saveSerializedProject({ serialized: current });

				const controller = new AbortController();
				const restoring = h.ed.project.restoreVersion({ id, createdAt: 500, signal: controller.signal });
				await h.reached.promise;

				let during: Promise<boolean> | null = null;
				if (overlap) {
					during = flushPendingDiskCopy(id, 1800);
					await h.readonlyQueued.promise;
				}
				controller.abort();
				h.gate.resolve();
				const restored = await restoring;
				const firstAck = during ? await during : null;
				const finalAck = await flushPendingDiskCopy(id, 1800);

				const local = h.store.get(id)!;
				const disk = JSON.parse(files.readProjectFile(id)!);
				const health = getDiskCopyHealth(id);
				const reopened = await storageService.loadProjectOrBackup({ id });

				expect(restored).toBe(false);
				if (overlap) expect(firstAck).toBe(true);
				expect(finalAck).toBe(true);
				expect(health.status).toBe("idle");
				expect(local.metadata.name).toBe("KEPT_CURRENT");
				expect(local.metadata.createdAt).toBe("2026-01-01T00:00:00.000Z");
				expect((local.scenes[0].tracks.main.elements[0] as { mediaId?: string })?.mediaId).toBe("media-keep-1");
				expect(disk.project.metadata.name).toBe("KEPT_CURRENT");
				expect(disk.project.metadata.createdAt).toBe("2026-01-01T00:00:00.000Z");
				expect(reopened?.project.metadata.name).toBe("KEPT_CURRENT");
				expect(reopened?.fromBackup).toBeUndefined();
				expect((reopened?.project.scenes[0].tracks.main.elements[0] as { mediaId?: string })?.mediaId).toBe("media-keep-1");
				// Safety checkpoint before-restore remains intact
				expect((h.backups.get(id) ?? []).some((b) => b.reason === "before-restore")).toBe(true);
			} finally {
				await h.cleanup();
			}
		});
	}

	test("applyRecovery cancel with overlapping readonly snapshot keeps KEPT_CURRENT across local, disk mirror, and reopen", async () => {
		const h = makeHarness();
		try {
			const id = `b01r5-rec-overlap-${crypto.randomUUID()}`;
			const current = makeProject(id, "KEPT_CURRENT", 20, "#000000", "media-keep-rec");
			const recovered = makeProject(id, "CANCELLED_RECOVERY", 30, "#222222", "media-rec-old");

			files.writeProjectFile(id, JSON.stringify({ v: 1, savedAt: Date.now(), project: current, media: [] }));
			await storageService.saveSerializedProject({ serialized: current });

			const live = storageService.deserializeProject({ serializedProject: current });
			h.ed.project.setActiveProject({ project: live });
			h.ed.scenes.initializeScenes({ scenes: live.scenes, currentSceneId: live.currentSceneId });
			(h.ed.project as unknown as { isLoading: boolean }).isLoading = false;
			(h.ed.project as unknown as { recoveryEntry: RecoveryJournalEntry | null }).recoveryEntry = {
				projectId: id,
				savedAt: Date.now() + 1000,
				reason: "unload",
				project: recovered,
			};

			const controller = new AbortController();
			const applying = h.ed.project.applyRecovery({ signal: controller.signal });
			await h.reached.promise;

			const during = flushPendingDiskCopy(id, 1800);
			await h.readonlyQueued.promise;
			controller.abort();
			h.gate.resolve();

			expect(await applying).toBe(false);
			expect(await during).toBe(true);
			expect(await flushPendingDiskCopy(id, 1800)).toBe(true);

			const disk = JSON.parse(files.readProjectFile(id)!);
			const reopened = await storageService.loadProjectOrBackup({ id });
			expect(getDiskCopyHealth(id).status).toBe("idle");
			expect(h.store.get(id)?.metadata.name).toBe("KEPT_CURRENT");
			expect(disk.project.metadata.name).toBe("KEPT_CURRENT");
			expect(reopened?.project.metadata.name).toBe("KEPT_CURRENT");
			expect(reopened?.fromBackup).toBeUndefined();
			expect((reopened?.project.scenes[0].tracks.main.elements[0] as { mediaId?: string })?.mediaId).toBe("media-keep-rec");
		} finally {
			await h.cleanup();
		}
	});

	test("newer same-session edit during cancelled restore supersedes compensation on both local and disk mirror and reopens cleanly", async () => {
		const h = makeHarness();
		try {
			const id = `b01r5-same-session-edit-${crypto.randomUUID()}`;
			const current = makeProject(id, "KEPT_CURRENT", 20, "#000000");
			const prior = makeProject(id, "CANCELLED_OLD_VERSION", 10, "#111111");
			h.backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: prior }]);

			files.writeProjectFile(id, JSON.stringify({ v: 1, savedAt: Date.now(), project: current, media: [] }));
			await storageService.saveSerializedProject({ serialized: current });

			const live = storageService.deserializeProject({ serializedProject: current });
			h.ed.project.setActiveProject({ project: live });
			h.ed.scenes.initializeScenes({ scenes: live.scenes, currentSceneId: live.currentSceneId });
			(h.ed.project as unknown as { isLoading: boolean }).isLoading = false;
			h.ed.save.clearDirty();
			h.ed.save.start();

			const controller = new AbortController();
			const restoring = h.ed.project.restoreVersion({ id, createdAt: 500, signal: controller.signal });
			await h.reached.promise;

			const during = flushPendingDiskCopy(id, 1800);
			await h.readonlyQueued.promise;
			controller.abort();
			h.ed.command.execute({
				command: new UpdateProjectSettingsCommand({
					background: { type: "color", color: "#234567" },
				}),
			});
			expect(h.ed.save.getIsDirty()).toBe(true);

			h.gate.resolve();
			expect(await restoring).toBe(false);
			expect(await during).toBe(true);

			// Flush the accepted same-session edit immediately (even in the same millisecond as compensation)
			expect(await h.ed.save.flush()).toBe(true);
			expect(await flushPendingDiskCopy(id, 1800)).toBe(true);

			const disk = JSON.parse(files.readProjectFile(id)!);
			const reopened = await storageService.loadProjectOrBackup({ id });
			expect(getDiskCopyHealth(id).status).toBe("idle");
			expect(h.store.get(id)?.settings.background).toEqual({ type: "color", color: "#234567" });
			expect(disk.project.settings.background).toEqual({ type: "color", color: "#234567" });
			expect(reopened?.project.settings.background).toEqual({ type: "color", color: "#234567" });
			expect(reopened?.fromBackup).toBeUndefined();
		} finally {
			await h.cleanup();
		}
	});

	test("competing session write is never reverted by compensation; delayed earlier POST cannot overwrite authoritative compensation; normal restore succeeds", async () => {
		// 1. Competing newer write landing right after first replaceProjectIf must NOT be reverted
		const h1 = makeHarness();
		try {
			const id = `b01r5-competing-${crypto.randomUUID()}`;
			const current = makeProject(id, "KEPT_CURRENT", 20);
			const prior = makeProject(id, "CANCELLED_OLD_VERSION", 10);
			const competing = makeProject(id, "COMPETING_NEWER_WRITE", 20);
			competing.metadata.updatedAt = new Date(Date.now() + 60_000).toISOString();
			h1.backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: prior }]);

			files.writeProjectFile(id, JSON.stringify({ v: 1, savedAt: Date.now(), project: current, media: [] }));
			await storageService.saveSerializedProject({ serialized: current });

			// Immediately after tentative restore commits, simulate a competing write landing in storage
			h1.setOnAfterFirstReplace(() => {
				h1.store.set(id, structuredClone(competing));
			});
			const controller = new AbortController();
			const restoring = h1.ed.project.restoreVersion({ id, createdAt: 500, signal: controller.signal });
			await h1.reached.promise;
			controller.abort();
			h1.gate.resolve();
			expect(await restoring).toBe(false);

			// Competing write survived untouched; flushing mirror & reopening keeps COMPETING_NEWER_WRITE
			expect(h1.store.get(id)?.metadata.name).toBe("COMPETING_NEWER_WRITE");
			await storageService.saveSerializedProject({ serialized: competing });
			expect(await flushPendingDiskCopy(id, 1800)).toBe(true);
			const reopened = await storageService.loadProjectOrBackup({ id });
			expect(reopened?.project.metadata.name).toBe("COMPETING_NEWER_WRITE");
			expect(JSON.parse(files.readProjectFile(id)!).project.metadata.name).toBe("COMPETING_NEWER_WRITE");
		} finally {
			await h1.cleanup();
		}

		// 2. Delayed earlier disk response/POST:
		//    (a) in-flight CANCELLED_OLD_VERSION POST finishes AFTER compensation commits -> mirror follows up with KEPT_CURRENT
		//    (b) replayed/out-of-order CANCELLED_OLD_VERSION POST arriving AFTER compensated KEPT_CURRENT -> rejected (409 older-edit)
		const h2 = makeHarness();
		try {
			const id = `b01r5-delayed-post-${crypto.randomUUID()}`;
			const current = makeProject(id, "KEPT_CURRENT", 20);
			const prior = makeProject(id, "CANCELLED_OLD_VERSION", 10);
			h2.backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: prior }]);

			files.writeProjectFile(id, JSON.stringify({ v: 1, savedAt: Date.now(), project: current, media: [] }));
			await storageService.saveSerializedProject({ serialized: current });

			const holdFirstPost = Promise.withResolvers<void>();
			h2.setDelayFirstPost(holdFirstPost);

			const controller = new AbortController();
			const restoring = h2.ed.project.restoreVersion({ id, createdAt: 500, signal: controller.signal });
			await h2.reached.promise;
			const during = flushPendingDiskCopy(id, 1800);
			await h2.readonlyQueued.promise;
			controller.abort();
			h2.gate.resolve();
			// Compensation commits to local storage and queues disk copy while first POST is still paused in flight!
			expect(await restoring).toBe(false);
			expect(h2.store.get(id)?.metadata.name).toBe("KEPT_CURRENT");

			// Release the delayed earlier POST now; disk mirror must still converge to compensated KEPT_CURRENT
			holdFirstPost.resolve();
			expect(await during).toBe(true);
			expect(await flushPendingDiskCopy(id, 1800)).toBe(true);
			expect(JSON.parse(files.readProjectFile(id)!).project.metadata.name).toBe("KEPT_CURRENT");

			// Replay the earlier CANCELLED_OLD_VERSION timestamp against the server directly -> MUST be rejected (409 older-edit)!
			const cancelledPostReq = h2.requests.find((r) => r.sent === "CANCELLED_OLD_VERSION");
			expect(cancelledPostReq).toBeDefined();
			const delayedPayload = {
				v: 1,
				savedAt: Date.now() + 5000,
				generation: 99,
				project: { ...prior, metadata: { ...prior.metadata, updatedAt: cancelledPostReq!.sentUpdatedAt } },
				media: [],
			};
			const replayRes = await POST(
				new Request(`http://localhost:19107/api/project-files/${id}`, {
					method: "POST",
					headers: { host: "localhost:19107", "x-studio": "1", "content-type": "text/plain" },
					body: JSON.stringify(delayedPayload),
				}),
				{ params: Promise.resolve({ path: [id] }) },
			);
			expect(replayRes.status).toBe(409);
			const replayJson = (await replayRes.json()) as { status: string; reason: string };
			expect(replayJson.status).toBe("stale");
			expect(replayJson.reason).toBe("older-edit");

			const reopened = await storageService.loadProjectOrBackup({ id });
			expect(reopened?.project.metadata.name).toBe("KEPT_CURRENT");
			expect(reopened?.fromBackup).toBeUndefined();
			expect(JSON.parse(files.readProjectFile(id)!).project.metadata.name).toBe("KEPT_CURRENT");
		} finally {
			await h2.cleanup();
		}

		// 3. Positive control: normal uninterrupted restoreVersion persists RESTORED_VERSION to local, disk mirror, and reopen
		const h3 = makeHarness();
		try {
			const id = `b01r5-normal-${crypto.randomUUID()}`;
			const current = makeProject(id, "CURRENT_BEFORE_RESTORE", 20);
			const prior = makeProject(id, "RESTORED_VERSION", 10, "#111111");
			h3.backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: prior }]);
			h3.setPauseFirstReplace(false);

			files.writeProjectFile(id, JSON.stringify({ v: 1, savedAt: Date.now(), project: current, media: [] }));
			await storageService.saveSerializedProject({ serialized: current });

			expect(await h3.ed.project.restoreVersion({ id, createdAt: 500 })).toBe(true);
			expect(await flushPendingDiskCopy(id, 1800)).toBe(true);

			const disk = JSON.parse(files.readProjectFile(id)!);
			const reopened = await storageService.loadProjectOrBackup({ id });
			expect(getDiskCopyHealth(id).status).toBe("idle");
			expect(h3.store.get(id)?.metadata.name).toBe("RESTORED_VERSION");
			expect(disk.project.metadata.name).toBe("RESTORED_VERSION");
			expect(reopened?.project.metadata.name).toBe("RESTORED_VERSION");
			expect(reopened?.fromBackup).toBeUndefined();
			expect((h3.backups.get(id) ?? []).some((b) => b.reason === "before-restore")).toBe(true);
		} finally {
			await h3.cleanup();
		}
	});

	// A loaded/imported project may be ahead of the current wall clock. The accepted local
	// revision must remain the floor after later renames, including outside restore flows.
	for (const cancelRestore of [false, true]) {
		test(`clock rollback: renames and a later settings edit remain durable (cancelRestore=${cancelRestore}) without bumping a no-op save`, async () => {
			const h = makeHarness();
			const fixedNow = Date.UTC(2026, 11, 10);
			setSystemTime(fixedNow);
			try {
				const id = `clock-floor-${cancelRestore}-${crypto.randomUUID()}`;
				const current = makeProject(id, "KEPT_CURRENT", 20);
				current.metadata.updatedAt = new Date(fixedNow + 60_000).toISOString();
				files.writeProjectFile(id, JSON.stringify({ v: 1, savedAt: Date.now(), project: current, media: [] }));
				await storageService.saveSerializedProject({ serialized: current });
				const live = storageService.deserializeProject({ serializedProject: current });
				h.ed.project.setActiveProject({ project: live });
				h.ed.scenes.initializeScenes({ scenes: live.scenes, currentSceneId: live.currentSceneId });
				// Match the saved content bookkeeping established by normal loadProject.
				const manager = h.ed.project as unknown as {
					isLoading: boolean;
					contentSignature: string;
					savedBoards: typeof live.boards;
					signatureOf: (scenes: unknown, settings: unknown) => string;
				};
				manager.isLoading = false;
				manager.contentSignature = manager.signatureOf(h.ed.scenes.getScenes(), live.settings);
				manager.savedBoards = live.boards;
				h.ed.save.clearDirty();
				h.ed.save.start();
				if (cancelRestore) {
					const prior = makeProject(id, "CANCELLED_OLD_VERSION", 10, "#111111");
					h.backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: prior }]);
					const abort = new AbortController();
					const restoring = h.ed.project.restoreVersion({ id, createdAt: 500, signal: abort.signal });
					await h.reached.promise;
					const during = flushPendingDiskCopy(id, 1800);
					await h.readonlyQueued.promise;
					abort.abort();
					h.gate.resolve();
					expect(await restoring).toBe(false);
					expect(await during).toBe(true);
				}
				expect(await flushPendingDiskCopy(id, 1800)).toBe(true);
				await h.ed.project.renameProject({ id, name: "FIRST_RENAME" });
				expect(await flushPendingDiskCopy(id, 1800)).toBe(true);
				await h.ed.project.renameProject({ id, name: "RENAMED_AFTER_CLOCK_CHANGE" });
				expect(await flushPendingDiskCopy(id, 1800)).toBe(true);
				const renamed = h.store.get(id)!;
				expect(renamed.metadata.name).toBe("RENAMED_AFTER_CLOCK_CHANGE");
				h.ed.command.execute({ command: new UpdateProjectSettingsCommand({ background: { type: "color", color: "#345678" } }) });
				expect(await h.ed.save.flush()).toBe(true);
				expect(await flushPendingDiskCopy(id, 1800)).toBe(true);
				const edited = h.store.get(id)!;
				expect(edited.settings.background).toEqual({ type: "color", color: "#345678" });
				expect(Date.parse(edited.metadata.updatedAt)).toBeGreaterThan(Date.parse(renamed.metadata.updatedAt));
				await h.ed.project.saveCurrentProject();
				expect(h.store.get(id)!.metadata.updatedAt).toBe(edited.metadata.updatedAt);
				expect(await flushPendingDiskCopy(id, 1800)).toBe(true);
				const reopened = await storageService.loadProjectOrBackup({ id });
				expect(reopened?.project.metadata.name).toBe("RENAMED_AFTER_CLOCK_CHANGE");
				expect(reopened?.project.settings.background).toEqual({ type: "color", color: "#345678" });
				expect(reopened?.fromBackup).toBeUndefined();
				expect(getDiskCopyHealth(id).status).toBe("idle");
			} finally {
				setSystemTime();
				await h.cleanup();
			}
		});
	}

	test("clock rollback: the first edit after opening a saved future-dated project reaches its disk copy", async () => {
		const h = makeHarness();
		const fixedNow = Date.UTC(2026, 11, 10);
		setSystemTime(fixedNow);
		// This test opens the real manager. Migration, media decoding and recovery discovery
		// are orthogonal to revision selection and have no records in this synthetic project.
		const manager = h.ed.project as unknown as {
			ensureStorageMigrations: () => Promise<void>;
			findNewerRecoveryJournal: (...args: unknown[]) => Promise<null>;
		};
		const migration = spyOn(manager, "ensureStorageMigrations").mockResolvedValue(undefined);
		const recovery = spyOn(manager, "findNewerRecoveryJournal").mockResolvedValue(null);
		const media = spyOn(h.ed.media, "loadProjectMedia").mockResolvedValue(undefined);
		try {
			const id = `clock-open-${crypto.randomUUID()}`;
			const current = makeProject(id, "FUTURE_DATED_PROJECT", 20);
			current.metadata.updatedAt = new Date(fixedNow + 60_000).toISOString();
			current.metadata.thumbnail = "data:image/png;base64,fixture";
			files.writeProjectFile(id, JSON.stringify({ v: 1, savedAt: Date.now(), project: current, media: [] }));
			await storageService.saveSerializedProject({ serialized: current });
			await h.ed.project.loadProject({ id });
			h.ed.save.start();
			// Opening without an edit must preserve the card's original modification time.
			expect(h.ed.project.getActive()?.metadata.updatedAt.toISOString()).toBe(current.metadata.updatedAt);
			h.ed.command.execute({ command: new UpdateProjectSettingsCommand({ background: { type: "color", color: "#456789" } }) });
			expect(await h.ed.save.flush()).toBe(true);
			expect(await flushPendingDiskCopy(id, 1800)).toBe(true);
			const edited = h.store.get(id)!;
			expect(Date.parse(edited.metadata.updatedAt)).toBeGreaterThan(Date.parse(current.metadata.updatedAt));
			const reopened = await storageService.loadProjectOrBackup({ id });
			expect(reopened?.project.settings.background).toEqual({ type: "color", color: "#456789" });
			expect(reopened?.fromBackup).toBeUndefined();
		} finally {
			migration.mockRestore();
			recovery.mockRestore();
			media.mockRestore();
			setSystemTime();
			await h.cleanup();
		}
	});
});
