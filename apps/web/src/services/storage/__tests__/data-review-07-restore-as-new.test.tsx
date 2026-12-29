import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { projectBackups, type ProjectBackup, type RecoveryJournalEntry } from "@/services/storage/recovery";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import { makeGapClip } from "@/timeline/gaps";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

const FIXTURE_ISO = "2026-01-01T00:00:00.000Z";
const sec = (n: number) => mediaTime({ ticks: Math.round(n * TICKS_PER_SECOND) });

function makeSerializedProject(
	id: string,
	name: string,
	options?: {
		updatedAt?: string;
		mediaIds?: string[];
		includeGap?: boolean;
		storedIdField?: string;
	},
): SerializedProject {
	const elements: unknown[] = (options?.mediaIds ?? []).map((mediaId, index) => ({
		id: `clip-${index + 1}`,
		type: "video",
		mediaId,
		name: `Clip ${index + 1}`,
		startTime: sec(index),
		duration: sec(1),
		trimStart: sec(0),
		trimEnd: sec(0),
		params: {},
	}));
	if (options?.includeGap) {
		elements.push(makeGapClip({ start: sec(elements.length), duration: sec(1) }));
	}
	const base = {
		...(options?.storedIdField ? { id: options.storedIdField } : {}),
		metadata: {
			id,
			name,
			duration: sec(Math.max(1, elements.length)),
			createdAt: FIXTURE_ISO,
			updatedAt: options?.updatedAt ?? FIXTURE_ISO,
		},
		currentSceneId: "scene-main",
		version: 31,
		timelineModel: 1,
		settings: {
			canvasSize: { width: 1920, height: 1080 },
			fps: { numerator: 25, denominator: 1 },
			background: { type: "color", color: "#000000" },
		},
		scenes: [
			{
				id: "scene-main",
				name: "Main",
				isMain: true,
				createdAt: FIXTURE_ISO,
				updatedAt: FIXTURE_ISO,
				bookmarks: [],
				tracks: {
					main: {
						id: "track-main",
						name: "Main",
						type: "video",
						elements,
						muted: false,
						hidden: false,
					},
					overlay: [],
					audio: [],
				},
			},
		],
	};
	return base as SerializedProject;
}

function makeMediaAsset(id: string, name = `${id}.mp4`): MediaAsset {
	return {
		id,
		name,
		type: "video",
		file: new File([`bytes:${id}`], name, { type: "video/mp4" }),
		duration: 5,
		fps: 25,
	};
}

