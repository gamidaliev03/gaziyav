import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PostState } from "../types";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc03-"));
let store: typeof import("../server/store");
let posts: typeof import("../server/posts");

function makeRow(index: number, state: PostState, video?: string) {
	return {
		id: `post-${String(index).padStart(4, "0")}`,
		platform: "youtube" as const,
		video: video ?? crypto.randomUUID(),
		project: `Project ${index}`,
		title: `Title ${index}`,
		caption: `Caption ${index}`,
		tags: [],
		privacy: "public" as const,
		at: state === "scheduled" ? Date.now() + 3600_000 + index * 1000 : null,
		intent: state === "scheduled" ? ({ kind: "schedule", scheduledFor: Date.now() + 3600_000 + index * 1000 } as const) : ({ kind: "now" } as const),
		native: false,
		state,
		progress: state === "done" ? 1 : 0,
		via: "late" as const,
		accountId: "yt-1",
		remoteId: `remote-${index}`,
		revision: 1,
		createdAt: Date.now() - index * 1000,
	};
}

beforeAll(async () => {
	process.env.LIPSYNC_HOME = home;
	store = await import("../server/store");
	posts = await import("../server/posts");
});

afterEach(() => {
	posts.resetSchedulerForTest();
	fs.rmSync(store.shareDir(), { recursive: true, force: true });
});

afterAll(() => {
	fs.rmSync(home, { recursive: true, force: true });
});

describe("SVC-03: Preserve every active post across queue compaction & corruption", () => {
	test("preserves all 61 and all 500 active/pending/scheduled/retryable posts across write + restart", () => {
		// 60 scheduled + 1 prepended scheduled => all 61 must survive
		const sixty = Array.from({ length: 60 }, (_, i) => makeRow(i + 1, "scheduled"));
		store.writePosts(sixty);
		const prepended = makeRow(0, "scheduled");
		store.writePosts([prepended, ...store.readPosts()]);
		const after61 = store.readPosts();
		expect(after61.length).toBe(61);
		expect(after61.some((p) => p.id === "post-0000")).toBe(true);
		expect(after61.some((p) => p.id === "post-0060")).toBe(true);

		// 500 unresolved/retryable posts + 80 terminal posts => all 500 active + 60 newest terminal = 560
		const activeStates: PostState[] = ["scheduled", "queued", "uploading", "paused", "cancelling", "failed"];
		const active500 = Array.from({ length: 500 }, (_, i) => makeRow(i, activeStates[i % activeStates.length]));
		const terminal80 = Array.from({ length: 80 }, (_, i) => makeRow(1000 + i, i % 2 === 0 ? "done" : "cancelled"));
		store.writePosts([...active500, ...terminal80]);

		// Simulate restart
		posts.resetSchedulerForTest();
		const reloaded = store.readPosts();
		expect(reloaded.length).toBe(500 + store.TERMINAL_HISTORY_LIMIT);
		for (const row of active500) {
			expect(reloaded.some((p) => p.id === row.id)).toBe(true);
		}
		// Only the newest 60 terminal rows are kept
		expect(reloaded.filter((p) => p.id.startsWith("post-1")).length).toBe(store.TERMINAL_HISTORY_LIMIT);
		expect(reloaded.some((p) => p.id === "post-1000")).toBe(true);
		expect(reloaded.some((p) => p.id === "post-1059")).toBe(true);
		expect(reloaded.some((p) => p.id === "post-1060")).toBe(false);
	});

	test("with only terminal rows, retains exact documented history limit (60)", () => {
		const terminal90 = Array.from({ length: 90 }, (_, i) => makeRow(i, i % 2 === 0 ? "done" : "cancelled"));
		store.writePosts(terminal90);
		const reloaded = store.readPosts();
		expect(reloaded.length).toBe(store.TERMINAL_HISTORY_LIMIT);
		expect(reloaded[0].id).toBe("post-0000");
		expect(reloaded[59].id).toBe("post-0059");
	});

	test("distinguishes missing file on first run from malformed/truncated JSON; halts pruning & preserves media and backup", () => {
		// First run: missing file
		const firstRead = store.readPostsSafe();
		expect(firstRead.health).toEqual({ status: "missing" });
		expect(firstRead.posts).toEqual([]);

		// Write healthy queue with a fixture video on disk
		const vid = crypto.randomUUID();
		const videosDir = path.join(store.shareDir(), "videos");
		fs.mkdirSync(videosDir, { recursive: true });
		const videoFile = path.join(videosDir, `${vid}.mp4`);
		const payloadBytes = crypto.randomBytes(4096);
		fs.writeFileSync(videoFile, payloadBytes);

		const row = makeRow(1, "scheduled", vid);
		store.writePosts([row]);
		expect(store.readPostsSafe().health.status).toBe("ok");

		// Truncate posts.json halfway to simulate crash/corruption
		const postsPath = path.join(store.shareDir(), "posts.json");
		const fullJson = fs.readFileSync(postsPath, "utf8");
		const truncated = fullJson.slice(0, Math.floor(fullJson.length / 2));
		fs.writeFileSync(postsPath, truncated);

		// Reading reports corrupt with backup available
		const corruptRead = store.readPostsSafe();
		expect(corruptRead.health.status).toBe("corrupt");
		if (corruptRead.health.status === "corrupt") {
			expect(corruptRead.health.backupAvailable).toBe(true);
			expect(corruptRead.health.backupCount).toBe(1);
		}

		// Restarting scheduler and running pruneVideos must NOT delete the video or overwrite posts.json!
		posts.resetSchedulerForTest();
		posts.startScheduler();
		store.pruneVideos([]);
		expect(fs.existsSync(videoFile)).toBe(true);
		expect(fs.readFileSync(videoFile)).toEqual(payloadBytes);
		expect(fs.readFileSync(postsPath, "utf8")).toBe(truncated);

		// writePosts refuses to blindly overwrite corrupted storage
		expect(() => store.writePosts([])).toThrow(/corrupted/i);
		expect(fs.readFileSync(postsPath, "utf8")).toBe(truncated);

		// Recovery restores last-good backup and preserves forensic copy
		const recovered = store.recoverPostsStore("restore-backup");
		expect(recovered.length).toBe(1);
		expect(recovered[0].id).toBe(row.id);
		expect(store.readPostsSafe().health.status).toBe("ok");
		expect(fs.existsSync(videoFile)).toBe(true);
	});
});
