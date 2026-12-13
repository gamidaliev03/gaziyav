import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveGenerationBackend } from "@/ai/backend-settings";
import { spent } from "@/fal/server";
import { setServiceKeysForTests } from "@/studio/server/providers/services";
import {
	addWavespeedSpend,
	fetchWavespeedResult,
	reconcileWavespeedSpend,
	wavespeedSpent,
} from "../server";

let home: string;
let fake: ReturnType<typeof Bun.serve>;
let prevEnv: Record<string, string | undefined>;
const envKeys = ["LIPSYNC_HOME", "STUDIO_TEST", "STUDIO_FAKE_NET"];

beforeEach(() => {
	prevEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
	home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-ws-spend-"));
	process.env.LIPSYNC_HOME = home;
	process.env.STUDIO_TEST = "1";
	fake = Bun.serve({
		port: 0,
		fetch: () => new Response(Buffer.from("paid-media-payload"), { status: 200 }),
	});
	process.env.STUDIO_FAKE_NET = fake.url.href;
	setServiceKeysForTests({ wavespeed: "ws-account-a-key" });
	saveGenerationBackend("wavespeed");
});

afterEach(() => {
	// Ensure permissions restored before cleanup
	try { fs.chmodSync(home, 0o755); } catch {}
	setServiceKeysForTests(null);
	fake.stop(true);
	fs.rmSync(home, { recursive: true, force: true });
	for (const k of envKeys) {
		if (prevEnv[k] === undefined) delete process.env[k];
		else process.env[k] = prevEnv[k];
	}
});

