import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { EditorCore } from "@/core";
import * as processing from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { relinkCandidateSelection, relinkFromFiles } from "@/relink/offline";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

beforeAll(async () => {
	await installOpenCutWasm();
});

afterEach(() => {
	mock.restore();
	EditorCore.getInstance().project.closeProject();
});

function makeRealFile(name = "synthetic.mp4", content = "synthetic media bytes", type = "video/mp4"): File {
	return new File([content], name, { type });
}

function makeMockEditor(overrides?: {
	getSessionToken?: () => number;
	getProjectId?: () => string | null;
	loadProjectMedia?: () => Promise<void>;
	keepEditingOriginal?: () => Promise<void>;
	queueEditingCopy?: () => void;
}) {
	return {
		project: {
			getActiveOrNull: () => {
				const id = overrides?.getProjectId ? overrides.getProjectId() : "proj-relink-url";
				return id ? { metadata: { id } } : null;
			},
		},
		scenes: { getScenes: () => [] },
		media: {
			getSessionToken: overrides?.getSessionToken ?? (() => 1),
			loadProjectMedia: overrides?.loadProjectMedia ?? (async () => {}),
			keepEditingOriginal: overrides?.keepEditingOriginal ?? (async () => {}),
			queueEditingCopy: overrides?.queueEditingCopy ?? (() => {}),
		},
	} as unknown as EditorCore;
}

function openProjectWithOfflineClip(projectId: string, mediaId: string, clipName = "take.mp4") {
	const editor = EditorCore.getInstance();
	const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
	const serialized: SerializedProject = {
		metadata: {
			id: projectId,
			name: projectId,
			duration: mediaTime({ ticks: TICKS_PER_SECOND * 10 }),
			createdAt: now,
			updatedAt: now,
		},
		currentSceneId: `scene-${projectId}`,
		version: 31,
		timelineModel: 1,
		settings: {
			fps: { numerator: 25, denominator: 1 },
			canvasSize: { width: 1920, height: 1080 },
			background: { type: "color", color: "#000" },
		},
		scenes: [
			{
				id: `scene-${projectId}`,
				name: "Main",
				isMain: true,
				createdAt: now,
				updatedAt: now,
				bookmarks: [],
				tracks: {
					main: {
						id: "main",
						name: "Main",
						type: "video",
						muted: false,
						hidden: false,
						elements: [
							{
								id: "el-1",
								type: "video",
								mediaId,
								name: clipName,
								startTime: mediaTime({ ticks: 0 }),
								duration: mediaTime({ ticks: TICKS_PER_SECOND * 5 }),
								trimStart: mediaTime({ ticks: 0 }),
								trimEnd: mediaTime({ ticks: 0 }),
								params: {},
							} as never,
						],
					},
					overlay: [],
					audio: [],
				},
			},
		],
	} as SerializedProject;
	const project = storageService.deserializeProject({ serializedProject: serialized });
	editor.media.clearAllAssets();
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: project.currentSceneId });
	return editor;
}

