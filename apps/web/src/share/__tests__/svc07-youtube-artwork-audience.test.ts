import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { lateBody } from "../late";
import { prepareYouTubeFrameArtwork } from "../client";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc07-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = { title: "YouTube Artwork", description: "Explicit artwork and audience", hashtags: "#shorts" };
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03, 0xff, 0xd9]);

let server: http.Server;
let baseUrl: string;
let rejectCoverUpload = false;
let videoUploads = 0;
let coverUploads = 0;
const createdPosts: Array<Record<string, unknown>> = [];

let runner: typeof import("../server/late-posts");
let store: typeof import("../server/store");
let smmServer: typeof import("../server/smm");

function stageVideo(bytes = 2048) {
	const id = crypto.randomUUID();
	const dir = path.join(store.shareDir(), "videos");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, `${id}.mp4`), crypto.randomBytes(bytes));
	return id;
}

async function waitForSettled(id: string, timeout = 5000) {
	const end = Date.now() + timeout;
	while (Date.now() < end) {
		const row = store.readPosts().find((p) => p.id === id);
		if (row && row.state !== "uploading") return row;
		await sleep(15);
	}
	return store.readPosts().find((p) => p.id === id);
}

beforeAll(async () => {
	server = http.createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const c of req) chunks.push(Buffer.from(c));
		const raw = Buffer.concat(chunks);
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const [, host, ...rest] = url.pathname.split("/");
		const route = `/${rest.join("/")}`;

		if (host === "bucket.local" && req.method === "PUT") {
			if (route.includes("cover.jpg")) {
				coverUploads++;
				if (rejectCoverUpload) {
					res.writeHead(403, { "Content-Type": "application/json" });
					return res.end(JSON.stringify({ error: "Cover storage rejected JPEG" }));
				}
			} else {
				videoUploads++;
			}
			res.writeHead(200);
			return res.end();
		}
		if (host === "zernio.com" && route === "/api/v1/media/presign" && req.method === "POST") {
			const ask = JSON.parse(raw.toString("utf8")) as { filename?: string };
			const key = `temp/${crypto.randomUUID()}_${ask.filename ?? "file"}`;
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(JSON.stringify({ uploadUrl: `https://bucket.local/${key}`, publicUrl: `https://media.zernio.com/${key}` }));
		}
		if (host === "zernio.com" && route === "/api/v1/posts" && req.method === "POST") {
			const body = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
			createdPosts.push(body);
			res.writeHead(201, { "Content-Type": "application/json" });
			return res.end(
				JSON.stringify({
					post: {
						_id: `yt-${createdPosts.length}`,
						status: "published",
						platforms: [{ platform: "youtube", status: "published", platformPostUrl: "https://youtube.com/shorts/abc" }],
					},
				}),
			);
		}
		res.writeHead(404, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ error: "Not found" }));
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const addr = server.address() as { port: number };
	baseUrl = `http://127.0.0.1:${addr.port}`;

	Object.assign(process.env, {
		STUDIO_TEST: "1",
		STUDIO_FAKE_NET: baseUrl,
		STUDIO_TEST_LATE_KEY: "sk_test_svc07_key_1234567890",
		LIPSYNC_HOME: home,
		STUDIO_FAKE_TIMEOUT: "10",
	});
	store = await import("../server/store");
	runner = await import("../server/late-posts");
	smmServer = await import("../server/smm");
});

afterEach(() => {
	rejectCoverUpload = false;
	videoUploads = 0;
	coverUploads = 0;
	createdPosts.length = 0;
	runner.resetLateRuntimeForTest();
	fs.rmSync(store.shareDir(), { recursive: true, force: true });
});

afterAll(async () => {
	await new Promise<void>((r) => server?.close(() => r()));
	fs.rmSync(home, { recursive: true, force: true });
});

