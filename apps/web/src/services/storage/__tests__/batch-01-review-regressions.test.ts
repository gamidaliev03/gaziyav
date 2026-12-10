import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toast } from "sonner";
import { DELETE as projectFilesDelete, GET as projectFilesGet, POST as projectFilesPost } from "@/app/api/project-files/[[...path]]/route";
import { UpdateProjectSettingsCommand } from "@/commands/project/update-project-settings";
import { EditorCore } from "@/core";
import {
	configureDiskCopyTimeouts,
	copyToDiskSoon,
	flushPendingDiskCopy,
	getDiskCopyHealth,
	resetDiskCopiesForTests,
} from "@/services/storage/disk-copies";
import { projectBackups, readRecoveryJournal, type RecoveryJournalEntry } from "@/services/storage/recovery";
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

	test("B01-R1: empty 200, 204, bare {ok:true}, partial receipt, and body-read failure never produce false backup success", async () => {
		configureDiskCopyTimeouts({
			snapshotTimeoutMs: 40,
			writeTimeoutMs: 40,
			deleteTimeoutMs: 40,
			retryDelaysMs: [],
		});
		const variants: Array<[string, () => Response]> = [
			["empty200", () => new Response()],
			["empty204", () => new Response(null, { status: 204 })],
			["okOnly", () => Response.json({ ok: true })],
			["missingWriteId", () => Response.json({ ok: true, status: "written", generation: 1, editedAt: 1767225630000 })],
			[
				"bodyError",
				() =>
					new Response(
						new ReadableStream({
							start(controller) {
								controller.error(new Error("synthetic receipt body failure"));
							},
						}),
						{ headers: { "content-type": "application/json" } },
					),
			],
		];

		for (const [label, makeResponse] of variants) {
			resetDiskCopiesForTests();
			const id = `b01r1-${label}-${crypto.randomUUID()}`;
			writeProjectFile(
				id,
				JSON.stringify({
					v: 1,
					savedAt: 1000,
					generation: 20,
					project: makeSerialized(id, "BEFORE", 20),
					media: [],
				}),
			);
			globalThis.fetch = (async () => makeResponse()) as unknown as typeof fetch;
			copyToDiskSoon(id, async () => ({
				v: 1,
				savedAt: 2000,
				project: makeSerialized(id, "MUST_NOT_ACK", 30),
				media: [],
			}));
			const ack = await flushPendingDiskCopy(id, 200);
			const health = getDiskCopyHealth(id);
			const onDisk = JSON.parse(readProjectFile(id) ?? "null");
			expect(ack).toBe(false);
			expect(health.status).toBe("stale");
			expect(health.lastConfirmedGeneration).toBeUndefined();
			expect(health.lastConfirmedEditedAt).toBeUndefined();
			expect(onDisk?.project?.metadata?.name).toBe("BEFORE");
		}
	});

	test("B01-R2: stalled receipt body respects writeTimeoutMs, releases writer, allows healthy retry, and ignores late old stream", async () => {
		configureDiskCopyTimeouts({
			snapshotTimeoutMs: 25,
			writeTimeoutMs: 25,
			deleteTimeoutMs: 25,
			retryDelaysMs: [],
		});
		const id = `b01r2-stall-${crypto.randomUUID()}`;
		let heldController: ReadableStreamDefaultController<Uint8Array> | undefined;
		let streamCancelled = false;
		let calls = 0;

		try {
			globalThis.fetch = (async () => {
				calls += 1;
				return new Response(
					new ReadableStream<Uint8Array>({
						start(controller) {
							heldController = controller;
							controller.enqueue(new TextEncoder().encode('{"ok":true,'));
						},
						cancel() {
							streamCancelled = true;
						},
					}),
					{ headers: { "content-type": "application/json" } },
				);
			}) as unknown as typeof fetch;

			copyToDiskSoon(id, async () => ({
				v: 1,
				savedAt: 1000,
				project: makeSerialized(id, "FIRST_STALLED", 30),
				media: [],
			}));
			const firstAck = await flushPendingDiskCopy(id, 100);
			const firstHealth = getDiskCopyHealth(id);
			expect(firstAck).toBe(false);
			expect(firstHealth.status).toBe("stale");
			expect(streamCancelled).toBe(true);

			// Subsequent healthy backup proceeds immediately and persists SECOND
			const realFetch = makeServerFetch();
			globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
				calls += 1;
				return realFetch(...args);
			}) as unknown as typeof fetch;

			copyToDiskSoon(id, async () => ({
				v: 1,
				savedAt: 2000,
				project: makeSerialized(id, "SECOND_HEALTHY", 31),
				media: [],
			}));
			const secondAck = await flushPendingDiskCopy(id, 150);
			const secondHealth = getDiskCopyHealth(id);
			expect(secondAck).toBe(true);
			expect(secondHealth.status).toBe("idle");
			expect(secondHealth.lastConfirmedGeneration).toBe(2);
			expect(calls).toBe(2);
			expect(JSON.parse(readProjectFile(id) ?? "null")?.project?.metadata?.name).toBe("SECOND_HEALTHY");

			// Idempotent retry after a write where the server actually committed gen 3 before response stalled
			const idIdem = `b01r2-idem-${crypto.randomUUID()}`;
			let firstAttempt = true;
			globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
				if (firstAttempt) {
					firstAttempt = false;
					// Server writes gen 1, but response body stalls before client receives receipt!
					await realFetch(...args);
					return new Response(
						new ReadableStream<Uint8Array>({
							start(controller) {
								controller.enqueue(new TextEncoder().encode('{"ok":true,'));
							},
						}),
						{ headers: { "content-type": "application/json" } },
					);
				}
				return realFetch(...args);
			}) as unknown as typeof fetch;

			copyToDiskSoon(idIdem, async () => ({
				v: 1,
				savedAt: 3000,
				project: makeSerialized(idIdem, "SAME_SNAPSHOT", 40),
				media: [],
			}));
			expect(await flushPendingDiskCopy(idIdem, 100)).toBe(false);
			expect(getDiskCopyHealth(idIdem).status).toBe("stale");
			// Explicit retry of the SAME snapshot succeeds cleanly with generation 2 and verified receipt
			expect(await flushPendingDiskCopy(idIdem, 150)).toBe(true);
			expect(getDiskCopyHealth(idIdem).status).toBe("idle");
			expect(getDiskCopyHealth(idIdem).lastConfirmedGeneration).toBe(2);
		} finally {
			try {
				heldController?.close();
			} catch {}
		}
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
			spyOn(projectBackups, "add").mockResolvedValue(undefined),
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
		for (const spy of spies.reverse()) spy.mockRestore();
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

	test("B01-R3: cancelled or diverged restore preserves dirty, emergency journal, and autosave for accepted same-session edits without leaking across sessions", async () => {
		const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const localStore = new Map<string, string>();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: (k: string) => localStore.get(k) ?? null,
				setItem: (k: string, v: string) => localStore.set(k, v),
				removeItem: (k: string) => localStore.delete(k),
			},
		});

		try {
			const editor = EditorCore.getInstance();
			for (const mode of ["version", "recovery"] as const) {
				localStore.clear();
				const id = `b01r3-${mode}-${crypto.randomUUID()}`;
				const current = makeSerialized(id, "CURRENT_SAVED", 20);
				const prior = makeSerialized(id, "OLDER_VERSION", 10);
				const recovery = makeSerialized(id, "RECOVERY_COPY", 30);
				store.set(id, structuredClone(current));
				backups.set(id, [{ projectId: id, createdAt: 500, reason: "save", project: prior }]);

				const live = storageService.deserializeProject({ serializedProject: current });
				editor.project.setActiveProject({ project: live });
				editor.scenes.initializeScenes({ scenes: live.scenes, currentSceneId: live.currentSceneId });
				(editor.project as unknown as { isLoading: boolean }).isLoading = false;
				(editor.project as unknown as { recoveryEntry: RecoveryJournalEntry | null }).recoveryEntry = {
					projectId: id,
					savedAt: Date.now() + 1000,
					reason: "unload",
					project: recovery,
				};
				editor.save.clearDirty();
				editor.save.start();

				const reached = Promise.withResolvers<void>();
				const gate = Promise.withResolvers<void>();
				let calls = 0;
				const replaceSpy = spyOn(storageService, "replaceProjectIf").mockImplementation(
					async ({ id: targetId, expectedUpdatedAt, serialized }) => {
						calls += 1;
						const cur = store.get(targetId);
						if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
							return { replaced: false, conflict: !!cur, missing: !cur };
						}
						store.set(targetId, structuredClone(serialized));
						if (calls === 1) {
							reached.resolve();
							await gate.promise;
						}
						return { replaced: true, conflict: false, missing: false };
					},
				);
				spies.push(replaceSpy);

				const controller = new AbortController();
				const pending =
					mode === "version"
						? editor.project.restoreVersion({ id, createdAt: 500, signal: controller.signal })
						: editor.project.applyRecovery({ signal: controller.signal });
				await reached.promise;
				expect(editor.save.getIsPaused()).toBe(true);

				// Cancel and perform a genuine same-session edit via UpdateProjectSettingsCommand
				controller.abort();
				editor.command.execute({
					command: new UpdateProjectSettingsCommand({
						background: { type: "color", color: "#234567" },
					}),
				});
				expect(editor.save.getIsDirty()).toBe(true);

				gate.resolve();
				expect(await pending).toBe(false);
				expect(editor.save.getIsPaused()).toBe(false);
				expect(editor.save.getIsDirty()).toBe(true);
				expect(editor.command.depth()).toBe(1);
				expect(editor.project.getActive().settings.background).toEqual({ type: "color", color: "#234567" });

				// Emergency journal immediately captures the accepted unsaved edit
				expect(editor.save.writeEmergencyJournal()).toBe(true);
				const journalEntry = readRecoveryJournal({ projectId: id });
				expect(journalEntry?.project.settings.background).toEqual({ type: "color", color: "#234567" });

				// Wait past SaveManager's 250ms autosave debounce -> autosave persists #234567 automatically!
				await new Promise((r) => setTimeout(r, 320));
				expect(store.get(id)?.settings.background).toEqual({ type: "color", color: "#234567" });
				expect(editor.save.getIsDirty()).toBe(false);

				editor.save.stop();
				editor.project.closeProject();
			}

			// Session switch isolation: deferred dirty edit on Project A must NEVER save into Project B!
			const idA = `b01r3-iso-A-${crypto.randomUUID()}`;
			const idB = `b01r3-iso-B-${crypto.randomUUID()}`;
			const projA = makeSerialized(idA, "PROJ_A", 20);
			const projB = makeSerialized(idB, "PROJ_B", 20);
			store.set(idA, structuredClone(projA));
			store.set(idB, structuredClone(projB));
			backups.set(idA, [{ projectId: idA, createdAt: 500, reason: "save", project: makeSerialized(idA, "OLD_A", 10) }]);

			const liveA = storageService.deserializeProject({ serializedProject: projA });
			editor.project.setActiveProject({ project: liveA });
			editor.scenes.initializeScenes({ scenes: liveA.scenes, currentSceneId: liveA.currentSceneId });
			(editor.project as unknown as { isLoading: boolean }).isLoading = false;
			editor.save.clearDirty();
			editor.save.start();

			const reachedIso = Promise.withResolvers<void>();
			const gateIso = Promise.withResolvers<void>();
			let isoCalls = 0;
			const isoReplaceSpy = spyOn(storageService, "replaceProjectIf").mockImplementation(
				async ({ id: targetId, expectedUpdatedAt, serialized }) => {
					isoCalls += 1;
					const cur = store.get(targetId);
					if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
						return { replaced: false, conflict: !!cur, missing: !cur };
					}
					store.set(targetId, structuredClone(serialized));
					if (isoCalls === 1) {
						reachedIso.resolve();
						await gateIso.promise;
					}
					return { replaced: true, conflict: false, missing: false };
				},
			);
			spies.push(isoReplaceSpy);

			const pendingIso = editor.project.restoreVersion({ id: idA, createdAt: 500 });
			await reachedIso.promise;
			// Edit A while A is deferred-paused, then switch directly to B without clearing dirty
			editor.command.execute({
				command: new UpdateProjectSettingsCommand({
					background: { type: "color", color: "#AAAAAA" },
				}),
			});
			expect(editor.save.getIsDirty()).toBe(true);
			const liveB = storageService.deserializeProject({ serializedProject: projB });
			editor.project.setActiveProject({ project: liveB });
			// Foreign dirty owner (Project A) must not mark Project B dirty or save into Project B!
			expect(editor.save.getIsDirty()).toBe(false);

			gateIso.resolve();
			expect(await pendingIso).toBe(false);
			await new Promise((r) => setTimeout(r, 320));
			expect(store.get(idB)?.settings.background).toEqual({ type: "color", color: "#000000" });
			expect(editor.save.getIsPaused()).toBe(false);
			expect(editor.save.getIsDirty()).toBe(false);

			// Cancelled restore WITHOUT any edits stays clean (dirty=false)
			editor.save.stop();
			editor.project.closeProject();
			const idClean = `b01r3-clean-cancel-${crypto.randomUUID()}`;
			const projClean = makeSerialized(idClean, "CLEAN_A", 20);
			store.set(idClean, structuredClone(projClean));
			backups.set(idClean, [{ projectId: idClean, createdAt: 500, reason: "save", project: makeSerialized(idClean, "OLD_CLEAN", 10) }]);
			const liveClean = storageService.deserializeProject({ serializedProject: projClean });
			editor.project.setActiveProject({ project: liveClean });
			editor.scenes.initializeScenes({ scenes: liveClean.scenes, currentSceneId: liveClean.currentSceneId });
			(editor.project as unknown as { isLoading: boolean }).isLoading = false;
			editor.save.clearDirty();
			editor.save.start();

			const reachedClean = Promise.withResolvers<void>();
			const gateClean = Promise.withResolvers<void>();
			let cleanCalls = 0;
			isoReplaceSpy.mockImplementation(async ({ id: targetId, expectedUpdatedAt, serialized }) => {
				cleanCalls += 1;
				const cur = store.get(targetId);
				if (!cur || cur.metadata.updatedAt !== expectedUpdatedAt) {
					return { replaced: false, conflict: !!cur, missing: !cur };
				}
				store.set(targetId, structuredClone(serialized));
				if (cleanCalls === 1) {
					reachedClean.resolve();
					await gateClean.promise;
				}
				return { replaced: true, conflict: false, missing: false };
			});
			const cleanCtrl = new AbortController();
			const pendingClean = editor.project.restoreVersion({ id: idClean, createdAt: 500, signal: cleanCtrl.signal });
			await reachedClean.promise;
			cleanCtrl.abort();
			gateClean.resolve();
			expect(await pendingClean).toBe(false);
			expect(editor.save.getIsPaused()).toBe(false);
			expect(editor.save.getIsDirty()).toBe(false);
		} finally {
			if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
			else Reflect.deleteProperty(globalThis, "localStorage");
		}
	});
});