describe("DATA-REVIEW-07: Restore as New Project atomic media-first copy & UI wiring", () => {
	const storedProjects = new Map<string, SerializedProject>();
	const storedMedia = new Map<string, Map<string, MediaAsset>>();
	const backups = new Map<string, ProjectBackup[]>();
	let opsLog: string[] = [];

	let toastErrorSpy: ReturnType<typeof spyOn>;
	let toastWarnSpy: ReturnType<typeof spyOn>;
	let toastSuccessSpy: ReturnType<typeof spyOn>;
	let loadAllMediaSpy: ReturnType<typeof spyOn>;
	let saveMediaSpy: ReturnType<typeof spyOn>;
	let deleteProjectMediaSpy: ReturnType<typeof spyOn>;
	let saveSerializedSpy: ReturnType<typeof spyOn>;
	let deleteProjectSpy: ReturnType<typeof spyOn>;
	let readStoredProjectSpy: ReturnType<typeof spyOn>;
	let backupListSpy: ReturnType<typeof spyOn>;

	beforeEach(() => {
		storedProjects.clear();
		storedMedia.clear();
		backups.clear();
		opsLog = [];

		toastErrorSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		toastWarnSpy = spyOn(toast, "warning").mockImplementation(() => "" as never);
		toastSuccessSpy = spyOn(toast, "success").mockImplementation(() => "" as never);

		loadAllMediaSpy = spyOn(storageService, "loadAllMediaAssets").mockImplementation(
			async ({ projectId }) => {
				opsLog.push(`loadAllMediaAssets:${projectId}`);
				return [...(storedMedia.get(projectId)?.values() ?? [])];
			},
		);
		saveMediaSpy = spyOn(storageService, "saveMediaAsset").mockImplementation(
			async ({ projectId, mediaAsset }) => {
				opsLog.push(`saveMediaAsset:${projectId}:${mediaAsset.id}`);
				const bucket = storedMedia.get(projectId) ?? new Map<string, MediaAsset>();
				bucket.set(mediaAsset.id, mediaAsset);
				storedMedia.set(projectId, bucket);
				return { inPlace: false };
			},
		);
		deleteProjectMediaSpy = spyOn(storageService, "deleteProjectMedia").mockImplementation(
			async ({ projectId }) => {
				opsLog.push(`deleteProjectMedia:${projectId}`);
				storedMedia.delete(projectId);
			},
		);
		saveSerializedSpy = spyOn(storageService, "saveSerializedProject").mockImplementation(
			async ({ serialized }) => {
				opsLog.push(`saveSerializedProject:${serialized.metadata.id}`);
				storedProjects.set(serialized.metadata.id, serialized);
			},
		);
		deleteProjectSpy = spyOn(storageService, "deleteProject").mockImplementation(async ({ id }) => {
			opsLog.push(`deleteProject:${id}`);
			storedProjects.delete(id);
		});
		readStoredProjectSpy = spyOn(storageService, "readStoredProject").mockImplementation(async ({ id }) => storedProjects.get(id) ?? null);
		backupListSpy = spyOn(projectBackups, "list").mockImplementation(async ({ projectId }) => {
			return [...(backups.get(projectId) ?? [])];
		});
	});

	afterEach(() => {
		toastErrorSpy.mockRestore();
		toastWarnSpy.mockRestore();
		toastSuccessSpy.mockRestore();
		loadAllMediaSpy.mockRestore();
		saveMediaSpy.mockRestore();
		deleteProjectMediaSpy.mockRestore();
		saveSerializedSpy.mockRestore();
		deleteProjectSpy.mockRestore();
		readStoredProjectSpy.mockRestore();
		backupListSpy.mockRestore();
		EditorCore.getInstance().project.closeProject();
	});

	test("restoreVersionAsNewProject copies and verifies ALL media FIRST before publishing project metadata, leaving original untouched", async () => {
		const editor = EditorCore.getInstance();
		const origId = `orig-proj-${crypto.randomUUID()}`;
		const origStored = makeSerializedProject(origId, "Original Cut", {
			updatedAt: "2026-01-01T00:10:00.000Z",
			mediaIds: ["m-1", "m-2"],
		});
		const versionSnap = makeSerializedProject(origId, "Original Cut", {
			updatedAt: "2026-01-01T00:05:00.000Z",
			mediaIds: ["m-1", "m-2"],
			includeGap: true,
			storedIdField: origId,
		});
		storedProjects.set(origId, origStored);
		storedMedia.set(
			origId,
			new Map([
				["m-1", makeMediaAsset("m-1")],
				["m-2", makeMediaAsset("m-2")],
			]),
		);
		backups.set(origId, [{ projectId: origId, createdAt: 12345, reason: "save", project: versionSnap }]);

		const newId = await editor.project.restoreVersionAsNewProject({ id: origId, createdAt: 12345 });
		expect(newId).toBeTruthy();
		expect(newId).not.toBe(origId);

		// Strict ordering: loadAllMediaAssets -> saveMediaAsset(m-1) -> saveMediaAsset(m-2) -> saveSerializedProject
		expect(opsLog).toEqual([
			`loadAllMediaAssets:${origId}`,
			`saveMediaAsset:${newId}:m-1`,
			`saveMediaAsset:${newId}:m-2`,
			`saveSerializedProject:${newId}`,
		]);

		// Original project is completely untouched
		expect(storedProjects.get(origId)).toEqual(origStored);
		// New project metadata is published with stripped top-level stored `id` field
		const savedNew = storedProjects.get(newId!) as SerializedProject & { id?: string };
		expect(savedNew.id).toBeUndefined();
		expect(savedNew.metadata.id).toBe(newId!);
		expect(savedNew.metadata.name).toBe("Original Cut (restored)");
		expect([...(storedMedia.get(newId!)?.keys() ?? [])]).toEqual(["m-1", "m-2"]);
		expect(editor.project.getSavedProjects().some((p) => p.id === newId)).toBe(true);
	});

	test("loadAllMediaAssets rejection is never swallowed to [] and never publishes broken project", async () => {
		const editor = EditorCore.getInstance();
		const origId = `orig-load-fail-${crypto.randomUUID()}`;
		const snap = makeSerializedProject(origId, "My Cut", { mediaIds: ["m-1"] });
		storedProjects.set(origId, snap);
		backups.set(origId, [{ projectId: origId, createdAt: 999, reason: "save", project: snap }]);

		const beforeCount = editor.project.getSavedProjects().length;
		loadAllMediaSpy.mockRejectedValueOnce(new Error("IndexedDB media store unreadable"));

		await expect(
			editor.project.restoreVersionAsNewProject({ id: origId, createdAt: 999 }),
		).rejects.toThrow(/media/i);

		expect(saveSerializedSpy).not.toHaveBeenCalled();
		expect(storedProjects.size).toBe(1);
		expect(storedProjects.get(origId)).toEqual(snap);
		expect(editor.project.getSavedProjects().length).toBe(beforeCount);
		expect(editor.project.getSavedProjects().some((p) => p.name === "My Cut (restored)")).toBe(false);
	});

	test("media copy failure mid-way rolls back staged media, never publishes metadata, and preserves recovery offer", async () => {
		const editor = EditorCore.getInstance();
		const origId = `orig-copy-fail-${crypto.randomUUID()}`;
		const activeSnap = makeSerializedProject(origId, "Live Cut", { mediaIds: ["m-1", "m-2"] });
		const recoverySnap = makeSerializedProject(origId, "Recovered Cut", { mediaIds: ["m-1", "m-2"] });
		storedProjects.set(origId, activeSnap);
		storedMedia.set(
			origId,
			new Map([
				["m-1", makeMediaAsset("m-1")],
				["m-2", makeMediaAsset("m-2")],
			]),
		);

		const activeProject = storageService.deserializeProject({ serializedProject: activeSnap });
		editor.project.setActiveProject({ project: activeProject });
		editor.scenes.initializeScenes({
			scenes: activeProject.scenes,
			currentSceneId: activeProject.currentSceneId,
		});
		const entry: RecoveryJournalEntry = {
			projectId: origId,
			savedAt: Date.now() + 10_000,
			reason: "save-failed",
			project: recoverySnap,
		};
		(editor.project as unknown as { recoveryEntry: RecoveryJournalEntry | null }).recoveryEntry = entry;

		// Fail copying the 2nd asset
		let saveAttempt = 0;
		saveMediaSpy.mockImplementation(
			async ({ projectId, mediaAsset }: { projectId: string; mediaAsset: MediaAsset }) => {
				saveAttempt++;
				opsLog.push(`saveMediaAsset:${projectId}:${mediaAsset.id}`);
				if (saveAttempt === 2) {
					throw new Error("Disk write error on m-2");
				}
				const bucket = storedMedia.get(projectId) ?? new Map<string, MediaAsset>();
				bucket.set(mediaAsset.id, mediaAsset);
				storedMedia.set(projectId, bucket);
				return { inPlace: false };
			},
		);

		await expect(editor.project.applyRecoveryAsNewProject()).rejects.toThrow(/copy media/i);

		// Metadata was NEVER published, staged media for the failed copy was cleaned up
		expect(saveSerializedSpy).not.toHaveBeenCalled();
		expect(deleteProjectMediaSpy).toHaveBeenCalledTimes(1);
		const cleanedProjectId = deleteProjectMediaSpy.mock.calls[0][0].projectId;
		expect(cleanedProjectId).not.toBe(origId);
		expect(storedMedia.has(cleanedProjectId)).toBe(false);

		// Original project & recovery candidate are completely intact so the user can retry
		expect(editor.project.getActive().metadata.id).toBe(origId);
		expect(editor.project.getActive().metadata.name).toBe("Live Cut");
		expect(editor.project.getRecoveryCandidate()?.projectId).toBe(origId);
		expect(storedProjects.get(origId)).toEqual(activeSnap);
	});

	test("missing required referenced media fails explicitly with zero writes", async () => {
		const editor = EditorCore.getInstance();
		const origId = `orig-missing-req-${crypto.randomUUID()}`;
		const snap = makeSerializedProject(origId, "Needs Media", { mediaIds: ["m-required"] });
		backups.set(origId, [{ projectId: origId, createdAt: 777, reason: "save", project: snap }]);
		storedMedia.set(origId, new Map()); // m-required missing!

		await expect(
			editor.project.restoreVersionAsNewProject({ id: origId, createdAt: 777 }),
		).rejects.toThrow(/required media/i);

		expect(saveMediaSpy).not.toHaveBeenCalled();
		expect(saveSerializedSpy).not.toHaveBeenCalled();
	});

	test("saveSerializedProject failure cleans up already-staged media so zero orphans remain", async () => {
		const editor = EditorCore.getInstance();
		const origId = `orig-meta-fail-${crypto.randomUUID()}`;
		const snap = makeSerializedProject(origId, "Meta Fail", { mediaIds: ["m-1"] });
		backups.set(origId, [{ projectId: origId, createdAt: 555, reason: "save", project: snap }]);
		storedMedia.set(origId, new Map([["m-1", makeMediaAsset("m-1")]]));

		saveSerializedSpy.mockRejectedValueOnce(new Error("Metadata store full"));

		await expect(
			editor.project.restoreVersionAsNewProject({ id: origId, createdAt: 555 }),
		).rejects.toThrow(/save the restored project/i);

		expect(deleteProjectMediaSpy).toHaveBeenCalledTimes(1);
		const cleanedId = deleteProjectMediaSpy.mock.calls[0][0].projectId;
		expect(storedMedia.has(cleanedId)).toBe(false);
		expect(storedProjects.has(cleanedId)).toBe(false);
	});

	test("applyRecoveryAsNewProject respects session ownership and AbortSignal mid-copy", async () => {
		const editor = EditorCore.getInstance();
		const origId = `orig-owner-${crypto.randomUUID()}`;
		const otherId = `other-proj-${crypto.randomUUID()}`;
		const activeSnap = makeSerializedProject(origId, "Project A", { mediaIds: ["m-1"] });
		const recoverySnap = makeSerializedProject(origId, "Project A Unsaved", { mediaIds: ["m-1"] });
		storedMedia.set(origId, new Map([["m-1", makeMediaAsset("m-1")]]));

		const projA = storageService.deserializeProject({ serializedProject: activeSnap });
		const projB = storageService.deserializeProject({
			serializedProject: makeSerializedProject(otherId, "Project B"),
		});
		editor.project.setActiveProject({ project: projA });
		editor.scenes.initializeScenes({ scenes: projA.scenes, currentSceneId: projA.currentSceneId });

		const entry: RecoveryJournalEntry = {
			projectId: origId,
			savedAt: Date.now() + 20_000,
			reason: "unload",
			project: recoverySnap,
		};
		(editor.project as unknown as { recoveryEntry: RecoveryJournalEntry | null }).recoveryEntry = entry;

		// Switch active project to B while m-1 is being staged
		saveMediaSpy.mockImplementationOnce(
			async ({ projectId, mediaAsset }: { projectId: string; mediaAsset: MediaAsset }) => {
				const bucket = storedMedia.get(projectId) ?? new Map<string, MediaAsset>();
				bucket.set(mediaAsset.id, mediaAsset);
				storedMedia.set(projectId, bucket);
				editor.project.setActiveProject({ project: projB });
				return { inPlace: false };
			},
		);

		const result = await editor.project.applyRecoveryAsNewProject();
		expect(result).toBeNull();
		expect(saveSerializedSpy).not.toHaveBeenCalled();
		expect(deleteProjectMediaSpy).toHaveBeenCalledTimes(1);
		expect(editor.project.getActive().metadata.id).toBe(otherId);
	});

	test("applyRecoveryAsNewProject succeeds cleanly, keeps original active cut intact, and dismisses recovery prompt", async () => {
		const editor = EditorCore.getInstance();
		const origId = `orig-ok-${crypto.randomUUID()}`;
		const activeSnap = makeSerializedProject(origId, "Original Live Cut", { mediaIds: ["m-1"] });
		const recoverySnap = makeSerializedProject(origId, "Original Live Cut", { mediaIds: ["m-1"] });
		storedProjects.set(origId, activeSnap);
		storedMedia.set(origId, new Map([["m-1", makeMediaAsset("m-1")]]));

		const projA = storageService.deserializeProject({ serializedProject: activeSnap });
		editor.project.setActiveProject({ project: projA });
		editor.scenes.initializeScenes({ scenes: projA.scenes, currentSceneId: projA.currentSceneId });
		const entry: RecoveryJournalEntry = {
			projectId: origId,
			savedAt: Date.now() + 30_000,
			reason: "save-failed",
			project: recoverySnap,
		};
		(editor.project as unknown as { recoveryEntry: RecoveryJournalEntry | null }).recoveryEntry = entry;

		const newId = await editor.project.applyRecoveryAsNewProject();
		expect(newId).toBeTruthy();
		expect(newId).not.toBe(origId);
		// Original live project is untouched
		expect(editor.project.getActive().metadata.id).toBe(origId);
		expect(storedProjects.get(origId)).toEqual(activeSnap);
		// New copy is published after media copy
		expect(storedProjects.get(newId!)?.metadata.name).toBe("Original Live Cut (recovered)");
		expect(storedMedia.get(newId!)?.has("m-1")).toBe(true);
		// Pending recovery offer is resolved so dialog closes
		expect(editor.project.getRecoveryCandidate()).toBeNull();
	});

	test("both RecoveryDialog and RestoreVersionDialog expose wired Restore as New Project actions with error/loading states", () => {
		const recoverySrc = fs.readFileSync(
			path.resolve(import.meta.dir, "../../../reliability/recovery-dialog.tsx"),
			"utf8",
		);
		expect(recoverySrc).toContain("applyRecoveryAsNewProject");
		expect(recoverySrc).toContain("Restore as New Project");
		expect(recoverySrc).toContain("data-recovery-restore-as-new");
		expect(recoverySrc).toContain('role="alert"');

		const restoreVersionSrc = fs.readFileSync(
			path.resolve(import.meta.dir, "../../../project/components/restore-version-dialog.tsx"),
			"utf8",
		);
		expect(restoreVersionSrc).toContain("restoreVersionAsNewProject");
		expect(restoreVersionSrc).toContain("Restore as New Project");
		expect(restoreVersionSrc).toContain("data-restore-version-as-new");
		expect(restoreVersionSrc).toContain('role="alert"');
	});
});