describe("SVC-07: Honor selected YouTube artwork and audience metadata", () => {
	test("explicit madeForKids audience is required (never silently hardcoded) and kept distinct from visibility", () => {
		expect(() =>
			runner.createLate({
				video: stageVideo(),
				project: "No Audience",
				targets: [{ platform: "youtube", accountId: "yt-1" }],
				text,
				privacy: "unlisted",
				intent: { kind: "now" },
			}),
		).toThrow(/audience/i);

		const kidsBody = lateBody(
			{
				platform: "youtube",
				accountId: "yt-1",
				title: "Kids clip",
				caption: "c",
				tags: [],
				privacy: "private",
				madeForKids: true,
			},
			"https://media.zernio.com/v.mp4",
			{ kind: "now" },
		);
		expect((kidsBody.platforms as Array<{ platformSpecificData: Record<string, unknown> }>)[0].platformSpecificData).toEqual({
			title: "Kids clip",
			visibility: "private",
			madeForKids: true,
		});

		// Custom artwork without uploaded thumbnail URL throws in adapter as defense-in-depth
		expect(() =>
			lateBody(
				{
					platform: "youtube",
					accountId: "yt-1",
					title: "Missing thumb",
					caption: "c",
					tags: [],
					privacy: "public",
					madeForKids: false,
					artwork: { kind: "custom", coverImage: crypto.randomUUID() },
				},
				"https://media.zernio.com/v.mp4",
				{ kind: "now" },
			),
		).toThrow(/cover thumbnail/i);
	});

	test("missing, corrupt/inaccessible, and rejected custom JPEG covers pause target with ZERO create requests", async () => {
		// 1) Missing cover file ID
		const missingCoverId = crypto.randomUUID();
		const [rowMissing] = runner.createLate({
			video: stageVideo(),
			project: "Missing cover",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: false,
					extra: { artwork: { kind: "custom", coverImage: missingCoverId }, coverImage: missingCoverId },
				},
			],
			text,
			intent: { kind: "now" },
		});
		const pausedMissing = await waitForSettled(rowMissing.id);
		expect(pausedMissing?.state).toBe("paused");
		expect(pausedMissing?.pauseReason).toBe("cover_failed");
		expect(createdPosts.length).toBe(0);

		// 2) Corrupt (non-JPEG bytes) local cover file
		const corruptCoverId = crypto.randomUUID();
		const coversDir = path.join(store.shareDir(), "covers");
		fs.mkdirSync(coversDir, { recursive: true });
		fs.writeFileSync(path.join(coversDir, `${corruptCoverId}.jpg`), Buffer.from("not-a-jpeg"));
		const [rowCorrupt] = runner.createLate({
			video: stageVideo(),
			project: "Corrupt cover",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: true,
					extra: { artwork: { kind: "custom", coverImage: corruptCoverId }, coverImage: corruptCoverId },
				},
			],
			text,
			intent: { kind: "now" },
		});
		const pausedCorrupt = await waitForSettled(rowCorrupt.id);
		expect(pausedCorrupt?.state).toBe("paused");
		expect(pausedCorrupt?.pauseReason).toBe("cover_failed");
		expect(createdPosts.length).toBe(0);

		// 3) Rejected JPEG upload by provider storage
		const savedCover = await smmServer.saveCoverWithChecksum(VALID_JPEG.buffer.slice(VALID_JPEG.byteOffset, VALID_JPEG.byteOffset + VALID_JPEG.byteLength));
		rejectCoverUpload = true;
		videoUploads = 0;
		const [rowRejected] = runner.createLate({
			video: stageVideo(),
			project: "Rejected cover upload",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: true,
					extra: {
						artwork: { kind: "custom", coverImage: savedCover.id, checksum: savedCover.checksum },
						coverImage: savedCover.id,
					},
				},
			],
			text,
			privacy: "unlisted",
			intent: { kind: "now" },
		});
		const pausedRejected = await waitForSettled(rowRejected.id);
		expect(pausedRejected?.state).toBe("paused");
		expect(pausedRejected?.pauseReason).toBe("cover_failed");
		expect(videoUploads).toBe(1);
		expect(coverUploads).toBe(1);
		expect(createdPosts.length).toBe(0);

		// 4) Retry cover once provider accepts JPEG -> reuses retained video upload (videoUploads stays 1!) and includes thumbnail + madeForKids:true
		rejectCoverUpload = false;
		await runner.retryCoverLate(rowRejected.id);
		const doneWithCover = await waitForSettled(rowRejected.id);
		expect(doneWithCover?.state).toBe("done");
		expect(videoUploads).toBe(1);
		expect(coverUploads).toBe(2);
		expect(createdPosts.length).toBe(1);
		const mediaItem = (createdPosts[0].mediaItems as Array<Record<string, unknown>>)[0];
		expect(String(mediaItem.thumbnail)).toMatch(/^https:\/\/media\.zernio\.com\/.*cover\.jpg$/);
		const ytData = (createdPosts[0].platforms as Array<{ platformSpecificData: Record<string, unknown> }>)[0].platformSpecificData;
		expect(ytData.madeForKids).toBe(true);
		expect(ytData.visibility).toBe("unlisted");
	});

	test("Continue without cover requires explicit confirmation, reuses retained video, and sends zero thumbnail while Instagram/TikTok frame offsets stay independent", async () => {
		const savedCover = await smmServer.saveCoverWithChecksum(VALID_JPEG.buffer.slice(VALID_JPEG.byteOffset, VALID_JPEG.byteOffset + VALID_JPEG.byteLength));
		rejectCoverUpload = true;
		const [row] = runner.createLate({
			video: stageVideo(),
			project: "Continue without cover",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: false,
					extra: { artwork: { kind: "custom", coverImage: savedCover.id }, coverImage: savedCover.id },
				},
			],
			text,
			intent: { kind: "now" },
		});
		const paused = await waitForSettled(row.id);
		expect(paused?.state).toBe("paused");
		expect(paused?.pauseReason).toBe("cover_failed");
		expect(createdPosts.length).toBe(0);

		// Refuses without explicit confirmation
		await expect(runner.continueWithoutCoverLate(row.id, false)).rejects.toThrow(/Explicit confirmation/i);
		expect(createdPosts.length).toBe(0);

		// Explicit confirmation proceeds without thumbnail and without re-uploading video
		await runner.continueWithoutCoverLate(row.id, true);
		const done = await waitForSettled(row.id);
		expect(done?.state).toBe("done");
		expect(videoUploads).toBe(1);
		expect(createdPosts.length).toBe(1);
		expect((createdPosts[0].mediaItems as Array<Record<string, unknown>>)[0].thumbnail).toBeUndefined();

		// Instagram thumbOffset stays independent of YouTube artwork
		const igBody = lateBody(
			{
				platform: "instagram",
				accountId: "ig-1",
				title: "",
				caption: "reel",
				tags: [],
				privacy: "public",
				extra: { coverMs: 2500 },
			},
			"https://media.zernio.com/v.mp4",
			{ kind: "now" },
		);
		expect((igBody.platforms as Array<{ platformSpecificData: Record<string, unknown> }>)[0].platformSpecificData).toEqual({ thumbOffset: 2500 });
	});

	test("SVC-R10: artwork.kind='frame' enforces strict thumbnail requirement across lateBody, SMM/API capture/upload failures, and server pause/recovery", async () => {
		// 1. Pure adapter rejects frame intent without thumbnail identically to custom intent, while auto succeeds
		expect(() =>
			lateBody(
				{
					platform: "youtube",
					accountId: "yt-1",
					title: "Frame without thumb",
					caption: "c",
					tags: [],
					privacy: "private",
					madeForKids: false,
					artwork: { kind: "frame", frameMs: 2000 },
				},
				"https://media.zernio.com/v.mp4",
				{ kind: "now" },
			),
		).toThrow(/cover thumbnail/i);

		const frameWithThumb = lateBody(
			{
				platform: "youtube",
				accountId: "yt-1",
				title: "Frame with thumb",
				caption: "c",
				tags: [],
				privacy: "private",
				madeForKids: false,
				artwork: { kind: "frame", frameMs: 2000 },
				thumbnail: "https://media.zernio.com/frame-cover.jpg",
			},
			"https://media.zernio.com/v.mp4",
			{ kind: "now" },
		);
		expect((frameWithThumb.mediaItems as Array<Record<string, unknown>>)[0].thumbnail).toBe("https://media.zernio.com/frame-cover.jpg");

		const autoBody = lateBody(
			{
				platform: "youtube",
				accountId: "yt-1",
				title: "Auto mode",
				caption: "c",
				tags: [],
				privacy: "private",
				madeForKids: false,
				artwork: { kind: "auto" },
			},
			"https://media.zernio.com/v.mp4",
			{ kind: "now" },
		);
		expect((autoBody.mediaItems as Array<Record<string, unknown>>)[0].thumbnail).toBeUndefined();

		// 2. Negative fixture: client frame capture failure -> preserves frame intent with error -> server pauses with 0 creates
		const failedCapture = await prepareYouTubeFrameArtwork({
			frameMs: 2000,
			captureFrame: async () => {
				throw new Error("canvas frame decoder failed");
			},
			uploadFrameCover: async () => {
				throw new Error("must not upload when capture failed");
			},
		});
		expect(failedCapture.kind).toBe("frame");
		expect(failedCapture.frameMs).toBe(2000);
		expect(failedCapture.coverImage).toBeUndefined();
		expect(failedCapture.error).toMatch(/Frame capture failed.*canvas frame decoder failed/);

		const [rowCaptureFail] = runner.createLate({
			video: stageVideo(),
			project: "Frame capture failure",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: false,
					extra: { artwork: failedCapture, coverMs: 2000 },
				},
			],
			text,
			intent: { kind: "now" },
		});
		const pausedCapture = await waitForSettled(rowCaptureFail.id);
		expect(pausedCapture?.state).toBe("paused");
		expect(pausedCapture?.pauseReason).toBe("cover_failed");
		expect(pausedCapture?.errorDetail).toMatch(/Frame capture failed/);
		expect(createdPosts.length).toBe(0);

		// 3. Negative fixture: client cover upload failure -> preserves frame intent with error -> server pauses with 0 creates
		const failedUpload = await prepareYouTubeFrameArtwork({
			frameMs: 3500,
			captureFrame: async () => new Blob([VALID_JPEG], { type: "image/jpeg" }),
			uploadFrameCover: async () => {
				throw new Error("local cover endpoint returned 500");
			},
		});
		expect(failedUpload.kind).toBe("frame");
		expect(failedUpload.coverImage).toBeUndefined();
		expect(failedUpload.error).toMatch(/Cover upload failed.*500/);

		const [rowUploadFail] = runner.createLate({
			video: stageVideo(),
			project: "Frame upload failure",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: false,
					extra: { artwork: failedUpload, coverMs: 3500 },
				},
			],
			text,
			intent: { kind: "now" },
		});
		const pausedUpload = await waitForSettled(rowUploadFail.id);
		expect(pausedUpload?.state).toBe("paused");
		expect(pausedUpload?.pauseReason).toBe("cover_failed");
		expect(pausedUpload?.errorDetail).toMatch(/Cover upload failed/);
		expect(createdPosts.length).toBe(0);

		// 4. Negative fixture: API caller submits { kind: "frame", frameMs: 2000 } with no coverImage at all -> pauses with 0 creates
		videoUploads = 0;
		const [rowMissingFrameAsset] = runner.createLate({
			video: stageVideo(),
			project: "Missing frame asset",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: false,
					extra: { artwork: { kind: "frame", frameMs: 2000 } },
				},
			],
			text,
			intent: { kind: "now" },
		});
		const pausedMissing = await waitForSettled(rowMissingFrameAsset.id);
		expect(pausedMissing?.state).toBe("paused");
		expect(pausedMissing?.pauseReason).toBe("cover_failed");
		expect(videoUploads).toBe(1);
		expect(createdPosts.length).toBe(0);

		// Retrying with a recovered frame cover reuses retained video upload and publishes WITH thumbnail
		const recovered = await smmServer.saveCoverWithChecksum(
			VALID_JPEG.buffer.slice(VALID_JPEG.byteOffset, VALID_JPEG.byteOffset + VALID_JPEG.byteLength),
		);
		await runner.retryCoverLate(rowMissingFrameAsset.id, recovered.id);
		const doneAfterRetry = await waitForSettled(rowMissingFrameAsset.id);
		expect(doneAfterRetry?.state).toBe("done");
		expect(doneAfterRetry?.extra?.artwork).toMatchObject({ kind: "frame", frameMs: 2000, coverImage: recovered.id });
		expect(videoUploads).toBe(1);
		expect(createdPosts.length).toBe(1);
		expect(String((createdPosts[0].mediaItems as Array<Record<string, unknown>>)[0].thumbnail)).toMatch(/cover\.jpg$/);

		// Explicit Continue without cover on a frame-paused post requires confirm=true and proceeds without thumbnail
		await expect(runner.continueWithoutCoverLate(rowCaptureFail.id, false)).rejects.toThrow(/Explicit confirmation/i);
		expect(createdPosts.length).toBe(1);
		await runner.continueWithoutCoverLate(rowCaptureFail.id, true);
		const doneFallback = await waitForSettled(rowCaptureFail.id);
		expect(doneFallback?.state).toBe("done");
		expect(createdPosts.length).toBe(2);
		expect((createdPosts[1].mediaItems as Array<Record<string, unknown>>)[0].thumbnail).toBeUndefined();

		// 5. Positive fixture: successful frame capture + upload publishes WITH thumbnail
		const savedGoodFrame = await prepareYouTubeFrameArtwork({
			frameMs: 1500,
			captureFrame: async () => new Blob([VALID_JPEG], { type: "image/jpeg" }),
			uploadFrameCover: async (blob) => smmServer.saveCoverWithChecksum(await blob.arrayBuffer()),
		});
		expect(savedGoodFrame.kind).toBe("frame");
		expect(savedGoodFrame.coverImage).toBeTruthy();
		expect(savedGoodFrame.checksum).toBeTruthy();

		const [rowGoodFrame] = runner.createLate({
			video: stageVideo(),
			project: "Good frame cover",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: true,
					extra: { artwork: savedGoodFrame, coverImage: savedGoodFrame.coverImage, coverMs: 1500 },
				},
			],
			text,
			intent: { kind: "now" },
		});
		const doneGood = await waitForSettled(rowGoodFrame.id);
		expect(doneGood?.state).toBe("done");
		expect(createdPosts.length).toBe(3);
		expect(String((createdPosts[2].mediaItems as Array<Record<string, unknown>>)[0].thumbnail)).toMatch(/cover\.jpg$/);
	});
});
