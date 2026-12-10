import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { provider } from "@/ai/provider";
import { job as readCloudJob } from "@/cloud/server";
import { setServiceKeysForTests } from "@/studio/server/providers/services";
import {
	addWavespeedSpend,
	reconcileWavespeedSpend,
	runWavespeed,
	wavespeedAccountMark,
	wavespeedSpent,
} from "../server";

const KEY_A = "synthetic-account-A";
const KEY_B = "synthetic-account-B";
const MODEL = "wavespeed-ai/z-image/turbo";
const OUTPUT = "https://files.example/out.png";

let home: string;
let fake: ReturnType<typeof Bun.serve>;
let handle: (request: Request) => Response | Promise<Response>;
let prevEnv: Record<string, string | undefined>;
const envKeys = ["LIPSYNC_HOME", "STUDIO_TEST", "STUDIO_FAKE_NET", "STUDIO_TEST_WS_LIMIT"];

function setThrowingWavespeedKey(errorMessage = "keychain temporarily locked"): void {
	const trap: Record<string, string> = {};
	Object.defineProperty(trap, "wavespeed", {
		enumerable: true,
		get() {
			throw new Error(errorMessage);
		},
	});
	setServiceKeysForTests(trap);
}

beforeEach(() => {
	prevEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
	home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-ws-acct-id-"));
	process.env.LIPSYNC_HOME = home;
	process.env.STUDIO_TEST = "1";
	process.env.STUDIO_TEST_WS_LIMIT = "400";
	handle = () => new Response("unexpected network call", { status: 500 });
	fake = Bun.serve({ port: 0, fetch: (req) => handle(req) });
	process.env.STUDIO_FAKE_NET = fake.url.href;
	setServiceKeysForTests({ wavespeed: KEY_A });
});

afterEach(() => {
	try { fs.chmodSync(home, 0o755); } catch {}
	setServiceKeysForTests(null);
	fake.stop(true);
	fs.rmSync(home, { recursive: true, force: true });
	for (const k of envKeys) {
		if (prevEnv[k] === undefined) delete process.env[k];
		else process.env[k] = prevEnv[k];
	}
});

test("SVC-R01: replay during missing key, throwing key lookup, or key rotation never synthesizes default or double-counts", () => {
	const accountA = wavespeedAccountMark()!;
	const first = addWavespeedSpend("image", 0.25, "same-confirmed-job");
	expect(first).toMatchObject({ recorded: true, persisted: true, queued: false, health: "healthy" });

	// 1. Temporarily unavailable (empty) key
	setServiceKeysForTests({ wavespeed: "" });
	const replayEmpty = addWavespeedSpend("image", 0.25, "same-confirmed-job");
	expect(replayEmpty).toMatchObject({ recorded: false, persisted: true, queued: false, health: "healthy" });

	// 2. Throwing key lookup
	setThrowingWavespeedKey("keychain locked");
	const replayThrow = addWavespeedSpend("image", 0.25, "same-confirmed-job");
	expect(replayThrow).toMatchObject({ recorded: false, persisted: true, queued: false, health: "healthy" });

	// 3. Key rotated to account B
	setServiceKeysForTests({ wavespeed: KEY_B });
	const replayRotated = addWavespeedSpend("image", 0.25, "same-confirmed-job");
	expect(replayRotated).toMatchObject({ recorded: false, persisted: true, queued: false, health: "healthy" });

	// 4. Explicit original account A after rotation
	const replayExplicit = addWavespeedSpend("image", 0.25, "same-confirmed-job", accountA);
	expect(replayExplicit).toMatchObject({ recorded: false, persisted: true, queued: false, health: "healthy" });

	const state = wavespeedSpent();
	expect(state.total).toBe(0.25);
	expect(state.knownTotal).toBe(0.25);
	expect(state.health).toBe("healthy");
	expect(state.needsReconciliation).toBe(false);
	expect(Object.keys(state.jobs ?? {})).toEqual([`${accountA}:same-confirmed-job`]);
	expect(JSON.stringify(state)).not.toContain("default:");
});

