import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { toast } from "sonner";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { EditorCore } from "@/core";
import * as processing from "@/media/processing";
import type { MediaProbe } from "@/media/probe";
import type { MediaAsset } from "@/media/types";
import { relinkFromFiles } from "@/relink/offline";
import {
	formatCandidateMetadata,
	formatRelinkDuration,
	formatRelinkFileSize,
	RelinkReviewBodyContent,
} from "@/relink/relink-review-dialog";
import {
	applyRelinkCandidate,
	cancelRelinkScan,
	closeRelinkReview,
	getRelinkSessionState,
	resetRelinkSessionForTests,
	retryFailedProbes,
	selectRelinkCandidate,
	startRelinkSession,
	subscribeRelinkSession,
} from "@/relink/relink-session";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

beforeAll(async () => {
	await installOpenCutWasm();
});

afterEach(() => {
	resetRelinkSessionForTests();
	mock.restore();
	EditorCore.getInstance().project.closeProject();
});

const makeFile = (
	name: string,
	size: number,
	type: string,
	relPath: string,
	lastModified = Date.UTC(2026, 2, 15, 10, 30),
): File =>
	({
		name,
		size,
		type,
		lastModified,
		webkitRelativePath: relPath,
	}) as unknown as File;

const makeProbe = (overrides: Partial<MediaProbe> = {}): MediaProbe => ({
	container: "mov,mp4",
	duration: 15,
	hasVideo: true,
	hasAudio: true,
	codec: "h264",
	profile: "High",
	width: 1920,
	height: 1080,
	rotation: 0,
	frameRate: 25,
	vfr: false,
	bitDepth: 8,
	chroma: "420",
	alpha: false,
	pixelFormat: "yuv420p",
	primaries: null,
	transfer: null,
	matrix: null,
	range: null,
	hdr: null,
	fieldOrder: "progressive",
	timecodeStart: "01:00:00:00",
	audioTracks: [],
	make: null,
	model: null,
	opAtom: false,
	hardwareDecode: true,
	...overrides,
});

