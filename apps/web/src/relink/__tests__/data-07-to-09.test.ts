import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { EditorCore } from "@/core";
import * as processing from "@/media/processing";
import * as mediaProbe from "@/media/probe";
import type { MediaProbe } from "@/media/probe";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

let offline: typeof import("@/relink/offline");

beforeAll(async () => {
	await installOpenCutWasm();
	offline = await import("@/relink/offline");
});

afterEach(() => {
	mock.restore();
	EditorCore.getInstance().project.closeProject();
});

const f = (name: string, size = 100, type = "", relPath?: string): File => {
	const file = { name, size, type, webkitRelativePath: relPath ?? name } as unknown as File;
	return file;
};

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

function openProjectWithOfflineClip(projectId: string, mediaId: string, clipName = "take.mov") {
	const editor = EditorCore.getInstance();
	const now = new Date("2026-01-01T00:00:00.000Z");
	const serialized: SerializedProject = {
		metadata: { id: projectId, name: projectId, duration: mediaTime({ ticks: TICKS_PER_SECOND * 15 }), createdAt: now.toISOString(), updatedAt: now.toISOString() },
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
				createdAt: now.toISOString(),
				updatedAt: now.toISOString(),
				bookmarks: [],
				tracks: {
					main: {
						id: "main",
						name: "Main",
						type: "video",
						muted: false,
						hidden: false,
						elements: [
							{ id: "cut-1", type: "video", mediaId, name: clipName, startTime: mediaTime({ ticks: 0 }), duration: mediaTime({ ticks: TICKS_PER_SECOND * 3 }), trimStart: mediaTime({ ticks: 0 }), trimEnd: mediaTime({ ticks: 0 }), params: {} } as never,
							{ id: "cut-2", type: "video", mediaId, name: clipName, startTime: mediaTime({ ticks: TICKS_PER_SECOND * 3 }), duration: mediaTime({ ticks: TICKS_PER_SECOND * 4 }), trimStart: mediaTime({ ticks: TICKS_PER_SECOND * 5 }), trimEnd: mediaTime({ ticks: 0 }), params: {} } as never,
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

describe("DATA-07: refuse weak/conflicting name or stem auto-relinks", () => {
	test("WAV with same stem never replaces missing video; conflicting size same-name file is refused", () => {
		const wavOnly = [f("take.wav", 500, "audio/wav")];
		expect(offline.pickRelinkFile(wavOnly, { name: "take.mp4", size: 5000, type: "video" })).toBeNull();
		expect(offline.pickRelinkFile(wavOnly, { name: "take.mov", size: 5000, type: "video" })).toBeNull();

		// Same name with known size mismatch must not auto-select
		const wrongSize = [f("take.mov", 9999, "video/quicktime")];
		expect(offline.pickRelinkFile(wrongSize, { name: "take.mov", size: 5000, type: "video" })).toBeNull();

		// Two camera cards with identically named clips in either order: ambiguous -> null
		const cardA = f("take.mov", 5000, "video/quicktime", "CardA/take.mov");
		const cardB = f("take.mov", 5000, "video/quicktime", "CardB/take.mov");
		expect(offline.pickRelinkFile([cardA, cardB], { name: "take.mov", size: 5000, type: "video" })).toBeNull();
		expect(offline.pickRelinkFile([cardB, cardA], { name: "take.mov", size: 5000, type: "video" })).toBeNull();

		// Valid MKV original previously converted on import to MP4
		const mkv = f("take.mkv", 8000, "video/x-matroska");
		expect(offline.pickRelinkFile([f("take.wav", 500, "audio/wav"), mkv], { name: "take.mp4", size: 3000, type: "video" })).toBe(mkv);
	});

	test("missing media metadata: Relink cannot put a same-stem sound under an offline picture, even after manual selection", async () => {
		const editor = openProjectWithOfflineClip("proj-missing-meta", "lost-visual", "take.mov");
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue(null);
		const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		spyOn(editor.media, "loadProjectMedia").mockResolvedValue(undefined);
		const wrong = new File(["synthetic"], "take.wav", { type: "audio/wav" });
		const decode = spyOn(processing, "processMediaAssets").mockResolvedValue([
			{ file: wrong, name: wrong.name, type: "audio", duration: 15 },
		] as never);
		const scan = await offline.relinkFromFiles(editor, [wrong], {});
		expect(scan.relinked).toEqual([]);
		expect(decode).not.toHaveBeenCalled();
		const picked = await offline.relinkCandidateSelection(editor, { mediaId: "lost-visual", file: wrong });
		expect(picked.ok).toBe(false);
		expect(save).not.toHaveBeenCalled();
		const good = new File(["fixture"], "take.mkv", { type: "video/x-matroska" });
		decode.mockResolvedValue([{ file: good, name: good.name, type: "video", duration: 15 }] as never);
		expect((await offline.relinkFromFiles(editor, [good], {})).relinked).toEqual(["lost-visual"]);
		expect(save).toHaveBeenCalledTimes(1);
	});

	test("relinkFromFiles rejects wrong-duration same-name candidate and writes zero media records", async () => {
		const editor = openProjectWithOfflineClip("proj-relink-7", "m-take", "take.mov");
		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "m-take",
			name: "take.mov",
			type: "video",
			size: 5000,
			lastModified: 1,
			duration: 15,
			width: 1920,
			height: 1080,
			fps: 25,
		});
		const saveSpy = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		const processSpy = spyOn(processing, "processMediaAssets").mockResolvedValue([
			{
				name: "take.mov",
				type: "video",
				file: f("take.mov", 5000, "video/quicktime"),
				duration: 9.0, // Wrong duration! (expected 15s)
				width: 1920,
				height: 1080,
				fps: 25,
			} as never,
		]);

		const res = await offline.relinkFromFiles(editor, [f("take.mov", 5000, "video/quicktime")]);
		expect(res.relinked).toEqual([]);
		expect(res.ambiguous).toHaveLength(1);
		expect(res.ambiguous[0].reason).toContain("Duration mismatch");
		expect(saveSpy).not.toHaveBeenCalled();
		expect(processSpy).toHaveBeenCalledTimes(1);
	});
});

describe("DATA-08: prove timecode uniqueness across entire relink selection (>400 files)", () => {
	test("401 files with duplicates at #1 and #401 returns ambiguous in both orders; unique #401 succeeds; failed probe returns incomplete", async () => {
		const files: File[] = Array.from({ length: 401 }, (_, i) => f(`CAM_${String(i + 1).padStart(4, "0")}.mov`, 1000 + i, "video/quicktime"));
		const want = { mediaId: "m-1", name: "missing.mov", timecodeStart: "01:00:00:00", duration: 15, frameRate: 25, type: "video" as const };

		const probeDup = async (file: File): Promise<MediaProbe | null> => {
			if (file === files[0] || file === files[400]) {
				return makeProbe({ timecodeStart: "01:00:00:00", duration: 15 });
			}
			return makeProbe({ timecodeStart: "02:00:00:00", duration: 10 });
		};

		// Forward order: #1 and #401 duplicate -> ambiguous (NOT auto-selected!)
		const scanFwd = await offline.probeFolderCandidates(files, { probe: probeDup });
		expect(scanFwd.probed).toHaveLength(401);
		const dupFwd = offline.classifyRelinkByTimecode(scanFwd, want);
		expect(dupFwd.status).toBe("ambiguous");
		expect(dupFwd.match).toBeNull();
		expect(dupFwd.candidates).toHaveLength(2);

		// Reversed order -> also ambiguous
		const scanRev = await offline.probeFolderCandidates([...files].reverse(), { probe: probeDup });
		const dupRev = offline.classifyRelinkByTimecode(scanRev, want);
		expect(dupRev.status).toBe("ambiguous");
		expect(dupRev.match).toBeNull();

		// Unique candidate only at position #401 -> found after all 401 probes!
		const cache = new WeakMap<File, MediaProbe>();
		let probeCalls = 0;
		const probeOnlyLast = async (file: File): Promise<MediaProbe | null> => {
			probeCalls++;
			if (file === files[400]) return makeProbe({ timecodeStart: "01:00:00:00", duration: 15 });
			return makeProbe({ timecodeStart: "03:00:00:00", duration: 10 });
		};
		const scanUnique = await offline.probeFolderCandidates(files, { probe: probeOnlyLast, probeCache: cache });
		expect(probeCalls).toBe(401);
		const uniqueRes = offline.classifyRelinkByTimecode(scanUnique, want);
		expect(uniqueRes.status).toBe("unique");
		expect(uniqueRes.match).toBe(files[400]);

		// Force one probe to fail -> incomplete status, zero automatic replacement; retrying only probes the failed file!
		const failedCache = new WeakMap<File, MediaProbe>();
		let failOnce = true;
		let retryCalls = 0;
		const probeWithFailure = async (file: File): Promise<MediaProbe | null> => {
			retryCalls++;
			if (file === files[200] && failOnce) {
				failOnce = false;
				throw new Error("transient ffprobe error");
			}
			if (file === files[400]) return makeProbe({ timecodeStart: "01:00:00:00", duration: 15 });
			return makeProbe({ timecodeStart: "03:00:00:00", duration: 10 });
		};
		const scanInc = await offline.probeFolderCandidates(files, { probe: probeWithFailure, probeCache: failedCache });
		expect(scanInc.failedProbes).toEqual([files[200]]);
		const incRes = offline.classifyRelinkByTimecode(scanInc, want);
		expect(incRes.status).toBe("incomplete");
		expect(incRes.match).toBeNull();

		// Retry with same probeCache -> only the 1 failed file is probed again!
		retryCalls = 0;
		const scanRetry = await offline.probeFolderCandidates(files, { probe: probeWithFailure, probeCache: failedCache });
		expect(retryCalls).toBe(1);
		const retryRes = offline.classifyRelinkByTimecode(scanRetry, want);
		expect(retryRes.status).toBe("unique");
		expect(retryRes.match).toBe(files[400]);

		// Cancelling mid-scan produces incomplete status and zero auto-match
		const abort = new AbortController();
		let seen = 0;
		const scanCancelled = await offline.probeFolderCandidates(files, {
			signal: abort.signal,
			concurrency: 1,
			probe: async (file) => {
				seen++;
				if (seen === 10) abort.abort();
				return file === files[0] ? makeProbe({ timecodeStart: "01:00:00:00", duration: 15 }) : makeProbe({ timecodeStart: "04:00:00:00", duration: 10 });
			},
		});
		expect(scanCancelled.cancelled).toBe(true);
		const cancelRes = offline.classifyRelinkByTimecode(scanCancelled, want);
		expect(cancelRes.status).toBe("incomplete");
		expect(cancelRes.match).toBeNull();
	});
});

describe("DATA-09: bind asynchronous relink refreshes to an editor session", () => {
	test("stale relink refresh from Project A cannot overwrite Project B or a reopened Project A session", async () => {
		const editor = openProjectWithOfflineClip("proj-A", "m-a", "take.mov");
		const assetAFile = f("take.mov", 5000, "video/quicktime");
		const assetB: MediaAsset = { id: "m-b", name: "b.mov", type: "video", file: f("b.mov", 200, "video/quicktime"), url: "blob:b" };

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
		spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		spyOn(processing, "processMediaAssets").mockResolvedValue([
			{ name: "take.mov", type: "video", file: assetAFile, duration: 15, width: 1920, height: 1080, fps: 25 } as never,
		]);

		const deferredLoadA = Promise.withResolvers<MediaAsset[]>();
		const loadAllSpy = spyOn(storageService, "loadAllMediaAssets").mockImplementation(async ({ projectId }) => {
			if (projectId === "proj-A") return deferredLoadA.promise;
			return [assetB];
		});
		const revokeSpy = spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

		// Start relink in Project A -> pauses on Project A's loadAllMediaAssets
		const relinkPromise = offline.relinkFromFiles(editor, [assetAFile]);
		await new Promise((r) => setTimeout(r, 10));

		// User switches to Project B and completes B's media load first
		openProjectWithOfflineClip("proj-B", "m-other", "other.mov");
		await editor.media.loadProjectMedia({ projectId: "proj-B" });
		expect(editor.media.getAssets().map((a) => a.id)).toEqual(["m-b"]);

		// Now resolve stale Project A media read
		deferredLoadA.resolve([
			{ id: "m-a", name: "take.mov", type: "video", file: assetAFile, url: "blob:stale-a" },
		]);
		const relinkRes = await relinkPromise;
		expect(relinkRes.relinked).toEqual(["m-a"]);
		expect(relinkRes.staleSession).toBe(true);

		// Project B's active assets and loading indicator remain completely untouched, and stale blob URL was revoked!
		expect(editor.media.getAssets().map((a) => a.id)).toEqual(["m-b"]);
		expect(editor.media.isLoadingMedia()).toBe(false);
		expect(revokeSpy).toHaveBeenCalledWith("blob:stale-a");

		// A -> B -> A reopen: later session token wins even when project IDs agree!
		loadAllSpy.mockRestore();
		const oldLoadStarted = Promise.withResolvers<void>();
		const deferredOldA = Promise.withResolvers<MediaAsset[]>();
		let aCalls = 0;
		spyOn(storageService, "loadAllMediaAssets").mockImplementation(async () => {
			aCalls++;
			if (aCalls === 1) {
				oldLoadStarted.resolve();
				return deferredOldA.promise;
			}
			return [{ id: "m-a-new", name: "new.mov", type: "video", file: assetAFile, url: "blob:new-a" }];
		});
		openProjectWithOfflineClip("proj-A", "m-a", "take.mov");
		const oldLoad = editor.media.loadProjectMedia({ projectId: "proj-A" });
		await oldLoadStarted.promise;
		// Reopen A (new session token) while old load is still in flight
		openProjectWithOfflineClip("proj-A", "m-a", "take.mov");
		await editor.media.loadProjectMedia({ projectId: "proj-A" });
		expect(editor.media.getAssets().map((a) => a.id)).toEqual(["m-a-new"]);

		deferredOldA.resolve([{ id: "m-a-old", name: "old.mov", type: "video", file: assetAFile, url: "blob:old-a" }]);
		await oldLoad;
		expect(editor.media.getAssets().map((a) => a.id)).toEqual(["m-a-new"]);
		expect(revokeSpy).toHaveBeenCalledWith("blob:old-a");
	});

	test("refresh failure after successful relink write reports partial outcome and retryRefresh does not repeat storage write", async () => {
		const editor = openProjectWithOfflineClip("proj-partial", "m-p", "take.mov");
		const assetFile = f("take.mov", 5000, "video/quicktime");

		spyOn(storageService, "loadMediaMetadata").mockResolvedValue({
			id: "m-p",
			name: "take.mov",
			type: "video",
			size: 5000,
			lastModified: 1,
			duration: 15,
			width: 1920,
			height: 1080,
			fps: 25,
		});
		const saveSpy = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		spyOn(processing, "processMediaAssets").mockResolvedValue([
			{ name: "take.mov", type: "video", file: assetFile, duration: 15, width: 1920, height: 1080, fps: 25 } as never,
		]);
		const loadSpy = spyOn(storageService, "loadAllMediaAssets")
			.mockRejectedValueOnce(new Error("transient read failure"))
			.mockResolvedValueOnce([{ id: "m-p", name: "take.mov", type: "video", file: assetFile, url: "blob:ok" }]);

		const res = await offline.relinkFromFiles(editor, [assetFile]);
		expect(res.relinked).toEqual(["m-p"]);
		expect(res.refreshFailed).toBe(true);
		expect(typeof res.retryRefresh).toBe("function");
		expect(saveSpy).toHaveBeenCalledTimes(1);
		expect(loadSpy).toHaveBeenCalledTimes(1);

		// Scoped retry refreshes media WITHOUT re-writing storage!
		const retried = await res.retryRefresh!();
		expect(retried).toBe(true);
		expect(saveSpy).toHaveBeenCalledTimes(1);
		expect(loadSpy).toHaveBeenCalledTimes(2);
		expect(editor.media.getAssets().map((a) => a.id)).toEqual(["m-p"]);
	});
});


test("folder scan forwards cancellation to the actual media probe and discards late responses", async () => {
	const file = f("stalled.mov", 123, "video/quicktime");
	const entered = Promise.withResolvers<void>();
	const late = Promise.withResolvers<MediaProbe | null>();
	const callSignals: Array<AbortSignal | undefined> = [];
	spyOn(mediaProbe, "probeMedia").mockImplementation(async (_file, opts) => {
		callSignals.push(opts?.signal);
		entered.resolve();
		return late.promise;
	});
	const cancellation = new AbortController();
	const cache = new WeakMap<File, MediaProbe>();
	const scanning = offline.probeFolderCandidates([file], { signal: cancellation.signal, probeCache: cache });
	await entered.promise;
	cancellation.abort();
	const forwarded = callSignals[0];
	const result = await Promise.race([scanning, new Promise<null>(resolve => setTimeout(() => resolve(null), 80))]);
	if (!result) { late.resolve(null); await scanning; }
	expect(forwarded).toBe(cancellation.signal);
	expect(forwarded?.aborted).toBe(true);
	expect(result?.cancelled).toBe(true);
	expect(result?.failedProbes).toEqual([]);
	late.resolve(makeProbe());
	await new Promise(resolve => setTimeout(resolve, 0));
	expect(cache.has(file)).toBe(false);
	expect(result?.probed).toEqual([]);
});

test.each(["manual", "folder"] as const)("%s Relink refuses a shorter decoded source that cannot cover the existing trimmed cut", async method => {
 const editor = openProjectWithOfflineClip("project-used-range-" + method, "lost", "take.mov");
 // The second cut uses seconds 5 through 9. No metadata is available to
 // perform the previous full-file duration check; the edit itself is proof.
 spyOn(storageService, "loadMediaMetadata").mockResolvedValue(null);
 const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
 spyOn(editor.media, "loadProjectMedia").mockResolvedValue(undefined);
 const file = f("take.mov", 500, "video/quicktime");
 const decode = spyOn(processing, "processMediaAssets").mockResolvedValue([
  { file, name: file.name, type: "video", duration: 4 },
 ] as never);
 if (method === "manual") {
  const result = await offline.relinkCandidateSelection(editor, { mediaId: "lost", file });
  expect(result.ok).toBe(false);
  expect(result.error).toContain("9.0");
 } else {
  const result = await offline.relinkFromFiles(editor, [file]);
  expect(result.relinked).toEqual([]);
  expect(result.ambiguous[0]?.reason).toContain("9.0");
 }
 expect(save).not.toHaveBeenCalled();
 // Exact source endpoint is legal, even if old file was longer.
 decode.mockResolvedValue([{ file, name: file.name, type: "video", duration: 9 }] as never);
 if (method === "manual") expect((await offline.relinkCandidateSelection(editor, { mediaId: "lost", file })).ok).toBe(true);
 else expect((await offline.relinkFromFiles(editor, [file])).relinked).toEqual(["lost"]);
 expect(save).toHaveBeenCalledTimes(1);
});

test("manual Relink preserves a reversed derivative's speed ramp and actual exact source range, allowing a safe shorter unused tail", async () => {
 const editor = openProjectWithOfflineClip("project-ramp-range", "reverse-copy", "take.mov");
 const scene = editor.scenes.getActiveScene();
 const second = scene.tracks.main.elements[1];
 if (second.type !== "video") throw Error("expected video");
 const curve = { preset: "custom" as const, points: [{ x: 0, y: 1.25 }, { x: 1, y: 3 }] };
 const { getCurveTable } = await import("@/retime/curve");
 const speed = getCurveTable(curve).rate;
 second.retime = { rate: speed, mode: "curve", curve };
 second.duration = mediaTime({ ticks: Math.round(8 * TICKS_PER_SECOND / speed) });
 second.reversed = { mediaId: "camera-original", a: 10, b: 30 };
 // 5s source trim + 8s covered by the varying-speed ramp = 13s of the reversed file.
 // Old metadata refers to 20s, but the unused final 7 seconds need not be present.
 spyOn(storageService, "loadMediaMetadata").mockResolvedValue({ id:"reverse-copy", name:"take.mov", type:"video", size:500, lastModified:1, duration:20 });
 const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace:false });
 spyOn(editor.media, "loadProjectMedia").mockResolvedValue(undefined);
 const file = f("alternate.mov", 601, "video/quicktime");
 const decode = spyOn(processing,"processMediaAssets").mockResolvedValue([{file,name:file.name,type:"video",duration:12.8}] as never);
 const short = await offline.relinkCandidateSelection(editor,{mediaId:"reverse-copy",file});
 expect(short.ok).toBe(false);
 expect(short.error).toContain("13.0");
 expect(save).not.toHaveBeenCalled();
 decode.mockResolvedValue([{file,name:file.name,type:"video",duration:13}] as never);
 expect((await offline.relinkCandidateSelection(editor,{mediaId:"reverse-copy",file})).ok).toBe(true);
 expect(save).toHaveBeenCalledTimes(1);
 expect(second.reversed).toEqual({mediaId:"camera-original",a:10,b:30});
 expect(second.retime?.curve?.points).toEqual([{x:0,y:1.25},{x:1,y:3}]);
});
