import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../server/store";

let home: string;
let now: number;
let previousHome: string | undefined;
let previousTest: string | undefined;

beforeEach(() => {
	previousHome = process.env.LIPSYNC_HOME;
	previousTest = process.env.STUDIO_TEST;
	home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-lease-registry-durability-"));
	process.env.LIPSYNC_HOME = home;
	process.env.STUDIO_TEST = "1";
	now = Date.UTC(2026, 11, 1);
	store.setStoreClockForTest(() => now);
	store.resetStoreBootTimeForTest(now);
});

afterEach(() => {
	store.setStoreClockForTest(null);
	fs.rmSync(home, { recursive: true, force: true });
	if (previousHome === undefined) delete process.env.LIPSYNC_HOME;
	else process.env.LIPSYNC_HOME = previousHome;
	if (previousTest === undefined) delete process.env.STUDIO_TEST;
	else process.env.STUDIO_TEST = previousTest;
});

const registry = () => path.join(store.shareDir(), "video-leases.json");
const backup = () => registry() + ".bak";
const save = (text = "synthetic-mp4") => store.saveVideo(new Response(text).body, false);
const quarantines = () => fs.readdirSync(store.shareDir()).filter((name) => name.startsWith("video-leases.json") && name.includes(".corrupt-"));
function expectOriginalPreserved(bytes: string, source = "video-leases.json") {
	const matches = quarantines().filter((name) => name.startsWith(source + ".corrupt-"));
	expect(matches.length).toBe(1);
	expect(fs.readFileSync(path.join(store.shareDir(), matches[0]), "utf8")).toBe(bytes);
}

for (const damaged of ['{"truncated":', "[]", '{"unknown":{"state":"staged"}}']) {
	test(`SVC-R03: corrupt registry ${damaged} is preserved and repaired once, with bounded artifact protection`, async () => {
		const a = await save("A");
		const b = await save("B");
		const originalA = store.getVideoLease(a.id)!;
		fs.writeFileSync(registry(), damaged);
		expect(store.getVideoLeaseStoreHealth().status).toBe("corrupt");
		store.pruneVideos([]);
		expectOriginalPreserved(damaged);
		expect(store.getVideoLeaseStoreHealth().status).toBe("ok");
		expect(fs.existsSync(a.path)).toBe(true);
		expect(fs.existsSync(b.path)).toBe(true);
		expect(store.getVideoLease(a.id)?.leaseId).toBe(originalA.leaseId);
		const expiry = store.getVideoLease(a.id)!.expiresAt;
		now += 60_000;
		store.pruneVideos([]);
		expect(store.getVideoLease(a.id)!.expiresAt).toBe(expiry);
		expect(quarantines().length).toBe(1);
		now = expiry + store.RESTART_GRACE_MS + 1;
		store.pruneVideos([]);
		expect(fs.existsSync(a.path)).toBe(false);
		expect(fs.existsSync(b.path)).toBe(false);
		expect(store.listVideoLeases()).toEqual([]);
		expectOriginalPreserved(damaged);
	});
}

test("SVC-R03: invalid middle record and stale backup preserve valid records and protect a newer unregistered artifact", async () => {
	const a = await save("A");
	const aOnly = fs.readFileSync(registry(), "utf8");
	const b = await save("B");
	const c = await save("C");
	const before = JSON.parse(fs.readFileSync(registry(), "utf8"));
	const cLeaseId = before[c.id].leaseId;
	before[b.id].expiresAt = "invalid-number";
	const damaged = JSON.stringify(before);
	fs.writeFileSync(registry(), damaged);
	fs.writeFileSync(backup(), aOnly);
	store.pruneVideos([]);
	expectOriginalPreserved(damaged);
	expect([a.path, b.path, c.path].every((file) => fs.existsSync(file))).toBe(true);
	expect(store.getVideoLease(c.id)?.leaseId).toBe(cLeaseId);
	expect(store.getVideoLease(b.id)).toMatchObject({ videoId: b.id, state: "staged", expiresAt: now + store.STAGING_LEASE_TTL_MS });
	store.assertVideoLeasesValid([a.id, b.id, c.id]);
});

test("SVC-R03: missing registry and corrupt backup reconstruct protection without deleting diagnostic bytes", async () => {
	const a = await save("A");
	const badBackup = '{"broken-backup":';
	fs.writeFileSync(backup(), badBackup);
	fs.rmSync(registry());
	store.pruneVideos([]);
	expect(fs.existsSync(a.path)).toBe(true);
	expectOriginalPreserved(badBackup, "video-leases.json.bak");
	expect(store.getVideoLease(a.id)?.state).toBe("staged");
	expect(store.getVideoLeaseStoreHealth().status).toBe("ok");
});

test("SVC-R03: unreadable registry stops deletion until storage becomes readable, then cleanup can recover", async () => {
	const a = await save("A");
	fs.rmSync(registry());
	fs.mkdirSync(registry());
	now += store.STAGING_LEASE_TTL_MS + store.RESTART_GRACE_MS + 1;
	store.pruneVideos([]);
	expect(store.getVideoLeaseStoreHealth().status).toBe("unreadable");
	expect(fs.existsSync(a.path)).toBe(true);
	expect(() => store.renewVideoLease(a.id)).toThrow();
	fs.rmdirSync(registry());
	store.pruneVideos([]);
	const once = store.getVideoLease(a.id)!;
	expect(once.expiresAt).toBe(now + store.STAGING_LEASE_TTL_MS);
	now = once.expiresAt + 1;
	store.pruneVideos([]);
	expect(fs.existsSync(a.path)).toBe(false);
});