function openProjectWithOfflineClips(
	projectId: string,
	clips: Array<{ mediaId: string; name: string }>,
): EditorCore {
	const editor = EditorCore.getInstance();
	const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
	const serialized: SerializedProject = {
		metadata: {
			id: projectId,
			name: projectId,
			duration: mediaTime({ ticks: TICKS_PER_SECOND * 15 }),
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
						elements: clips.map((clip, i) => ({
							id: `el-${i + 1}`,
							type: "video",
							mediaId: clip.mediaId,
							name: clip.name,
							startTime: mediaTime({ ticks: TICKS_PER_SECOND * i * 3 }),
							duration: mediaTime({ ticks: TICKS_PER_SECOND * 3 }),
							trimStart: mediaTime({ ticks: 0 }),
							trimEnd: mediaTime({ ticks: 0 }),
							params: {},
						})) as never,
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
	editor.scenes.initializeScenes({
		scenes: project.scenes,
		currentSceneId: project.currentSceneId,
	});
	return editor;
}

describe("DATA-REVIEW-08: Persistent Relink Review dialog, progress/cancel, manual disambiguation, and Retry failed", () => {
	test("two matching ambiguous files open persistent review with relative paths + distinguishing metadata and Apply links ONLY the confirmed candidate", async () => {
		spyOn(toast, "success").mockImplementation(() => "" as never);
		const editor = openProjectWithOfflineClips("proj-ambig", [
			{ mediaId: "m-1", name: "take.mov" },
			{ mediaId: "m-2", name: "broll.mov" },
		]);

		const cardA = makeFile("take.mov", 5_242_880, "video/quicktime", "CardA/Day1/take.mov", Date.UTC(2026, 1, 10, 9, 0));
		const cardB = makeFile("take.mov", 5_242_880, "video/quicktime", "CardB/Day2/take.mov", Date.UTC(2026, 1, 11, 14, 30));
		const brollA = makeFile("broll.mov", 2_000_000, "video/quicktime", "CardA/broll.mov");
		const brollB = makeFile("broll.mov", 2_000_000, "video/quicktime", "CardB/broll.mov");

		spyOn(storageService, "loadMediaMetadata").mockImplementation(async ({ id }) => ({
			id,
			name: id === "m-1" ? "take.mov" : "broll.mov",
			type: "video",
			size: id === "m-1" ? 5_242_880 : 2_000_000,
			lastModified: 1,
			duration: 15,
			width: 1920,
			height: 1080,
			fps: 25,
		}));

		const savedAssets: Array<{ projectId: string; id: string; file: File }> = [];
		spyOn(storageService, "saveMediaAsset").mockImplementation(async ({ projectId, mediaAsset }) => {
			savedAssets.push({ projectId, id: mediaAsset.id, file: mediaAsset.file });
			return { inPlace: false };
		});
		spyOn(storageService, "loadAllMediaAssets").mockImplementation(async () =>
			savedAssets.map(
				(entry) =>
					({
						id: entry.id,
						name: entry.file.name,
						type: "video",
						file: entry.file,
					}) as MediaAsset,
			),
		);
		spyOn(processing, "processMediaAssets").mockImplementation(async ({ files }) => [
			{
				name: files[0].name,
				type: files[0].type.startsWith("audio/") ? "audio" : "video",
				file: files[0],
				duration: files[0] === cardB ? 15 : 12,
				width: files[0] === cardB ? 3840 : 1920,
				height: files[0] === cardB ? 2160 : 1080,
				fps: 25,
			} as never,
		]);

		await startRelinkSession(editor, [cardA, cardB, brollA, brollB], {
			probe: async (file) =>
				file === cardB
					? makeProbe({ duration: 15, width: 3840, height: 2160, timecodeStart: "01:05:00:00" })
					: makeProbe({ duration: 12, width: 1920, height: 1080, timecodeStart: "01:00:00:00" }),
		});

		// Must stay open in persistent review state with zero automatic writes!
		const review = getRelinkSessionState();
		expect(review.open).toBe(true);
		expect(review.phase).toBe("review");
		expect(savedAssets).toHaveLength(0);
		expect(review.reviewItems).toHaveLength(2);

		const takeItem = review.reviewItems.find((item) => item.mediaId === "m-1")!;
		expect(takeItem.status).toBe("ambiguous");
		expect(takeItem.candidates).toHaveLength(2);
		expect(takeItem.candidates.map((c) => c.relativePath)).toEqual([
			"CardA/Day1/take.mov",
			"CardB/Day2/take.mov",
		]);
		expect(takeItem.candidates[0].width).toBe(1920);
		expect(takeItem.candidates[1].width).toBe(3840);
		expect(takeItem.candidates[0].lastModified).toBe(Date.UTC(2026, 1, 10, 9, 0));
		expect(takeItem.candidates[1].lastModified).toBe(Date.UTC(2026, 1, 11, 14, 30));

		// Metadata formatting includes size, duration, dimensions, TC, and modified timestamp
		const metaText = formatCandidateMetadata(takeItem.candidates[1]).join(" | ");
		expect(metaText).toContain("5.0 MB");
		expect(metaText).toContain("15.00s");
		expect(metaText).toContain("3840×2160");
		expect(metaText).toContain("TC 01:05:00:00");
		expect(formatRelinkFileSize(1536)).toBe("1.5 KB");
		expect(formatRelinkDuration(75.5)).toBe("1:15.50");

		// Negative counterexample: applying incompatible audio file to video clip fails cleanly without saving
		const wrongAudio = makeFile("take.wav", 500, "audio/wav", "Audio/take.wav");
		expect(await applyRelinkCandidate(editor, "m-1", wrongAudio)).toBe(false);
		expect(savedAssets).toHaveLength(0);
		expect(getRelinkSessionState().errorMessage).toContain("video");
		expect(getRelinkSessionState().reviewItems).toHaveLength(2);

		// Explicit manual selection & apply for ONLY m-1 -> links CardB/Day2/take.mov, leaves m-2 pending in review
		selectRelinkCandidate("m-1", cardB);
		expect(await applyRelinkCandidate(editor, "m-1")).toBe(true);
		expect(savedAssets).toHaveLength(1);
		expect(savedAssets[0]).toMatchObject({ projectId: "proj-ambig", id: "m-1", file: cardB });
		expect(getRelinkSessionState().open).toBe(true);
		expect(getRelinkSessionState().relinkedIds).toEqual(["m-1"]);
		expect(getRelinkSessionState().reviewItems.map((i) => i.mediaId)).toEqual(["m-2"]);

		// Now resolve m-2 -> dialog finishes and closes cleanly
		selectRelinkCandidate("m-2", brollA);
		expect(await applyRelinkCandidate(editor, "m-2")).toBe(true);
		expect(savedAssets).toHaveLength(2);
		expect(savedAssets[1]).toMatchObject({ projectId: "proj-ambig", id: "m-2", file: brollA });
		expect(getRelinkSessionState().open).toBe(false);
	});

	test(">400 files scan streams live progress counters and Cancel aborts scan immediately with zero writes", async () => {
		const editor = openProjectWithOfflineClips("proj-cancel-420", [
			{ mediaId: "m-tc", name: "missing_orig.mov" },
		]);
		const files = Array.from({ length: 420 }, (_, i) =>
			makeFile(`CAM_${String(i + 1).padStart(4, "0")}.mov`, 10_000 + i, "video/quicktime", `Reel/${i + 1}.mov`),
		);

		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "m-tc",
			name: "missing_orig.mov",
			type: "video",
			size: 999_999,
			lastModified: 1,
			duration: 15,
			width: 1920,
			height: 1080,
			fps: 25,
			probe: makeProbe({ timecodeStart: "01:00:00:00", duration: 15 }),
		});
		const saveSpy = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });

		const progressSnapshots: Array<{ completed: number; total: number }> = [];
		const unsub = subscribeRelinkSession(() => {
			const s = getRelinkSessionState();
			if (s.phase === "scanning") {
				progressSnapshots.push({ completed: s.progress.completed, total: s.progress.total });
			}
		});

		let probedCount = 0;
		try {
			await startRelinkSession(editor, files, {
				concurrency: 1,
				probe: async (file) => {
					probedCount++;
					if (probedCount === 20) {
						cancelRelinkScan();
					}
					return file === files[0]
						? makeProbe({ timecodeStart: "01:00:00:00", duration: 15 })
						: makeProbe({ timecodeStart: "02:00:00:00", duration: 10 });
				},
			});
		} finally {
			unsub();
		}

		expect(probedCount).toBeLessThanOrEqual(25);
		expect(progressSnapshots.some((p) => p.completed > 0 && p.total === 420)).toBe(true);
		expect(saveSpy).not.toHaveBeenCalled();

		const afterCancel = getRelinkSessionState();
		expect(afterCancel.open).toBe(true);
		expect(afterCancel.phase).toBe("review");
		expect(afterCancel.cancelled).toBe(true);
		expect(afterCancel.relinkedIds).toEqual([]);
		expect(afterCancel.failedProbes).toEqual([]);
		expect(afterCancel.reviewItems).toHaveLength(1);
		expect(afterCancel.reviewItems[0].status).toBe("incomplete");

		// D-QA-01: SSR rendered output in cancelled state (0 relinked, 0 failedProbes) MUST render
		// data-relink-retry-failed both when partial candidates exist and when 0 candidates were found before cancel.
		const renderedPartialHtml = renderToStaticMarkup(
			<RelinkReviewBodyContent state={afterCancel} editor={editor} />,
		);
		expect(renderedPartialHtml).toContain("data-relink-retry-failed");
		expect(renderedPartialHtml).toContain("Reel/1.mov");

		const zeroCandidateCancelledState = {
			...afterCancel,
			reviewItems: afterCancel.reviewItems.map((item) => ({ ...item, candidates: [] })),
		};
		const renderedEmptyIncompleteHtml = renderToStaticMarkup(
			<RelinkReviewBodyContent state={zeroCandidateCancelledState} editor={editor} />,
		);
		expect(renderedEmptyIncompleteHtml).toContain("data-relink-retry-failed");
		expect(renderedEmptyIncompleteHtml).toContain(
			"Scan was incomplete; retry remaining files to finish searching.",
		);
		expect(renderedEmptyIncompleteHtml).not.toContain(
			"No matching file was found in the chosen folder.",
		);
		closeRelinkReview();
	});

	test("D-QA-02: AbortSignal fired mid-processMediaAssets revokes temporary blob URL, marks incomplete, and writes zero storage records", async () => {
		const editor = openProjectWithOfflineClips("proj-abort-proc", [
			{ mediaId: "m-abort", name: "take.mov" },
		]);
		const file = makeFile("take.mov", 5_000, "video/quicktime", "Card/take.mov");
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "m-abort",
			name: "take.mov",
			type: "video",
			size: 5_000,
			lastModified: 1,
			duration: 15,
		});

		const abort = new AbortController();
		const revokeSpy = spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
		const saveSpy = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		spyOn(processing, "processMediaAssets").mockImplementation(async ({ files }) => {
			abort.abort();
			return [
				{
					name: files[0].name,
					type: "video",
					file: files[0],
					duration: 15,
					width: 1920,
					height: 1080,
					fps: 25,
					url: "blob:abort-temp-url",
				} as never,
			];
		});

		const res = await relinkFromFiles(editor, [file], { signal: abort.signal });
		expect(res.cancelled).toBe(true);
		expect(res.relinked).toEqual([]);
		expect(res.incomplete).toHaveLength(1);
		expect(res.incomplete[0].mediaId).toBe("m-abort");
		expect(saveSpy).not.toHaveBeenCalled();
		expect(revokeSpy).toHaveBeenCalledWith("blob:abort-temp-url");
	});

	test("Retry failed probes reuses scoped cache without re-probing already-succeeded files (>400 files)", async () => {
		spyOn(toast, "success").mockImplementation(() => "" as never);
		const editor = openProjectWithOfflineClips("proj-retry-405", [
			{ mediaId: "m-retry", name: "renamed_missing.mov" },
		]);
		const files = Array.from({ length: 405 }, (_, i) =>
			makeFile(`CLIP_${String(i + 1).padStart(4, "0")}.mov`, 20_000 + i, "video/quicktime", `Card/${i + 1}.mov`),
		);

		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "m-retry",
			name: "renamed_missing.mov",
			type: "video",
			size: 20_404,
			lastModified: 1,
			duration: 15,
			width: 1920,
			height: 1080,
			fps: 25,
			probe: makeProbe({ timecodeStart: "01:00:00:00", duration: 15 }),
		});
		const saveSpy = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([
			{ id: "m-retry", name: files[404].name, type: "video", file: files[404] } as MediaAsset,
		]);
		spyOn(processing, "processMediaAssets").mockResolvedValue([
			{
				name: files[404].name,
				type: "video",
				file: files[404],
				duration: 15,
				width: 1920,
				height: 1080,
				fps: 25,
				probe: makeProbe({ timecodeStart: "01:00:00:00", duration: 15 }),
			} as never,
		]);

		let failOnce = true;
		let probeCalls = 0;
		const probeFn = async (file: File): Promise<MediaProbe | null> => {
			probeCalls++;
			if (file === files[200] && failOnce) {
				failOnce = false;
				throw new Error("transient probe error");
			}
			if (file === files[404]) {
				return makeProbe({ timecodeStart: "01:00:00:00", duration: 15 });
			}
			return makeProbe({ timecodeStart: "04:00:00:00", duration: 10 });
		};

		// First scan: 404 succeed, 1 fails (files[200]) -> incomplete, stays in persistent review, zero writes
		await startRelinkSession(editor, files, { probe: probeFn });
		expect(probeCalls).toBe(405);
		expect(saveSpy).not.toHaveBeenCalled();

		const afterFirst = getRelinkSessionState();
		expect(afterFirst.open).toBe(true);
		expect(afterFirst.phase).toBe("review");
		expect(afterFirst.failedProbes).toEqual([files[200]]);
		expect(afterFirst.reviewItems[0].status).toBe("incomplete");

		// Retry failed: ONLY the 1 failed file is probed again (404 cached probes reused!) -> resolves uniquely!
		probeCalls = 0;
		await retryFailedProbes(editor);
		expect(probeCalls).toBe(1);
		expect(saveSpy).toHaveBeenCalledTimes(1);
		expect(saveSpy.mock.calls[0][0].mediaAsset.file).toBe(files[404]);
		expect(getRelinkSessionState().open).toBe(false);
	});

	test("switching active project mid-scan or mid-apply closes review session and never mutates the new project", async () => {
		const editor = openProjectWithOfflineClips("proj-A-session", [
			{ mediaId: "m-a", name: "take.mov" },
		]);
		const fileA = makeFile("take.mov", 5000, "video/quicktime", "CardA/take.mov");
		const fileB = makeFile("take.mov", 5000, "video/quicktime", "CardB/take.mov");

		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "m-a",
			name: "take.mov",
			type: "video",
			size: 5000,
			lastModified: 1,
			duration: 15,
			width: 1920,
			height: 1080,
			fps: 25,
		});
		const probeGate = Promise.withResolvers<MediaProbe | null>();
		const scanPromise = startRelinkSession(editor, [fileA, fileB], {
			probe: () => probeGate.promise,
		});
		await new Promise((r) => setTimeout(r, 5));
		expect(getRelinkSessionState().open).toBe(true);
		expect(getRelinkSessionState().projectId).toBe("proj-A-session");

		// Switch to Project B while scan is pending
		openProjectWithOfflineClips("proj-B-session", []);
		probeGate.resolve(makeProbe());
		await scanPromise;

		expect(getRelinkSessionState().open).toBe(false);
		expect(editor.project.getActive().metadata.id).toBe("proj-B-session");
		expect(editor.media.getAssets()).toEqual([]);
	});

	test("UI wiring mounts RelinkReviewDialog in EditorProvider and pickFolderAndRelink drives startRelinkSession", () => {
		const providerSrc = fs.readFileSync(
			path.resolve(import.meta.dir, "../../components/providers/editor-provider.tsx"),
			"utf8",
		);
		expect(providerSrc).toContain("RelinkReviewDialog");

		const offlineSrc = fs.readFileSync(
			path.resolve(import.meta.dir, "../offline.ts"),
			"utf8",
		);
		expect(offlineSrc).toContain("startRelinkSession(editor, files)");
		expect(offlineSrc).not.toContain("relinkAndSay");

		const dialogSrc = fs.readFileSync(
			path.resolve(import.meta.dir, "../relink-review-dialog.tsx"),
			"utf8",
		);
		expect(dialogSrc).toContain("data-relink-review-dialog");
		expect(dialogSrc).toContain("data-relink-cancel");
		expect(dialogSrc).toContain("data-relink-retry-failed");
		expect(dialogSrc).toContain("data-relink-apply");
		expect(dialogSrc).toContain("cancelRelinkScan");
		expect(dialogSrc).toContain("retryFailedProbes");
		expect(dialogSrc).toContain("applyRelinkCandidate");
	});
});

