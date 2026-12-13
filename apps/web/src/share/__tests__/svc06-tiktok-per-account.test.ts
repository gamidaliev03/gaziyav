import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { renderSpec } from "@/platforms/delivery";
import { captionFor } from "../caption";
import { computeProjectMediaRevision, resolveTargetTikTok, resolveTikTokPreviewArtifacts, type StagedVideoArtifact, stripTikTokConsent, usePostDraft } from "../client";
import { artifactMediaRevision, lateBody, reconcileTikTokChoice, type TikTokCapabilities, tiktokConsentDigest, validateTikTokTarget } from "../late";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc06-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = { title: "", description: "Multi-account TikTok", hashtags: "#tiktok" };

const CAPS_A: TikTokCapabilities = {
	privacyLevels: [
		{ value: "PUBLIC_TO_EVERYONE", label: "Public To Everyone" },
		{ value: "MUTUAL_FOLLOW_FRIENDS", label: "Mutual Follow Friends" },
		{ value: "SELF_ONLY", label: "Self Only" },
	],
	allow: { comment: true, duet: true, stitch: true },
	maxSeconds: 600,
	canPostMore: true,
};

const CAPS_B: TikTokCapabilities = {
	privacyLevels: [{ value: "SELF_ONLY", label: "Self Only" }],
	allow: { comment: true, duet: false, stitch: false },
	maxSeconds: 15,
	canPostMore: true,
};

let server: http.Server;
let baseUrl: string;
let uploadCount = 0;
const createdPosts: Array<Record<string, unknown>> = [];
const capsByAccount = new Map<string, TikTokCapabilities>([
	["tk-A", CAPS_A],
	["tk-B", CAPS_B],
]);

let runner: typeof import("../server/late-posts");
let store: typeof import("../server/store");

function buildSyntheticMp4(durationSec: number, version: 0 | 1 = 0, payloadTag = "clip"): Buffer {
	const box = (type: string, body: Buffer): Buffer => {
		const hdr = Buffer.alloc(8);
		hdr.writeUInt32BE(8 + body.length, 0);
		hdr.write(type, 4, 4, "ascii");
		return Buffer.concat([hdr, body]);
	};
	const ftypBody = Buffer.alloc(12);
	ftypBody.write("isom", 0, 4, "ascii");
	ftypBody.writeUInt32BE(512, 4);
	ftypBody.write("isom", 8, 4, "ascii");
	const ftyp = box("ftyp", ftypBody);

	const mdat = box("mdat", Buffer.from(payloadTag.padEnd(32, "_"), "utf8"));

	const timescale = 1000;
	const durationUnits = Math.round(durationSec * timescale);
	let mvhdBody: Buffer;
	if (version === 0) {
		mvhdBody = Buffer.alloc(100);
		mvhdBody[0] = 0;
		mvhdBody.writeUInt32BE(timescale, 12);
		mvhdBody.writeUInt32BE(durationUnits, 16);
	} else {
		mvhdBody = Buffer.alloc(112);
		mvhdBody[0] = 1;
		mvhdBody.writeUInt32BE(timescale, 20);
		mvhdBody.writeBigUInt64BE(BigInt(durationUnits), 24);
	}
	const moov = box("moov", box("mvhd", mvhdBody));
	return Buffer.concat([ftyp, mdat, moov]);
}

function stageVideo(bytesOrBuf: number | Buffer = 2048) {
	const id = crypto.randomUUID();
	const dir = path.join(store.shareDir(), "videos");
	fs.mkdirSync(dir, { recursive: true });
	const data = Buffer.isBuffer(bytesOrBuf) ? bytesOrBuf : crypto.randomBytes(bytesOrBuf);
	fs.writeFileSync(path.join(dir, `${id}.mp4`), data);
	const info = store.videoArtifactInfo(id);
	return { id, mediaRevision: info.mediaRevision, checksum: info.checksum, bytes: info.bytes, path: info.path };
}