test("SVC-R01: submit on account A, rotate to B, resume, and restart replay keeps immutable account A identity", async () => {
	const accountA = wavespeedAccountMark()!;
	let posts = 0;
	let polls = 0;
	handle = (req) => {
		if (req.method === "POST") {
			posts++;
			return Response.json({ code: 200, data: { id: "pred-rot-1", status: "created" } });
		}
		polls++;
		if (polls === 1) return new Response("busy", { status: 429, headers: { "Retry-After": "1" } });
		return Response.json({ code: 200, data: { id: "pred-rot-1", status: "completed", outputs: [OUTPUT] } });
	};

	const opts = { resumeKey: "immutable-acct-job", expectedAccount: accountA };
	await expect(runWavespeed(MODEL, { prompt: "test" }, opts)).rejects.toThrow("same prediction");
	expect(posts).toBe(1);

	// Rotate active key to account B before resuming
	setServiceKeysForTests({ wavespeed: KEY_B });
	const accountB = wavespeedAccountMark()!;
	expect(accountB).not.toBe(accountA);
	await Bun.sleep(1050);

	// Resume without passing expectedAccount so we prove the durable attempt journal preserves account A
	const answer = await provider("wavespeed").run(MODEL, { prompt: "test" }, "image", {
		resumeKey: "immutable-acct-job",
		resumeOnly: true,
	});
	expect(answer.job).toBe("pred-rot-1");
	expect(answer.account).toBe(accountA);

	// Record spend while active key is B; immutable account A must be used
	provider("wavespeed").spend("image", 0.35, answer.job, answer.account);
	const afterRecord = wavespeedSpent();
	expect(afterRecord.total).toBe(0.35);
	expect(Object.keys(afterRecord.jobs ?? {})).toEqual([`${accountA}:pred-rot-1`]);

	// Restart in a fresh process with NO key and replay both with and without explicit account
	const worker = `
		import { setServiceKeysForTests } from "@/studio/server/providers/services";
		import { addWavespeedSpend, wavespeedSpent } from "@/wavespeed/server";
		setServiceKeysForTests({ wavespeed: "" });
		const r1 = addWavespeedSpend("image", 0.35, "pred-rot-1", ${JSON.stringify(accountA)});
		const r2 = addWavespeedSpend("image", 0.35, "pred-rot-1");
		setServiceKeysForTests({ wavespeed: ${JSON.stringify(KEY_B)} });
		const r3 = addWavespeedSpend("image", 0.35, "pred-rot-1");
		console.log(JSON.stringify({ r1, r2, r3, state: wavespeedSpent() }));
	`;
	const child = Bun.spawn([process.execPath, "-e", worker], {
		env: { ...process.env, LIPSYNC_HOME: home, STUDIO_TEST: "1" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	expect(code, stderr).toBe(0);
	const parsed = JSON.parse(stdout) as {
		r1: { recorded: boolean };
		r2: { recorded: boolean };
		r3: { recorded: boolean };
		state: { total: number; jobs: Record<string, number>; needsReconciliation: boolean };
	};
	expect(parsed.r1.recorded).toBe(false);
	expect(parsed.r2.recorded).toBe(false);
	expect(parsed.r3.recorded).toBe(false);
	expect(parsed.state.total).toBe(0.35);
	expect(parsed.state.needsReconciliation).toBe(false);
	expect(Object.keys(parsed.state.jobs)).toEqual([`${accountA}:pred-rot-1`]);
});

test("SVC-R01: unrecorded job with null or throwing key lookup never creates default and preserves needsReconciliation across restart", async () => {
	const accountA = wavespeedAccountMark()!;
	expect(addWavespeedSpend("image", 0.25, "known-job").recorded).toBe(true);

	// Empty key for brand-new job
	setServiceKeysForTests({ wavespeed: "" });
	const unattrNull = addWavespeedSpend("image", 0.3, "missing-key-job");
	expect(unattrNull).toMatchObject({ recorded: false, persisted: true, queued: true, health: "needs_reconciliation" });
	expect(unattrNull.warning).toBeTruthy();

	// Duplicate call for same unattributed job does not multiply pending entries
	expect(addWavespeedSpend("image", 0.3, "missing-key-job")).toMatchObject({
		recorded: false,
		persisted: true,
		queued: true,
		health: "needs_reconciliation",
	});

	// Throwing key lookup for another brand-new job
	setThrowingWavespeedKey("secure storage error");
	const unattrThrow = addWavespeedSpend("video", 0.45, "throwing-key-job");
	expect(unattrThrow).toMatchObject({ recorded: false, persisted: true, queued: true, health: "needs_reconciliation" });

	const view = wavespeedSpent();
	expect(view.total).toBeNull();
	expect(view.knownTotal).toBe(0.25);
	expect(view.health).toBe("needs_reconciliation");
	expect(view.needsReconciliation).toBe(true);
	expect(view.pendingRecoveryCount).toBe(2);
	expect(Object.keys(view.jobs ?? {})).toEqual([`${accountA}:known-job`]);
	expect(JSON.stringify(view)).not.toContain("default:");

	// Survives full restart
	const worker = `
		import { setServiceKeysForTests } from "@/studio/server/providers/services";
		import { wavespeedSpent } from "@/wavespeed/server";
		setServiceKeysForTests({ wavespeed: "" });
		console.log(JSON.stringify(wavespeedSpent()));
	`;
	const child = Bun.spawn([process.execPath, "-e", worker], {
		env: { ...process.env, LIPSYNC_HOME: home, STUDIO_TEST: "1" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	expect(code, stderr).toBe(0);
	expect(JSON.parse(stdout)).toMatchObject({
		total: null,
		knownTotal: 0.25,
		health: "needs_reconciliation",
		needsReconciliation: true,
		pendingRecoveryCount: 2,
	});

	// Reconciling both jobs with their immutable account identity resolves the queue cleanly
	expect(addWavespeedSpend("image", 0.3, "missing-key-job", accountA)).toMatchObject({
		recorded: true,
		persisted: true,
		health: "needs_reconciliation",
	});
	expect(addWavespeedSpend("video", 0.45, "throwing-key-job", accountA)).toMatchObject({
		recorded: true,
		persisted: true,
		health: "healthy",
	});
	const resolved = reconcileWavespeedSpend();
	expect(resolved).toMatchObject({
		total: 1,
		knownTotal: 1,
		health: "healthy",
		needsReconciliation: false,
		pendingRecoveryCount: 0,
	});
	expect(fs.existsSync(path.join(home, "wavespeed-spend-recovery.ndjson"))).toBe(false);
});

test("SVC-R01 + SVC-R02: resolving an unattributed receipt never deletes a recovery journal that also has corrupt bytes", () => {
	const accountA = wavespeedAccountMark()!;
	const recoveryFile = path.join(home, "wavespeed-spend-recovery.ndjson");
	const corruptPrefix = '{"broken-json';
	fs.writeFileSync(recoveryFile, corruptPrefix, "utf8");

	setServiceKeysForTests({ wavespeed: "" });
	expect(addWavespeedSpend("image", 0.2, "unattr-with-corrupt")).toMatchObject({
		recorded: false,
		persisted: true,
		queued: true,
		health: "corrupt",
	});

	// Resolving the unattributed job commits it once, while corrupt journal bytes remain intact
	expect(addWavespeedSpend("image", 0.2, "unattr-with-corrupt", accountA)).toMatchObject({
		recorded: true,
		persisted: true,
		health: "corrupt",
	});
	expect(fs.existsSync(recoveryFile)).toBe(true);
	expect(fs.readFileSync(recoveryFile, "utf8").startsWith(corruptPrefix)).toBe(true);
	expect(wavespeedSpent()).toMatchObject({
		total: null,
		knownTotal: 0.2,
		health: "corrupt",
		needsReconciliation: true,
		pendingRecoveryCount: 0,
	});
});

test("SVC-R01: cloud JobMeta restart reconciliation uses saved account even when active key is missing or rotated", () => {
	const accountA = wavespeedAccountMark()!;
	const resultsDir = path.join(home, "ai-results");
	fs.mkdirSync(resultsDir, { recursive: true });
	const jobId = "gen-v2-0123456789abcdef0123456789abcdef";
	const mediaFile = `${jobId}-0.png`;
	fs.writeFileSync(path.join(resultsDir, mediaFile), "synthetic-png");
	fs.writeFileSync(
		path.join(resultsDir, `${jobId}.json`),
		JSON.stringify({
			kind: "image",
			model: "QA Model",
			api: "wavespeed",
			task: "image",
			account: accountA,
			cost: 0.15,
			spent: false,
			job: "cloud-meta-job-1",
			state: "succeeded",
			files: [{ filename: mediaFile, name: "AI test.png", kind: "image" }],
		}),
	);

	// Clear the active key before cloud job reconciliation runs
	setServiceKeysForTests({ wavespeed: "" });
	const view = readCloudJob(jobId);
	expect(view.state).toBe("succeeded");
	const spend = wavespeedSpent();
	expect(spend.total).toBe(0.15);
	expect(spend.needsReconciliation).toBe(false);
	expect(Object.keys(spend.jobs ?? {})).toEqual([`${accountA}:cloud-meta-job-1`]);
	expect(JSON.stringify(spend)).not.toContain("default:");
});
