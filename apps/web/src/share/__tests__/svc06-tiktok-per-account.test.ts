import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { captionFor } from "../caption";
import { reconcileTikTokChoice, type TikTokCapabilities, tiktokConsentDigest, validateTikTokTarget } from "../late";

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

function stageVideo(bytes = 2048) {
	const id = crypto.randomUUID();
	const dir = path.join(store.shareDir(), "videos");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, `${id}.mp4`), crypto.randomBytes(bytes));
	return id;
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
		const remembered = {
			privacyLevel: "SELF_ONLY",
			allowComment: true,
			allowDuet: false,
			allowStitch: false,
			consent: { contentPreviewConfirmed: true, expressConsentGiven: true, digest: "abc" },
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

	test("consent digest invalidates whenever caption, audience, interactions, renderVariant, or accountId changes", () => {
		const base = {
			accountId: "tk-A",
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

		// Validating with stale digest fails
		const staleCheck = validateTikTokTarget(
			{
				privacyLevel: "PUBLIC_TO_EVERYONE",
				allowComment: true,
				allowDuet: false,
				allowStitch: false,
				consent: { contentPreviewConfirmed: true, expressConsentGiven: true, digest: d0 },
			},
			CAPS_A,
			30,
			{ accountId: "tk-A", renderVariant: "vertical-9:16", caption: "Original caption" },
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
			const vid = stageVideo();

			const choiceA = {
				privacyLevel: "PUBLIC_TO_EVERYONE",
				allowComment: true,
				allowDuet: true,
				allowStitch: false,
				consent: {
					contentPreviewConfirmed: true,
					expressConsentGiven: true,
					digest: tiktokConsentDigest({
						accountId: "tk-A",
						renderVariant: vid,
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
					digest: tiktokConsentDigest({
						accountId: "tk-B",
						renderVariant: vid,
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
				renderVariant: vid,
				tiktok: id === "tk-A" ? choiceA : choiceB,
			}));

			const made = runner.createLate({
				video: vid,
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
		const vidOnlyB = stageVideo();
		const [onlyB] = runner.createLate({
			video: vidOnlyB,
			project: "Only B",
			targets: [
				{
					platform: "tiktok",
					accountId: "tk-B",
					mediaDurationSec: 30,
					renderVariant: vidOnlyB,
					tiktok: {
						privacyLevel: "SELF_ONLY",
						allowComment: true,
						allowDuet: false,
						allowStitch: false,
						consent: {
							contentPreviewConfirmed: true,
							expressConsentGiven: true,
							digest: tiktokConsentDigest({
								accountId: "tk-B",
								renderVariant: vidOnlyB,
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
});