test("Cancel releases review and Retry immediately even while a probe never answers", async () => {
	const editor = openProjectWithOfflineClips("proj-stalled-probe", [{ mediaId: "missing-id", name: "offline-camera.mov" }]);
	const files = [
		makeFile("other-name-a.mov", 123, "video/quicktime", "A/other-name-a.mov"),
		makeFile("other-name-b.mov", 456, "video/quicktime", "B/other-name-b.mov"),
	];
	spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
		id: "missing-id", name: "offline-camera.mov", type: "video", size: 999,
		lastModified: 1, duration: 15, width: 1920, height: 1080, fps: 25,
		probe: makeProbe({ timecodeStart: "01:00:00:00", duration: 15 }),
	});
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const entered = Promise.withResolvers<void>();
	const late = Promise.withResolvers<MediaProbe | null>();
	const scanning = startRelinkSession(editor, files, {
		concurrency: 1,
		probe: async () => { entered.resolve(); return late.promise; },
	});
	await entered.promise;
	cancelRelinkScan();
	const stopped = await Promise.race([
		scanning.then(() => "review"),
		new Promise<string>(resolve => setTimeout(() => resolve("still waiting for the probe"), 80)),
	]);
	// On the broken build release the fake IO before failing the assertion.
	if (stopped !== "review") { late.resolve(null); await scanning; }
	expect(stopped).toBe("review");
	expect(getRelinkSessionState().phase).toBe("review");
	expect(getRelinkSessionState().cancelled).toBe(true);
	expect(save).not.toHaveBeenCalled();

	let retries = 0;
	await retryFailedProbes(editor, {
		concurrency: 1,
		probe: async () => { retries++; return makeProbe({ timecodeStart: "01:00:00:00", duration: 15 }); },
	});
	expect(retries).toBe(2);
	expect(getRelinkSessionState().reviewItems[0].status).toBe("ambiguous");
	const retryResult = getRelinkSessionState();
	// A reply from the already-cancelled scan must not update the new review or write anything.
	late.resolve(makeProbe({ timecodeStart: "99:00:00:00", duration: 1 }));
	await new Promise(resolve => setTimeout(resolve, 0));
	expect(getRelinkSessionState()).toBe(retryResult);
	expect(save).not.toHaveBeenCalled();
});