test("SVC-R03: ENOSPC while preserving or replacing corrupt registry never deletes artifacts and retries do not multiply quarantines", async () => {
	const a = await save("A");
	const damaged = "{broken-registry";
	fs.writeFileSync(registry(), damaged);
	const write = fs.writeFileSync;
	const noQuarantineSpace = spyOn(fs, "writeFileSync").mockImplementation((file, data, options) => {
		if (String(file).includes("video-leases.json.corrupt-")) {
			write(file, Buffer.from(String(data)).subarray(0, 3), options);
			throw Object.assign(new Error("synthetic partial-write ENOSPC"), { code: "ENOSPC" });
		}
		return write(file, data, options);
	});
	try {
		store.pruneVideos([]);
		expect(fs.existsSync(a.path)).toBe(true);
		expect(fs.readFileSync(registry(), "utf8")).toBe(damaged);
		expect(quarantines()).toEqual([]);
	} finally {
		noQuarantineSpace.mockRestore();
	}
	const rename = fs.renameSync;
	const noRegistrySpace = spyOn(fs, "renameSync").mockImplementation((from, to) => {
		if (String(to) === registry()) throw Object.assign(new Error("synthetic ENOSPC"), { code: "ENOSPC" });
		return rename(from, to);
	});
	try {
		store.pruneVideos([]);
		store.pruneVideos([]);
		expect(fs.existsSync(a.path)).toBe(true);
		expect(fs.readFileSync(registry(), "utf8")).toBe(damaged);
		expectOriginalPreserved(damaged);
		expect(fs.readdirSync(store.shareDir()).filter((name) => name.endsWith(".tmp"))).toEqual([]);
	} finally {
		noRegistrySpace.mockRestore();
	}
	store.pruneVideos([]);
	expect(store.getVideoLeaseStoreHealth().status).toBe("ok");
	const expiry = store.getVideoLease(a.id)!.expiresAt;
	now = expiry + store.RESTART_GRACE_MS + 1;
	store.pruneVideos([]);
	expect(fs.existsSync(a.path)).toBe(false);
	expectOriginalPreserved(damaged);
});

test("SVC-R03: repair between overlapping export streams preserves both leases and explicit cancellation still collects only its file", async () => {
	const a = await save("A");
	let finish!: () => void;
	let started!: () => void;
	const ready = new Promise<void>((resolve) => { started = resolve; });
	const slow = new ReadableStream<Uint8Array>({
		async start(controller) {
			controller.enqueue(new TextEncoder().encode("B-prefix"));
			started();
			await new Promise<void>((resolve) => { finish = resolve; });
			controller.enqueue(new TextEncoder().encode("-B-suffix"));
			controller.close();
		},
	});
	const pendingB = store.saveVideo(slow, false, { intentId: "overlapping-B" });
	await ready;
	fs.writeFileSync(registry(), '{"partial-tail":');
	store.pruneVideos([]);
	const c = await save("C");
	store.releaseVideoLease(a.id);
	store.pruneVideos([]);
	expect(fs.existsSync(a.path)).toBe(false);
	expect(fs.existsSync(c.path)).toBe(true);
	now += 10 * 60_000;
	finish();
	const b = await pendingB;
	expect(fs.readFileSync(b.path, "utf8")).toBe("B-prefix-B-suffix");
	expect(fs.existsSync(c.path)).toBe(true);
	expect(store.getVideoLease(b.id)).toMatchObject({ state: "staged", intentId: "overlapping-B" });
	expect(store.getVideoLease(c.id)?.state).toBe("staged");
	store.assertVideoLeasesValid([b.id, c.id]);
	store.releaseVideoLease(b.id);
	store.pruneVideos([]);
	expect(fs.existsSync(b.path)).toBe(false);
	expect(fs.existsSync(c.path)).toBe(true);
});

test("SVC-R03: one-time repair expiry survives process restart and does not turn into a permanent disk leak", async () => {
	const a = await save("A");
	fs.writeFileSync(registry(), '{"cut-tail":');
	store.pruneVideos([]);
	const expiry = store.getVideoLease(a.id)!.expiresAt;
	const run = async (time: number) => {
		const worker = `import { pruneVideos, setStoreClockForTest, resetStoreBootTimeForTest, getVideoLease } from "@/share/server/store"; import fs from "node:fs"; setStoreClockForTest(() => ${time}); resetStoreBootTimeForTest(${now}); pruneVideos([]); console.log(JSON.stringify({ exists: fs.existsSync(${JSON.stringify(a.path)}), lease: getVideoLease(${JSON.stringify(a.id)}) ?? null }));`;
		const child = Bun.spawn([process.execPath, "-e", worker], { env: { ...process.env, STUDIO_TEST: "1", LIPSYNC_HOME: home }, stdout: "pipe", stderr: "pipe" });
		const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		expect(exit, stderr).toBe(0);
		return JSON.parse(stdout) as { exists: boolean; lease: { expiresAt: number } | null };
	};
	expect(await run(now + 60_000)).toMatchObject({ exists: true, lease: { expiresAt: expiry } });
	expect(await run(expiry + store.RESTART_GRACE_MS + 1)).toEqual({ exists: false, lease: null });
});

test("SVC-R03: corrupt post references continue to block cleanup even when the lease registry needs repair", async () => {
	const a = await save("A");
	store.releaseVideoLease(a.id);
	fs.writeFileSync(path.join(store.shareDir(), "posts.json"), "{broken-posts");
	fs.writeFileSync(registry(), "{broken-leases");
	now += store.STAGING_LEASE_TTL_MS + store.RESTART_GRACE_MS + 1;
	store.pruneVideos([]);
	expect(fs.existsSync(a.path)).toBe(true);
	expect(fs.readFileSync(registry(), "utf8")).toBe("{broken-leases");
});