async function waitForAllSettled(ids: string[], timeout = 5000) {
	const end = Date.now() + timeout;
	while (Date.now() < end) {
		const rows = store.readPosts().filter((p) => ids.includes(p.id));
		if (rows.length === ids.length && rows.every((p) => p.state !== "uploading")) return rows;
		await sleep(15);
	}
	return store.readPosts().filter((p) => ids.includes(p.id));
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
			uploadCount++;
			res.writeHead(200);
			return res.end();
		}
		if (host === "zernio.com" && route === "/api/v1/media/presign" && req.method === "POST") {
			const key = `temp/${crypto.randomUUID()}.mp4`;
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(JSON.stringify({ uploadUrl: `https://bucket.local/${key}`, publicUrl: `https://media.zernio.com/${key}` }));
		}
		const m = /^\/api\/v1\/accounts\/([^/]+)\/tiktok\/creator-info$/.exec(route);
		if (host === "zernio.com" && m && req.method === "GET") {
			const caps = capsByAccount.get(m[1]);
			if (!caps) {
				res.writeHead(404, { "Content-Type": "application/json" });
				return res.end(JSON.stringify({ error: "Account not found" }));
			}
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(
				JSON.stringify({
					creator: { nickname: m[1], canPostMore: caps.canPostMore },
					privacyLevels: caps.privacyLevels,
					postingLimits: {
						maxVideoDurationSec: caps.maxSeconds,
						interactionSettings: {
							allow_comment: { enabled: caps.allow.comment },
							allow_duet: { enabled: caps.allow.duet },
							allow_stitch: { enabled: caps.allow.stitch },
						},
					},
				}),
			);
		}
		if (host === "zernio.com" && route === "/api/v1/posts" && req.method === "POST") {
			const body = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
			createdPosts.push(body);
			res.writeHead(201, { "Content-Type": "application/json" });
			return res.end(
				JSON.stringify({
					post: {
						_id: `tk-post-${createdPosts.length}`,
						status: "published",
						platforms: [{ platform: "tiktok", status: "published", platformPostUrl: "https://www.tiktok.com/@user/video/1" }],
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
		STUDIO_TEST_LATE_KEY: "sk_test_svc06_key_1234567890",
		LIPSYNC_HOME: home,
		STUDIO_FAKE_TIMEOUT: "10",
	});
	store = await import("../server/store");
	runner = await import("../server/late-posts");
});

afterEach(() => {
	uploadCount = 0;
	createdPosts.length = 0;
	capsByAccount.set("tk-A", CAPS_A);
	capsByAccount.set("tk-B", CAPS_B);
	runner.resetLateRuntimeForTest();
	fs.rmSync(store.shareDir(), { recursive: true, force: true });
});

afterAll(async () => {
	await new Promise<void>((r) => server?.close(() => r()));
	fs.rmSync(home, { recursive: true, force: true });
});

describe("SVC-06: Validate TikTok privacy and consent separately for each account", () => {
	test("reconcileTikTokChoice NEVER silently widens privacy when a remembered private option disappears", () => {
		const mediaRevision = artifactMediaRevision("a".repeat(64), 1024);
		const remembered = {
			privacyLevel: "SELF_ONLY",
			allowComment: true,
			allowDuet: false,
			allowStitch: false,
			consent: { contentPreviewConfirmed: true, expressConsentGiven: true, mediaRevision, digest: "abc" },
		};
		const refreshedCaps: TikTokCapabilities = {
			privacyLevels: [
				{ value: "PUBLIC_TO_EVERYONE", label: "Public To Everyone" },
				{ value: "FOLLOWER_OF_CREATOR", label: "Followers" },
			],
			allow: { comment: true, duet: true, stitch: true },
			maxSeconds: 600,
			canPostMore: true,
		};
		const result = reconcileTikTokChoice(remembered, refreshedCaps);
		expect(result.invalidated).toBe(true);
		expect(result.choice.privacyLevel).toBe(""); // Must require explicit re-selection!
		expect(result.choice.consent).toBeUndefined(); // Prior consent invalidated!
	});

	test("consent digest invalidates whenever caption, audience, interactions, mediaRevision, renderVariant, or accountId changes", () => {
		const revA = artifactMediaRevision("1".repeat(64), 4096);
		const revB = artifactMediaRevision("2".repeat(64), 4096);
		const base = {
			accountId: "tk-A",
			mediaRevision: revA,
			renderVariant: "vertical-9:16",
			caption: "Original caption",
			privacyLevel: "SELF_ONLY",
			allowComment: true,
			allowDuet: false,
			allowStitch: false,
		};
		const d0 = tiktokConsentDigest(base);
		expect(tiktokConsentDigest({ ...base, caption: "Edited caption" })).not.toBe(d0);
		expect(tiktokConsentDigest({ ...base, privacyLevel: "PUBLIC_TO_EVERYONE" })).not.toBe(d0);
		expect(tiktokConsentDigest({ ...base, allowDuet: true })).not.toBe(d0);
		expect(tiktokConsentDigest({ ...base, renderVariant: "project" })).not.toBe(d0);
		expect(tiktokConsentDigest({ ...base, accountId: "tk-B" })).not.toBe(d0);
		expect(tiktokConsentDigest({ ...base, mediaRevision: revB })).not.toBe(d0);

		// Validating with stale digest fails
		const staleCheck = validateTikTokTarget(
			{
				privacyLevel: "PUBLIC_TO_EVERYONE",
				allowComment: true,
				allowDuet: false,
				allowStitch: false,
				consent: { contentPreviewConfirmed: true, expressConsentGiven: true, mediaRevision: revA, digest: d0 },
			},
			CAPS_A,
			30,
			{ accountId: "tk-A", mediaRevision: revA, renderVariant: "vertical-9:16", caption: "Original caption" },
		);
		expect(staleCheck.ok).toBe(false);
		if (!staleCheck.ok) expect(staleCheck.reasons.some((r) => /consent/i.test(r))).toBe(true);
	});

	test("Account B blocks independently with reason on 30s render; reordering [A, B] vs [B, A] yields identical effective privacy and server blocks before upload", async () => {
		const caption = captionFor(text);
		for (const order of [
			["tk-A", "tk-B"],
			["tk-B", "tk-A"],
		] as const) {
			uploadCount = 0;
			createdPosts.length = 0;
			const v = stageVideo();

			const choiceA = {
				privacyLevel: "PUBLIC_TO_EVERYONE",
				allowComment: true,
				allowDuet: true,
				allowStitch: false,
				consent: {
					contentPreviewConfirmed: true,
					expressConsentGiven: true,
					mediaRevision: v.mediaRevision,
					digest: tiktokConsentDigest({
						accountId: "tk-A",
						mediaRevision: v.mediaRevision,
						renderVariant: v.id,
						caption,
						privacyLevel: "PUBLIC_TO_EVERYONE",
						allowComment: true,
						allowDuet: true,
						allowStitch: false,
					}),
				},
			};
			// Account B requests PUBLIC_TO_EVERYONE + duet=true + 30s (all invalid for B!)
			const choiceB = {
				privacyLevel: "PUBLIC_TO_EVERYONE",
				allowComment: true,
				allowDuet: true,
				allowStitch: false,
				consent: {
					contentPreviewConfirmed: true,
					expressConsentGiven: true,
					mediaRevision: v.mediaRevision,
					digest: tiktokConsentDigest({
						accountId: "tk-B",
						mediaRevision: v.mediaRevision,
						renderVariant: v.id,
						caption,
						privacyLevel: "PUBLIC_TO_EVERYONE",
						allowComment: true,
						allowDuet: true,
						allowStitch: false,
					}),
				},
			};

			const targets = order.map((id) => ({
				platform: "tiktok" as const,
				accountId: id,
				accountName: id,
				mediaDurationSec: 30,
				renderVariant: v.id,
				tiktok: id === "tk-A" ? choiceA : choiceB,
			}));

			const made = runner.createLate({
				video: v.id,
				project: "Order Independence",
				targets,
				text,
				intent: { kind: "now" },
			});
			const settled = await waitForAllSettled(made.map((r) => r.id));
			const rowA = settled.find((r) => r.accountId === "tk-A");
			const rowB = settled.find((r) => r.accountId === "tk-B");

			expect(rowA?.state).toBe("done");
			expect(rowB?.state).toBe("failed");
			expect(rowB?.error).toMatch(/15 s/);
			expect(rowB?.error).toMatch(/privacy/i);
			expect(rowB?.error).toMatch(/duet/i);

			// Only Account A was published, with Account A's exact privacy
			expect(createdPosts.length).toBe(1);
			const sentPlatform = (createdPosts[0].platforms as Array<{ accountId: string; platformSpecificData: Record<string, unknown> }>)[0];
			expect(sentPlatform.accountId).toBe("tk-A");
			expect(sentPlatform.platformSpecificData.privacyLevel).toBe("PUBLIC_TO_EVERYONE");
			expect(sentPlatform.platformSpecificData.allowDuet).toBe(true);
		}

		// When ONLY Account B is submitted (fails server-side validation), ZERO video uploads and ZERO create requests happen!
		uploadCount = 0;
		createdPosts.length = 0;
		const vOnlyB = stageVideo();
		const [onlyB] = runner.createLate({
			video: vOnlyB.id,
			project: "Only B",
			targets: [
				{
					platform: "tiktok",
					accountId: "tk-B",
					mediaDurationSec: 30,
					renderVariant: vOnlyB.id,
					tiktok: {
						privacyLevel: "SELF_ONLY",
						allowComment: true,
						allowDuet: false,
						allowStitch: false,
						consent: {
							contentPreviewConfirmed: true,
							expressConsentGiven: true,
							mediaRevision: vOnlyB.mediaRevision,
							digest: tiktokConsentDigest({
								accountId: "tk-B",
								mediaRevision: vOnlyB.mediaRevision,
								renderVariant: vOnlyB.id,
								caption,
								privacyLevel: "SELF_ONLY",
								allowComment: true,
								allowDuet: false,
								allowStitch: false,
							}),
						},
					},
				},
			],
			text,
			intent: { kind: "now" },
		});
		const settledOnlyB = await waitForAllSettled([onlyB.id]);
		expect(settledOnlyB[0].state).toBe("failed");
		expect(settledOnlyB[0].error).toMatch(/15 s/);
		expect(uploadCount).toBe(0);
		expect(createdPosts.length).toBe(0);
	});

	test("SVC-R06: re-exported video invalidates old consent across pure validator and server createLate (zero uploads/creates)", async () => {
		const caption = captionFor(text);
		const clipA = stageVideo(buildSyntheticMp4(10, 0, "clip-A"));
		const clipB = stageVideo(buildSyntheticMp4(10, 0, "clip-B"));
		expect(clipA.bytes).toBe(clipB.bytes);
		expect(clipA.mediaRevision).not.toBe(clipB.mediaRevision);

		const consentForA = {
			privacyLevel: "SELF_ONLY",
			allowComment: true,
			allowDuet: false,
			allowStitch: false,
			consent: {
				contentPreviewConfirmed: true,
				expressConsentGiven: true,
				mediaRevision: clipA.mediaRevision,
				digest: tiktokConsentDigest({
					accountId: "tk-A",
					mediaRevision: clipA.mediaRevision,
					renderVariant: "project",
					caption,
					privacyLevel: "SELF_ONLY",
					allowComment: true,
					allowDuet: false,
					allowStitch: false,
				}),
			},
		};

		// Exact artifact A succeeds pure validation
		const checkA = validateTikTokTarget(consentForA, CAPS_A, 10, {
			accountId: "tk-A",
			mediaRevision: clipA.mediaRevision,
			renderVariant: "project",
			caption,
		});
		expect(checkA.ok).toBe(true);

		// Different video B with identical duration, byte size, renderVariant, caption, privacy FAILS pure validation
		const checkB = validateTikTokTarget(consentForA, CAPS_A, 10, {
			accountId: "tk-A",
			mediaRevision: clipB.mediaRevision,
			renderVariant: "project",
			caption,
		});
		expect(checkB.ok).toBe(false);
		if (!checkB.ok) expect(checkB.reasons.some((r) => /changed|consent/i.test(r))).toBe(true);

		// Unbound format label (missing or non-cryptographic mediaRevision) is rejected
		for (const badRev of [undefined, "", "project", "vertical-9:16", "sha256:not-a-hash"]) {
			const bad = validateTikTokTarget(consentForA, CAPS_A, 10, {
				accountId: "tk-A",
				mediaRevision: badRev as unknown as string,
				renderVariant: "project",
				caption,
			});
			expect(bad.ok).toBe(false);
			if (!bad.ok) expect(bad.reasons.some((r) => /finalized video artifact/i.test(r))).toBe(true);
		}

		// Server rejects re-exported video B carrying clip A's consent before queueing or uploading anything
		expect(() =>
			runner.createLate({
				video: clipB.id,
				project: "Edited Clip B",
				targets: [
					{
						platform: "tiktok",
						accountId: "tk-A",
						mediaDurationSec: 10,
						renderVariant: "project",
						tiktok: consentForA,
					},
				],
				text,
				intent: { kind: "now" },
			}),
		).toThrow(/preview and confirm consent/i);
		expect(uploadCount).toBe(0);
		expect(createdPosts.length).toBe(0);

		// Fresh consent bound to clip B's mediaRevision succeeds
		const consentForB = {
			...consentForA,
			consent: {
				contentPreviewConfirmed: true,
				expressConsentGiven: true,
				mediaRevision: clipB.mediaRevision,
				digest: tiktokConsentDigest({
					accountId: "tk-A",
					mediaRevision: clipB.mediaRevision,
					renderVariant: "project",
					caption,
					privacyLevel: "SELF_ONLY",
					allowComment: true,
					allowDuet: false,
					allowStitch: false,
				}),
			},
		};
		const made = runner.createLate({
			video: clipB.id,
			project: "Edited Clip B",
			targets: [
				{
					platform: "tiktok",
					accountId: "tk-A",
					mediaDurationSec: 10,
					renderVariant: "project",
					tiktok: consentForB,
				},
			],
			text,
			intent: { kind: "now" },
		});
		const settled = await waitForAllSettled(made.map((r) => r.id));
		expect(settled[0].state).toBe("done");
		expect(uploadCount).toBe(1);
		expect(createdPosts.length).toBe(1);
	});

	test("SVC-R06: NO synthetic consent fallback on client resolveTargetTikTok, lateBody, or persisted draft store", () => {
		const revA = artifactMediaRevision("a".repeat(64), 2048);
		const revB = artifactMediaRevision("b".repeat(64), 2048);
		const caption = captionFor(text);
		const validDigest = tiktokConsentDigest({
			accountId: "tk-A",
			mediaRevision: revA,
			renderVariant: "project",
			caption,
			privacyLevel: "SELF_ONLY",
			allowComment: true,
			allowDuet: false,
			allowStitch: false,
		});
		const validChoice = {
			privacyLevel: "SELF_ONLY",
			allowComment: true,
			allowDuet: false,
			allowStitch: false,
			consent: {
				contentPreviewConfirmed: true,
				expressConsentGiven: true,
				mediaRevision: revA,
				digest: validDigest,
			},
		};

		// Matching artifact consent succeeds
		const resolved = resolveTargetTikTok("tk-A", { tiktokByAccount: { "tk-A": validChoice } }, caption, "project", revA);
		expect(resolved.consent).toEqual(validChoice.consent);

		// Missing consent NEVER synthesizes fallback consent
		expect(() =>
			resolveTargetTikTok(
				"tk-A",
				{ tiktokByAccount: { "tk-A": { privacyLevel: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: false } } },
				caption,
				"project",
				revA,
			),
		).toThrow(/preview and confirm consent/i);

		// Unconfirmed preview or express consent throws
		expect(() =>
			resolveTargetTikTok(
				"tk-A",
				{ tiktokByAccount: { "tk-A": { ...validChoice, consent: { ...validChoice.consent, contentPreviewConfirmed: false } } } },
				caption,
				"project",
				revA,
			),
		).toThrow(/preview and confirm consent/i);
		expect(() =>
			resolveTargetTikTok(
				"tk-A",
				{ tiktokByAccount: { "tk-A": { ...validChoice, consent: { ...validChoice.consent, expressConsentGiven: false } } } },
				caption,
				"project",
				revA,
			),
		).toThrow(/preview and confirm consent/i);

		// Different staged video revision invalidates consent
		expect(() => resolveTargetTikTok("tk-A", { tiktokByAccount: { "tk-A": validChoice } }, caption, "project", revB)).toThrow(
			/preview and confirm consent/i,
		);

		// Cross-account reuse via top-level fallback fails because digest is bound to accountId
		expect(() => resolveTargetTikTok("tk-B", { tiktok: validChoice }, caption, "project", revA)).toThrow(/preview and confirm consent/i);

		// Non-cryptographic mediaRevision rejected in lateBody
		expect(() =>
			lateBody(
				{
					platform: "tiktok",
					accountId: "tk-A",
					title: "",
					caption,
					tags: [],
					privacy: "private",
					tiktok: { ...validChoice, consent: { ...validChoice.consent, mediaRevision: "project" } },
				},
				"https://media.zernio.com/temp/v.mp4",
				{ kind: "now" },
			),
		).toThrow(/consent/i);

		// Draft helper & store NEVER retain TikTok consent
		const stripped = stripTikTokConsent(validChoice);
		expect(stripped.consent).toBeUndefined();
		expect(stripped.privacyLevel).toBe("SELF_ONLY");
		expect(stripped.allowComment).toBe(true);

		usePostDraft.getState().setTiktok(validChoice);
		usePostDraft.getState().setTiktokFor("tk-A", validChoice);
		expect(usePostDraft.getState().tiktok?.consent).toBeUndefined();
		expect(usePostDraft.getState().tiktokByAccount["tk-A"]?.consent).toBeUndefined();
		expect(usePostDraft.getState().tiktokByAccount["tk-A"]?.privacyLevel).toBe("SELF_ONLY");
	});

	test("SVC-R06: server probes real MP4 mvhd duration (v0 & v1) and blocks spoofed client mediaDurationSec before upload", async () => {
		const caption = captionFor(text);
		const mp4v0 = stageVideo(buildSyntheticMp4(30, 0, "v0-30s"));
		const mp4v1 = stageVideo(buildSyntheticMp4(42.5, 1, "v1-42.5s"));
		const nonMp4 = stageVideo(256);

		expect(store.parseMp4DurationSec(mp4v0.path)).toBe(30);
		expect(store.parseMp4DurationSec(mp4v1.path)).toBe(42.5);
		expect(store.parseMp4DurationSec(nonMp4.path)).toBeNull();

		// Submit a 30s MP4 to Account B (maxSeconds=15) while spoofing client mediaDurationSec=5 AND omitting mediaDurationSec
		for (const spoofedDuration of [5, undefined] as const) {
			uploadCount = 0;
			createdPosts.length = 0;
			const v = stageVideo(buildSyntheticMp4(30, 0, `spoof-${String(spoofedDuration)}`));
			const [row] = runner.createLate({
				video: v.id,
				project: "Spoofed Duration",
				targets: [
					{
						platform: "tiktok",
						accountId: "tk-B",
						...(spoofedDuration !== undefined ? { mediaDurationSec: spoofedDuration } : {}),
						renderVariant: "project",
						tiktok: {
							privacyLevel: "SELF_ONLY",
							allowComment: true,
							allowDuet: false,
							allowStitch: false,
							consent: {
								contentPreviewConfirmed: true,
								expressConsentGiven: true,
								mediaRevision: v.mediaRevision,
								digest: tiktokConsentDigest({
									accountId: "tk-B",
									mediaRevision: v.mediaRevision,
									renderVariant: "project",
									caption,
									privacyLevel: "SELF_ONLY",
									allowComment: true,
									allowDuet: false,
									allowStitch: false,
								}),
							},
						},
					},
				],
				text,
				intent: { kind: "now" },
			});
			const [settled] = await waitForAllSettled([row.id]);
			expect(settled.state).toBe("failed");
			expect(settled.error).toMatch(/15 s/);
			expect(uploadCount).toBe(0);
			expect(createdPosts.length).toBe(0);
		}
	});

	test("SVC-R06: server rejects multi-account shared req.tiktok fallback and detects on-disk artifact tampering before upload", async () => {
		const caption = captionFor(text);
		const v = stageVideo(buildSyntheticMp4(10, 0, "tamper-orig"));
		const choiceA = {
			privacyLevel: "SELF_ONLY",
			allowComment: true,
			allowDuet: false,
			allowStitch: false,
			consent: {
				contentPreviewConfirmed: true,
				expressConsentGiven: true,
				mediaRevision: v.mediaRevision,
				digest: tiktokConsentDigest({
					accountId: "tk-A",
					mediaRevision: v.mediaRevision,
					renderVariant: "project",
					caption,
					privacyLevel: "SELF_ONLY",
					allowComment: true,
					allowDuet: false,
					allowStitch: false,
				}),
			},
		};

		// Multi-account batch cannot rely on shared req.tiktok fallback
		expect(() =>
			runner.createLate({
				video: v.id,
				project: "Shared Fallback",
				tiktok: choiceA,
				targets: [
					{ platform: "tiktok", accountId: "tk-A", renderVariant: "project", tiktok: choiceA },
					{ platform: "tiktok", accountId: "tk-B", renderVariant: "project" },
				],
				text,
				intent: { kind: "now" },
			}),
		).toThrow(/choose who can watch/i);

		// On-disk artifact tampering before upload/retry is caught by validateTikTokTargetsBeforeUpload with ZERO uploads
		const rowId = crypto.randomUUID();
		store.writePosts([
			{
				id: rowId,
				platform: "tiktok",
				video: v.id,
				project: "Tampered",
				title: "",
				caption,
				tags: [],
				privacy: "private",
				at: null,
				intent: { kind: "now" },
				native: false,
				state: "failed",
				progress: 0,
				via: "late",
				accountId: "tk-A",
				renderVariant: "project",
				mediaRevision: v.mediaRevision,
				mediaDurationSec: 10,
				tiktok: choiceA,
			} as unknown as import("../server/store").StoredPost,
		]);
		// Replace the staged MP4 bytes on disk with a different clip of the same length & duration
		fs.writeFileSync(v.path, buildSyntheticMp4(10, 0, "tamper-swap"));

		await runner.retryLate(rowId);
		const [settled] = await waitForAllSettled([rowId]);
		expect(settled.state).toBe("failed");
		expect(settled.error).toMatch(/changed|consent/i);
		expect(uploadCount).toBe(0);
		expect(createdPosts.length).toBe(0);
	});

	test("SVC-R06: /api/share/video POST returns authoritative mediaRevision + durationSec and GET streams bytes with Range and no-store", async () => {
		const { GET, POST } = await import("../../app/api/share/[...path]/route");
		const mp4 = buildSyntheticMp4(12, 0, "preview-route");
		const expectedChecksum = crypto.createHash("sha256").update(mp4).digest("hex");

		const postRes = await POST(
			new Request("http://localhost/api/share/video", {
				method: "POST",
				headers: { Host: "localhost", "X-Studio": "1", "Content-Type": "video/mp4" },
				body: new Uint8Array(mp4),
			}),
			{ params: Promise.resolve({ path: ["video"] }) },
		);
		expect(postRes.status).toBe(200);
		const staged = (await postRes.json()) as {
			id: string;
			leaseId: string;
			checksum: string;
			bytes: number;
			mediaRevision: string;
			durationSec: number | null;
		};
		expect(staged.id).toBeTruthy();
		expect(staged.leaseId).toBeTruthy();
		expect(staged.checksum).toBe(expectedChecksum);
		expect(staged.bytes).toBe(mp4.length);
		expect(staged.mediaRevision).toBe(artifactMediaRevision(expectedChecksum, mp4.length));
		expect(staged.durationSec).toBe(12);

		// Full GET preview response
		const getRes = await GET(
			new Request(`http://localhost/api/share/video?id=${encodeURIComponent(staged.id)}`, {
				method: "GET",
				headers: { Host: "localhost" },
			}),
			{ params: Promise.resolve({ path: ["video"] }) },
		);
		expect(getRes.status).toBe(200);
		expect(getRes.headers.get("content-type")).toBe("video/mp4");
		expect(getRes.headers.get("cache-control")).toBe("private, no-store");
		const fullBytes = Buffer.from(await getRes.arrayBuffer());
		expect(fullBytes.equals(mp4)).toBe(true);

		// Range GET preview response (for HTML5 <video> seeking)
		const rangeRes = await GET(
			new Request(`http://localhost/api/share/video?id=${encodeURIComponent(staged.id)}`, {
				method: "GET",
				headers: { Host: "localhost", Range: "bytes=0-15" },
			}),
			{ params: Promise.resolve({ path: ["video"] }) },
		);
		expect(rangeRes.status).toBe(206);
		expect(rangeRes.headers.get("content-range")).toBe(`bytes 0-15/${mp4.length}`);
		expect(rangeRes.headers.get("cache-control")).toBe("private, no-store");
		const sliceBytes = Buffer.from(await rangeRes.arrayBuffer());
		expect(sliceBytes.equals(mp4.subarray(0, 16))).toBe(true);

		// Strict UUID check rejects 36-hyphen synthetic video ID even if such a filename exists on disk
		const decoyId = "-".repeat(36);
		fs.writeFileSync(path.join(store.shareDir(), "videos", `${decoyId}.mp4`), mp4);
		const syntheticIdRes = await GET(
			new Request(`http://localhost/api/share/video?id=${encodeURIComponent(decoyId)}`, {
				method: "GET",
				headers: { Host: "localhost" },
			}),
			{ params: Promise.resolve({ path: ["video"] }) },
		);
		expect(syntheticIdRes.status).toBe(400);
		expect((await syntheticIdRes.json()).error).toBe("Unknown video.");
	});

	test("SVC-R06: multi-variant SMM TikTok preview selects TikTok 9:16 artifact(s), NEVER YouTube 16:9 artifact", () => {
		const proj = { canvas: { width: 1920, height: 1080 }, fps: 30, seconds: 200 };
		const ytSpec = renderSpec("youtube", proj);
		const tkSpec = renderSpec("tiktok", proj);
		expect(ytSpec.key).not.toBe(tkSpec.key);

		const ytArtifact: StagedVideoArtifact = {
			id: crypto.randomUUID(),
			checksum: "a".repeat(64),
			bytes: 500_000,
			mediaRevision: artifactMediaRevision("a".repeat(64), 500_000),
			durationSec: 200,
			renderVariant: ytSpec.key,
			previewUrl: "/api/share/video?id=yt-16x9",
		};
		const tkArtifact: StagedVideoArtifact = {
			id: crypto.randomUUID(),
			checksum: "b".repeat(64),
			bytes: 350_000,
			mediaRevision: artifactMediaRevision("b".repeat(64), 350_000),
			durationSec: 200,
			renderVariant: tkSpec.key,
			previewUrl: "/api/share/video?id=tk-9x16",
		};
		const tkArtifactAlt: StagedVideoArtifact = {
			id: crypto.randomUUID(),
			checksum: "c".repeat(64),
			bytes: 320_000,
			mediaRevision: artifactMediaRevision("c".repeat(64), 320_000),
			durationSec: 200,
			renderVariant: "as-is:tiktok",
			previewUrl: "/api/share/video?id=tk-alt",
		};

		// Insert YouTube FIRST into byVariant (mirrors default LATE_PLATFORMS order)
		const byVariant: Record<string, StagedVideoArtifact> = {
			[ytSpec.key]: ytArtifact,
			[tkSpec.key]: tkArtifact,
		};
		expect(Object.values(byVariant)[0].id).toBe(ytArtifact.id);

		// Preview groups MUST return ONLY TikTok's 9:16 artifact — never YouTube's 16:9 artifact!
		const groups = resolveTikTokPreviewArtifacts(
			[
				{ id: "tk-A", name: "@alpha" },
				{ id: "tk-B", name: "@beta" },
			],
			{
				"tk-A": { artifact: byVariant[tkSpec.key] },
				"tk-B": { artifact: byVariant[tkSpec.key] },
			},
		);
		expect(groups.length).toBe(1);
		expect(groups[0].artifact.id).toBe(tkArtifact.id);
		expect(groups[0].artifact.mediaRevision).toBe(tkArtifact.mediaRevision);
		expect(groups[0].artifact.id).not.toBe(ytArtifact.id);
		expect(groups[0].accountIds).toEqual(["tk-A", "tk-B"]);

		// Distinct TikTok variants produce distinct preview groups (one per distinct artifact)
		const multiGroups = resolveTikTokPreviewArtifacts(
			[
				{ id: "tk-A", name: "@alpha" },
				{ id: "tk-B", name: "@beta" },
			],
			{
				"tk-A": { artifact: tkArtifact },
				"tk-B": { artifact: tkArtifactAlt },
			},
		);
		expect(multiGroups.map((g) => g.artifact.id)).toEqual([tkArtifact.id, tkArtifactAlt.id]);

		// Missing TikTok artifact (only YouTube staged) returns [] — NEVER falls back to YouTube artifact
		const emptyGroups = resolveTikTokPreviewArtifacts([{ id: "tk-A", name: "@alpha" }], {
			"tk-A": { artifact: null },
		});
		expect(emptyGroups).toEqual([]);
	});

	test("SVC-R06: computeProjectMediaRevision hashes ALL render-affecting scene/track/element/settings fields", () => {
		const makeEditor = (mutate?: (state: { project: Record<string, unknown>; scene: Record<string, unknown>; nested: Record<string, unknown>; assets: Array<Record<string, unknown>> }) => void) => {
			const nested: Record<string, unknown> = {
				id: "scene-nested-1",
				nested: true,
				tracks: {
					main: { id: "n-main", type: "video", muted: false, hidden: false, elements: [{ id: "ne1", type: "video", opacity: 1 }] },
					overlay: [],
					audio: [],
				},
			};
			const scene: Record<string, unknown> = {
				id: "scene-main",
				isMain: true,
				tracks: {
					main: {
						id: "tr-main",
						type: "video",
						muted: false,
						hidden: false,
						solo: false,
						master: { gainDb: 0 },
						mix: { gainDb: 0, pan: 0 },
						elements: [
							{
								id: "vid-1",
								type: "video",
								mediaId: "m-1",
								startTime: 0,
								duration: 1000,
								effects: [{ id: "fx-1", type: "color-grade", enabled: true, params: { contrast: 1 } }],
								masks: [{ id: "mk-1", type: "rectangle", params: { feather: 0 } }],
								animations: { opacity: [{ time: 0, value: 1 }] },
								retime: { rate: 1, mode: "constant" },
								transition: { in: { type: "fade", duration: 200 } },
								isSourceAudioEnabled: true,
								reversed: false,
								aiOff: undefined,
							},
						],
					},
					overlay: [
						{
							id: "tr-fx",
							type: "effect",
							hidden: false,
							elements: [{ id: "ef-1", type: "effect", effectType: "blur", primaryEffectEnabled: true, startTime: 0, duration: 500 }],
						},
						{
							id: "tr-gfx",
							type: "graphic",
							hidden: false,
							elements: [{ id: "st-1", type: "sticker", stickerId: "star", definitionId: "def-1", startTime: 0, duration: 500 }],
						},
					],
					audio: [
						{
							id: "tr-aud",
							type: "audio",
							muted: false,
							elements: [
								{
									id: "au-1",
									type: "audio",
									sourceType: "library",
									sourceUrl: "https://lib.local/a.mp3",
									aiOff: undefined,
									buffer: { sampleRate: 48000, length: 48000, numberOfChannels: 2, getChannelData: () => new Float32Array(1) },
								},
							],
						},
					],
				},
			};
			const project: Record<string, unknown> = {
				metadata: { id: "proj-1", name: "Demo" },
				settings: {
					fps: { numerator: 30, denominator: 1 },
					canvasSize: { width: 1080, height: 1920 },
					background: { type: "color", color: "#000000" },
					defaults: { image: "model-a" },
				},
				scenes: [scene, nested],
			};
			const assets: Array<Record<string, unknown>> = [{ id: "m-1", name: "a.mp4", type: "video", duration: 10, file: { size: 1000, lastModified: 100 } }];
			mutate?.({ project, scene, nested, assets });
			return {
				project: { getActiveOrNull: () => project },
				scenes: { getActiveScene: () => scene },
				timeline: { getTotalDuration: () => 1000 },
				media: { getAssets: () => assets },
			} as unknown as import("@/core").EditorCore;
		};

		const baseline = computeProjectMediaRevision(makeEditor(), "project|direct");
		expect(baseline).toMatch(/^revision:[a-f0-9]{64}$/);
		// Identical state produces identical revision; changing non-render service defaults keeps same revision
		expect(computeProjectMediaRevision(makeEditor(), "project|direct")).toBe(baseline);
		expect(
			computeProjectMediaRevision(
				makeEditor(({ project }) => {
					(project.settings as Record<string, unknown>).defaults = { image: "model-b" };
				}),
				"project|direct",
			),
		).toBe(baseline);

		const mutations: Array<[string, (s: { project: Record<string, unknown>; scene: Record<string, unknown>; nested: Record<string, unknown>; assets: Array<Record<string, unknown>> }) => void]> = [
			["effects param change", ({ scene }) => { (((scene.tracks as any).main.elements[0].effects[0].params)).contrast = 1.5; }],
			["masks change", ({ scene }) => { (((scene.tracks as any).main.elements[0].masks[0].params)).feather = 25; }],
			["animations keyframe change", ({ scene }) => { (scene.tracks as any).main.elements[0].animations.opacity.push({ time: 500, value: 0.2 }); }],
			["retime speed ramp change", ({ scene }) => { (scene.tracks as any).main.elements[0].retime = { rate: 2, mode: "curve" }; }],
			["transition change", ({ scene }) => { (scene.tracks as any).main.elements[0].transition = { in: { type: "wipe", duration: 300 } }; }],
			["isSourceAudioEnabled toggle", ({ scene }) => { (scene.tracks as any).main.elements[0].isSourceAudioEnabled = false; }],
			["reversed toggle", ({ scene }) => { (scene.tracks as any).main.elements[0].reversed = true; }],
			["effectType change", ({ scene }) => { (scene.tracks as any).overlay[0].elements[0].effectType = "vignette"; }],
			["primaryEffectEnabled toggle", ({ scene }) => { (scene.tracks as any).overlay[0].elements[0].primaryEffectEnabled = false; }],
			["stickerId change", ({ scene }) => { (scene.tracks as any).overlay[1].elements[0].stickerId = "heart"; }],
			["definitionId change", ({ scene }) => { (scene.tracks as any).overlay[1].elements[0].definitionId = "def-2"; }],
			["audio sourceUrl change", ({ scene }) => { (scene.tracks as any).audio[0].elements[0].sourceUrl = "https://lib.local/b.mp3"; }],
			["audio aiOff toggle", ({ scene }) => { (scene.tracks as any).audio[0].elements[0].aiOff = "denoise-v1"; }],
			["track.hidden toggle", ({ scene }) => { (scene.tracks as any).overlay[0].hidden = true; }],
			["track.solo toggle", ({ scene }) => { (scene.tracks as any).main.solo = true; }],
			["track.mix change", ({ scene }) => { (scene.tracks as any).main.mix.gainDb = -6; }],
			["project.settings.background change", ({ project }) => { (project.settings as any).background = { type: "blur", blurIntensity: 12 }; }],
			["nested compound scene edit", ({ nested }) => { (nested.tracks as any).main.elements[0].opacity = 0.5; }],
		];

		for (const [label, fn] of mutations) {
			const mutated = computeProjectMediaRevision(makeEditor(fn), "project|direct");
			expect(mutated, `expected mutation "${label}" to change computeProjectMediaRevision`).not.toBe(baseline);
		}
	});
});