test("SVC-13: distinguishes first_use, healthy, corrupt, and preserves unreadable ledger across recovery, restart, and replay", async () => {
	const primaryFile = path.join(home, "wavespeed-spend.json");
	const recoveryFile = path.join(home, "wavespeed-spend-recovery.ndjson");

	// 1. Genuine first use
	const initial = wavespeedSpent();
	expect(initial.health).toBe("first_use");
	expect(initial.total).toBe(0);
	expect(initial.needsReconciliation).toBe(false);

	// 2. Record $0.25 receipt for job A
	const r1 = addWavespeedSpend("image", 0.25, "job-a");
	expect(r1).toMatchObject({ recorded: true, persisted: true, queued: false, health: "healthy" });
	expect(wavespeedSpent()).toMatchObject({ health: "healthy", total: 0.25, needsReconciliation: false });
	const validSnapshot = fs.readFileSync(primaryFile, "utf8");

	// 3. Corrupt primary JSON
	const corruptPayload = "{broken-json-truncated";
	fs.writeFileSync(primaryFile, corruptPayload, "utf8");

	// Reading corrupt ledger must NEVER report $0!
	const corruptView = wavespeedSpent();
	expect(corruptView.health).toBe("corrupt");
	expect(corruptView.total).toBeNull();
	expect(corruptView.needsReconciliation).toBe(true);
	expect(corruptView.warning).toBeTruthy();

	// fal/server.ts spent() must never serialize 0 on read failure
	const falView = spent();
	expect(Number.isNaN(falView.total)).toBe(true);
	expect(falView.confirmedTotal).toBeNull();
	expect(falView.health).toBe("corrupt");
	expect(JSON.parse(JSON.stringify(falView)).total).toBeNull();

	// 4. Record $0.20 receipt for job B while primary is corrupt:
	//    - corrupt primary file MUST be preserved byte-for-byte
	//    - job B stored in independent durable recovery queue
	const r2 = addWavespeedSpend("image", 0.2, "job-b");
	expect(r2).toMatchObject({ recorded: true, persisted: true, queued: true, health: "corrupt" });
	expect(fs.readFileSync(primaryFile, "utf8")).toBe(corruptPayload);
	expect(fs.existsSync(recoveryFile)).toBe(true);

	const queuedView = wavespeedSpent();
	expect(queuedView.health).toBe("corrupt");
	expect(queuedView.total).toBeNull();
	expect(queuedView.knownTotal).toBeCloseTo(0.2, 6);
	expect(queuedView.pendingRecoveryCount).toBe(1);
	expect(queuedView.needsReconciliation).toBe(true);

	// Paid media remains downloadable even while spend file is corrupt
	const dest = path.join(home, "paid-output.png");
	await fetchWavespeedResult("https://files.example/out.png", dest);
	expect(fs.readFileSync(dest, "utf8")).toBe("paid-media-payload");

	// 5. Restore primary snapshot ($0.25) and simulate a full process restart + replay of both jobs
	fs.writeFileSync(primaryFile, validSnapshot, "utf8");
	const worker = `
		import { setServiceKeysForTests } from "@/studio/server/providers/services";
		import { addWavespeedSpend, reconcileWavespeedSpend, wavespeedSpent } from "@/wavespeed/server";
		setServiceKeysForTests({ wavespeed: "ws-account-a-key" });
		const reconciled = reconcileWavespeedSpend();
		// Replay both jobs after restart — neither may double-count
		addWavespeedSpend("image", 0.25, "job-a");
		addWavespeedSpend("image", 0.2, "job-b");
		const afterReplay = wavespeedSpent();
		console.log(JSON.stringify({ reconciled, afterReplay }));
	`;
	const child = Bun.spawn([process.execPath, "-e", worker], {
		env: { ...process.env, LIPSYNC_HOME: home, STUDIO_TEST: "1" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	expect(exitCode, stderr).toBe(0);
	const parsed = JSON.parse(stdout) as {
		reconciled: { total: number; health: string; needsReconciliation: boolean };
		afterReplay: { total: number; health: string; needsReconciliation: boolean; pendingRecoveryCount: number };
	};
	expect(parsed.reconciled.health).toBe("healthy");
	expect(parsed.reconciled.total).toBeCloseTo(0.45, 6);
	expect(parsed.afterReplay.health).toBe("healthy");
	expect(parsed.afterReplay.total).toBeCloseTo(0.45, 6);
	expect(parsed.afterReplay.needsReconciliation).toBe(false);
	expect(parsed.afterReplay.pendingRecoveryCount).toBe(0);
	expect(fs.existsSync(recoveryFile)).toBe(false);
});

test("SVC-13: distinguishes unreadable primary ledger (EISDIR) and exposes unsaved receipts on read-only directory while keeping media available", async () => {
	// 1. Unreadable primary path (directory where file expected -> EISDIR, works regardless of UID)
	const dirLedgerHome = fs.mkdtempSync(path.join(os.tmpdir(), "gz-ws-eisdir-"));
	try {
		process.env.LIPSYNC_HOME = dirLedgerHome;
		fs.mkdirSync(path.join(dirLedgerHome, "wavespeed-spend.json"));
		const unread = wavespeedSpent();
		expect(unread.health).toBe("unreadable");
		expect(unread.total).toBeNull();
		expect(unread.needsReconciliation).toBe(true);
	} finally {
		fs.rmSync(dirLedgerHome, { recursive: true, force: true });
	}

	// 2. Read-only directory (simulated write failure / disk full):
	//    addWavespeedSpend never throws, exposes visible unsaved-receipt state, and media remains downloadable.
	const roHome = fs.mkdtempSync(path.join(os.tmpdir(), "gz-ws-ro-"));
	const mediaOutDir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-ws-media-"));
	try {
		process.env.LIPSYNC_HOME = roHome;
		addWavespeedSpend("image", 0.25, "job-before-ro");
		const beforeBytes = fs.readFileSync(path.join(roHome, "wavespeed-spend.json"), "utf8");

		fs.chmodSync(roHome, 0o555);
		const failedWrite = addWavespeedSpend("video", 0.3, "job-during-ro");
		expect(failedWrite.persisted).toBe(false);
		expect(failedWrite.health).toBe("write_failed");
		expect(failedWrite.warning).toBeTruthy();

		// Primary file bytes untouched
		expect(fs.readFileSync(path.join(roHome, "wavespeed-spend.json"), "utf8")).toBe(beforeBytes);

		// Visible unsaved-receipt state
		const status = wavespeedSpent();
		expect(status.health).toBe("write_failed");
		expect(status.needsReconciliation).toBe(true);
		expect(status.unsavedReceiptCount).toBe(1);
		expect(status.knownTotal).toBeCloseTo(0.55, 6);

		// Completed media remains retrievable despite ledger write failure
		const mediaPath = path.join(mediaOutDir, "clip.mp4");
		await fetchWavespeedResult("https://files.example/clip.mp4", mediaPath);
		expect(fs.readFileSync(mediaPath, "utf8")).toBe("paid-media-payload");

		// Once directory becomes writable again, reconciliation flushes cleanly without double counting
		fs.chmodSync(roHome, 0o755);
		const healed = reconcileWavespeedSpend();
		expect(healed.health).toBe("healthy");
		expect(healed.needsReconciliation).toBe(false);
		expect(healed.unsavedReceiptCount).toBe(0);
		expect(healed.total).toBeCloseTo(0.55, 6);
	} finally {
		try { fs.chmodSync(roHome, 0o755); } catch {}
		fs.rmSync(roHome, { recursive: true, force: true });
		fs.rmSync(mediaOutDir, { recursive: true, force: true });
	}
});