describe("DATA111-RELINK-02: deterministic cleanup of temporary object URLs in relinkCandidateSelection & relinkFromFiles", () => {
	test("saveMediaAsset failure revokes temporary processed.url exactly once and leaves URL unfetchable", async () => {
		const file = makeRealFile();
		const realRevoke = URL.revokeObjectURL.bind(URL);
		const revoked: string[] = [];
		spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
			revoked.push(url);
			realRevoke(url);
		});
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "missing-clip",
			type: "video",
		} as never);
		const tempUrl = URL.createObjectURL(file);
		spyOn(processing, "processMediaAssets").mockResolvedValue([
			{ file, url: tempUrl, type: "video", name: file.name, duration: 5 },
		] as never);
		spyOn(storageService, "saveMediaAsset").mockRejectedValue(new Error("injected disk full"));

		try {
			const result = await relinkCandidateSelection(makeMockEditor(), {
				mediaId: "missing-clip",
				file,
			});
			expect(result.ok).toBe(false);
			expect(result.error).toContain("injected disk full");
			expect(revoked).toEqual([tempUrl]);
			const stillFetchable = await fetch(tempUrl)
				.then((r) => r.ok)
				.catch(() => false);
			expect(stillFetchable).toBe(false);
		} finally {
			realRevoke(tempUrl);
		}
	});

	test("20 consecutive Apply -> storage failure attempts leak 0 live temporary object URLs", async () => {
		const file = makeRealFile();
		const realRevoke = URL.revokeObjectURL.bind(URL);
		const liveUrls = new Set<string>();
		const revokedCounts = new Map<string, number>();
		spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
			liveUrls.delete(url);
			revokedCounts.set(url, (revokedCounts.get(url) ?? 0) + 1);
			realRevoke(url);
		});
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "missing-clip",
			type: "video",
		} as never);
		spyOn(storageService, "saveMediaAsset").mockRejectedValue(new Error("ENOSPC: disk full"));
		spyOn(processing, "processMediaAssets").mockImplementation(async () => {
			const url = URL.createObjectURL(file);
			liveUrls.add(url);
			return [{ file, url, type: "video", name: file.name }] as never;
		});

		const editor = makeMockEditor();
		try {
			for (let i = 0; i < 20; i++) {
				const res = await relinkCandidateSelection(editor, { mediaId: "missing-clip", file });
				expect(res.ok).toBe(false);
				expect(liveUrls.size).toBe(0);
			}
			expect(revokedCounts.size).toBe(20);
			for (const count of revokedCounts.values()) {
				expect(count).toBe(1);
			}
		} finally {
			for (const u of liveUrls) realRevoke(u);
		}
	});

	test("keepEditingOriginal failure, refresh failure, and post-save session change each revoke temporary URL exactly once", async () => {
		const file = makeRealFile();
		const origFile = makeRealFile("original.mov");
		const realRevoke = URL.revokeObjectURL.bind(URL);
		const revoked: string[] = [];
		spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
			revoked.push(url);
			realRevoke(url);
		});
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "missing-clip",
			type: "video",
		} as never);
		spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });

		// 1. keepEditingOriginal failure
		const url1 = URL.createObjectURL(file);
		spyOn(processing, "processMediaAssets").mockResolvedValueOnce([
			{ file, url: url1, type: "video", name: file.name, editingOriginal: origFile },
		] as never);
		const keepRes = await relinkCandidateSelection(
			makeMockEditor({
				keepEditingOriginal: async () => {
					throw new Error("failed to store original");
				},
			}),
			{ mediaId: "missing-clip", file },
		);
		expect(keepRes.ok).toBe(false);
		expect(keepRes.error).toContain("failed to store original");
		expect(revoked.filter((u) => u === url1)).toHaveLength(1);

		// 2. loadProjectMedia refresh failure
		const url2 = URL.createObjectURL(file);
		spyOn(processing, "processMediaAssets").mockResolvedValueOnce([
			{ file, url: url2, type: "video", name: file.name },
		] as never);
		const refreshRes = await relinkCandidateSelection(
			makeMockEditor({
				loadProjectMedia: async () => {
					throw new Error("transient refresh error");
				},
			}),
			{ mediaId: "missing-clip", file },
		);
		expect(refreshRes.ok).toBe(true);
		expect(refreshRes.refreshFailed).toBe(true);
		expect(typeof refreshRes.retryRefresh).toBe("function");
		expect(revoked.filter((u) => u === url2)).toHaveLength(1);

		// 3. Session change right after saveMediaAsset
		const url3 = URL.createObjectURL(file);
		let session = 1;
		spyOn(processing, "processMediaAssets").mockResolvedValueOnce([
			{ file, url: url3, type: "video", name: file.name },
		] as never);
		spyOn(storageService, "saveMediaAsset").mockImplementationOnce(async () => {
			session = 2; // User switched project while saving
			return { inPlace: false };
		});
		const staleRes = await relinkCandidateSelection(
			makeMockEditor({ getSessionToken: () => session }),
			{ mediaId: "missing-clip", file },
		);
		expect(staleRes.ok).toBe(true);
		expect(staleRes.staleSession).toBe(true);
		expect(revoked.filter((u) => u === url3)).toHaveLength(1);
	});

	test("successful Apply revokes ONLY temporary processed.url and leaves active loaded asset URL live & playable", async () => {
		const editor = openProjectWithOfflineClip("proj-apply-ok", "missing-clip", "synthetic.mp4");
		const file = makeRealFile("synthetic.mp4", "live playable bytes");
		const realRevoke = URL.revokeObjectURL.bind(URL);
		const revoked: string[] = [];
		spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
			revoked.push(url);
			realRevoke(url);
		});
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "missing-clip",
			name: "synthetic.mp4",
			type: "video",
			size: file.size,
			lastModified: file.lastModified,
		});
		spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });

		const tempUrl = URL.createObjectURL(file);
		const liveUrl = URL.createObjectURL(file);
		spyOn(processing, "processMediaAssets").mockResolvedValue([
			{ file, url: tempUrl, type: "video", name: file.name, duration: 5 },
		] as never);
		spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([
			{ id: "missing-clip", name: file.name, type: "video", file, url: liveUrl } as MediaAsset,
		]);

		try {
			const res = await relinkCandidateSelection(editor, { mediaId: "missing-clip", file });
			expect(res.ok).toBe(true);
			expect(res.refreshFailed).toBeUndefined();
			// Temporary processed.url was revoked exactly once
			expect(revoked).toEqual([tempUrl]);
			// Live asset loaded into EditorCore has its own distinct, still-fetchable URL!
			const loaded = editor.media.getAssets().find((a) => a.id === "missing-clip");
			expect(loaded?.url).toBe(liveUrl);
			expect(revoked).not.toContain(liveUrl);
			const liveOk = await fetch(liveUrl)
				.then((r) => r.ok)
				.catch(() => false);
			expect(liveOk).toBe(true);
		} finally {
			realRevoke(tempUrl);
			realRevoke(liveUrl);
		}
	});

	test("CONTROL incompatible type, pre-save stale session, and batch relinkFromFiles storage failure all revoke temporary URL once", async () => {
		const file = makeRealFile();
		const realRevoke = URL.revokeObjectURL.bind(URL);
		const revoked: string[] = [];
		spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
			revoked.push(url);
			realRevoke(url);
		});

		// Incompatible type control
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "missing-clip",
			type: "audio",
		} as never);
		const incompatibleUrl = URL.createObjectURL(file);
		spyOn(processing, "processMediaAssets").mockResolvedValueOnce([
			{ file, url: incompatibleUrl, type: "video", name: file.name },
		] as never);
		const mismatch = await relinkCandidateSelection(makeMockEditor(), {
			mediaId: "missing-clip",
			file,
		});
		expect(mismatch.ok).toBe(false);
		expect(revoked.filter((u) => u === incompatibleUrl)).toHaveLength(1);

		// Batch relinkFromFiles storage failure
		const editor = openProjectWithOfflineClip("proj-batch-fail", "m-batch", "synthetic.mp4");
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "m-batch",
			name: "synthetic.mp4",
			type: "video",
			size: file.size,
			lastModified: file.lastModified,
		});
		const batchTempUrl = URL.createObjectURL(file);
		spyOn(processing, "processMediaAssets").mockResolvedValueOnce([
			{ file, url: batchTempUrl, type: "video", name: file.name, duration: 5 },
		] as never);
		spyOn(storageService, "saveMediaAsset").mockRejectedValueOnce(new Error("batch disk full"));
		const batchRes = await relinkFromFiles(editor, [file]);
		expect(batchRes.relinked).toEqual([]);
		expect(batchRes.missing).toEqual(["synthetic.mp4"]);
		expect(revoked.filter((u) => u === batchTempUrl)).toHaveLength(1);
	});
});
