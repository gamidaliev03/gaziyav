import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET, POST } from "../[...path]/route";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-share-routes-"));
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

let store: typeof import("@/share/server/store");
let posts: typeof import("@/share/server/posts");

function reqJson(route: string, body: unknown) {
	return POST(
		new Request(`http://localhost/api/share/${route}`, {
			method: "POST",
			headers: { Host: "localhost", "X-Studio": "1", "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}),
		{ params: Promise.resolve({ path: route.split("/") }) },
	);
}

function reqGet(route: string) {
	return GET(
		new Request(`http://localhost/api/share/${route}`, {
			method: "GET",
			headers: { Host: "localhost" },
		}),
		{ params: Promise.resolve({ path: route.split("/") }) },
	);
}

beforeAll(async () => {
	process.env.LIPSYNC_HOME = home;
	store = await import("@/share/server/store");
	posts = await import("@/share/server/posts");
});

afterEach(() => {
	posts.resetSchedulerForTest();
	fs.rmSync(store.shareDir(), { recursive: true, force: true });
});

afterAll(() => {
	fs.rmSync(home, { recursive: true, force: true });
});

describe("Share API routes: leases, covers, explicit intents, and storage recovery", () => {
	test("video upload returns leaseId + checksum; renew & release routes manage staging lease lifecycle", async () => {
		const videoBytes = crypto.randomBytes(2048);
		const uploadRes = await POST(
			new Request("http://localhost/api/share/video?intentId=intent-route-1", {
				method: "POST",
				headers: { Host: "localhost", "X-Studio": "1", "Content-Type": "video/mp4" },
				body: videoBytes,
			}),
			{ params: Promise.resolve({ path: ["video"] }) },
		);
		expect(uploadRes.status).toBe(200);
		const uploaded = (await uploadRes.json()) as { id: string; leaseId: string; checksum: string };
		expect(uploaded.id).toBeTruthy();
		expect(uploaded.leaseId).toBeTruthy();
		expect(uploaded.checksum).toBe(crypto.createHash("sha256").update(videoBytes).digest("hex"));

		const renewRes = await reqJson("video/renew", { ids: [uploaded.id] });
		expect(renewRes.status).toBe(200);

		const releaseRes = await reqJson("video/release", { ids: [uploaded.id] });
		expect(releaseRes.status).toBe(200);
		expect(store.getVideoLease(uploaded.id)?.state).toBe("released");
	});

	test("cover upload validates JPEG magic bytes and returns id + checksum", async () => {
		const badRes = await POST(
			new Request("http://localhost/api/share/cover", {
				method: "POST",
				headers: { Host: "localhost", "X-Studio": "1", "Content-Type": "image/jpeg" },
				body: Buffer.from("not-jpeg"),
			}),
			{ params: Promise.resolve({ path: ["cover"] }) },
		);
		expect(badRes.status).toBe(400);

		const okRes = await POST(
			new Request("http://localhost/api/share/cover", {
				method: "POST",
				headers: { Host: "localhost", "X-Studio": "1", "Content-Type": "image/jpeg" },
				body: JPEG,
			}),
			{ params: Promise.resolve({ path: ["cover"] }) },
		);
		expect(okRes.status).toBe(200);
		const body = (await okRes.json()) as { id: string; checksum: string };
		expect(body.id).toBeTruthy();
		expect(body.checksum).toBe(crypto.createHash("sha256").update(JPEG).digest("hex"));
	});

	test("state exposes corrupt storageHealth with backupPosts and /recover restores cleanly", async () => {
		const vid = crypto.randomUUID();
		fs.mkdirSync(path.join(store.shareDir(), "videos"), { recursive: true });
		fs.writeFileSync(path.join(store.shareDir(), "videos", `${vid}.mp4`), Buffer.from("video"));
		store.writePosts([
			{
				id: "keep-1",
				platform: "instagram",
				video: vid,
				project: "P",
				title: "",
				caption: "C",
				tags: [],
				privacy: "public",
				at: Date.now() + 3600_000,
				intent: { kind: "schedule", scheduledFor: Date.now() + 3600_000 },
				native: false,
				state: "scheduled",
				progress: 0,
				createdAt: Date.now(),
			},
		]);
		// Corrupt posts.json
		fs.writeFileSync(path.join(store.shareDir(), "posts.json"), "{truncated");

		const stateRes = await reqGet("state");
		expect(stateRes.status).toBe(200);
		const state = (await stateRes.json()) as { storageHealth: { status: string; backupAvailable?: boolean }; backupPosts?: Array<{ id: string }> };
		expect(state.storageHealth.status).toBe("corrupt");
		expect(state.storageHealth.backupAvailable).toBe(true);
		expect(state.backupPosts?.[0]?.id).toBe("keep-1");

		const recoverRes = await reqJson("recover", { action: "restore-backup" });
		expect(recoverRes.status).toBe(200);
		const recovered = (await recoverRes.json()) as { posts: Array<{ id: string }>; storageHealth: { status: string } };
		expect(recovered.storageHealth.status).toBe("ok");
		expect(recovered.posts.map((p) => p.id)).toEqual(["keep-1"]);
	});

	test("local post route rejects short schedule lead times instead of downgrading to immediate queued", async () => {
		const vid = crypto.randomUUID();
		fs.mkdirSync(path.join(store.shareDir(), "videos"), { recursive: true });
		fs.writeFileSync(path.join(store.shareDir(), "videos", `${vid}.mp4`), Buffer.from("video"));

		const res = await reqJson("post", {
			video: vid,
			project: "Short Schedule",
			platforms: ["instagram"],
			text: { title: "", description: "hello", hashtags: "" },
			intent: { kind: "schedule", scheduledFor: Date.now() + 30_000 },
		});
		expect(res.status).toBe(400);
		expect(store.readPosts().length).toBe(0);
	});
});
