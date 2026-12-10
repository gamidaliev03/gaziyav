import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { captionFor } from "../caption";
import { resolveTargetTikTok, stripTikTokConsent, usePostDraft } from "../client";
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
	});
});
