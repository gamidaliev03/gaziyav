import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setServiceKeysForTests } from "@/studio/server/providers/services";
import { addWavespeedSpend, reconcileWavespeedSpend, wavespeedSpent } from "../server";

let home: string;
let previousHome: string | undefined;
let previousTest: string | undefined;

beforeEach(() => {
	previousHome = process.env.LIPSYNC_HOME;
	previousTest = process.env.STUDIO_TEST;
	home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-spend-journal-durability-"));
	process.env.LIPSYNC_HOME = home;
	process.env.STUDIO_TEST = "1";
	setServiceKeysForTests({ wavespeed: "synthetic-durability-account" });
});

afterEach(() => {
	setServiceKeysForTests(null);
	fs.rmSync(home, { recursive: true, force: true });
	if (previousHome === undefined) delete process.env.LIPSYNC_HOME;
	else process.env.LIPSYNC_HOME = previousHome;
	if (previousTest === undefined) delete process.env.STUDIO_TEST;
	else process.env.STUDIO_TEST = previousTest;
});

function seed() {
	expect(addWavespeedSpend("image", 0.25, "seed").persisted).toBe(true);
	const primary = path.join(home, "wavespeed-spend.json");
	const journal = path.join(home, "wavespeed-spend-recovery.ndjson");
	const snapshot = fs.readFileSync(primary, "utf8");
	const account = (Object.values(JSON.parse(snapshot).receipts)[0] as { account: string }).account;
	const row = (job: string, usd: number) => JSON.stringify({ account, job, task: "image", usd, at: 1 });
	return { primary, journal, snapshot, row };
}

for (const position of ["prefix", "middle", "tail"] as const) {
	test(`SVC-R02: corrupt ${position} is preserved while valid receipts merge once and the total remains unknown`, () => {
		const { primary, journal, row } = seed();
		const invalid = '{"account":"partial","usd":0.';
		const rows = [row("recovered-b", 0.2), row("recovered-c", 0.3)];
		rows.splice(position === "prefix" ? 0 : position === "middle" ? 1 : 2, 0, invalid);
		const damaged = rows.join("\n");
		fs.writeFileSync(journal, damaged);
		const first = reconcileWavespeedSpend();
		expect(first).toMatchObject({ health: "corrupt", total: null, needsReconciliation: true, pendingRecoveryCount: 0 });
		expect(first.knownTotal).toBeCloseTo(0.75, 6);
		expect(fs.readFileSync(journal, "utf8")).toBe(damaged);
		const primaryAfterMerge = fs.readFileSync(primary, "utf8");
		const second = wavespeedSpent();
		expect(second.knownTotal).toBeCloseTo(0.75, 6);
		expect(second.total).toBeNull();
		expect(fs.readFileSync(primary, "utf8")).toBe(primaryAfterMerge);
		expect(fs.readFileSync(journal, "utf8")).toBe(damaged);

		const additional = addWavespeedSpend("image", 0.4, "new-d");
		expect(additional).toMatchObject({ recorded: true, persisted: true, health: "corrupt" });
		expect(fs.readFileSync(journal, "utf8")).toBe(damaged);
		expect(wavespeedSpent()).toMatchObject({ total: null, knownTotal: 1.15, needsReconciliation: true });
		expect(addWavespeedSpend("image", 0.4, "new-d")).toMatchObject({ recorded: false, health: "corrupt" });
		// Explicitly repairing the unknown receipt makes reconciliation complete; already
		// committed rows are replayed from the same journal without counting them twice.
		fs.writeFileSync(journal, damaged.replace(invalid, row("repaired-unknown", 0.1)));
		expect(reconcileWavespeedSpend()).toMatchObject({ total: 1.25, knownTotal: 1.25, health: "healthy", needsReconciliation: false });
		expect(fs.existsSync(journal)).toBe(false);
		expect(wavespeedSpent().knownTotal).toBe(1.25);
	});
}

test("SVC-R02: append after a partial tail keeps every old byte and gives the next valid receipt its own line", () => {
	const { primary, journal, snapshot, row } = seed();
	const damaged = row("recovered-b", 0.2) + '\n{"account":"cut-tail","usd":0.';
	fs.writeFileSync(journal, damaged);
	fs.writeFileSync(primary, "{broken-primary");
	expect(addWavespeedSpend("image", 0.3, "new-c")).toMatchObject({ recorded: true, persisted: true, queued: true, health: "corrupt" });
	const afterAppend = fs.readFileSync(journal, "utf8");
	expect(afterAppend.startsWith(damaged + "\n")).toBe(true);
	expect(JSON.parse(afterAppend.slice(damaged.length + 1))).toMatchObject({ job: "new-c", usd: 0.3 });
	expect(fs.readFileSync(primary, "utf8")).toBe("{broken-primary");
	fs.writeFileSync(primary, snapshot);
	expect(reconcileWavespeedSpend()).toMatchObject({ total: null, knownTotal: 0.75, health: "corrupt", needsReconciliation: true });
	expect(fs.readFileSync(journal, "utf8")).toBe(afterAppend);
	expect(wavespeedSpent().knownTotal).toBe(0.75);
});

test("SVC-R02: ENOSPC never deletes the journal; a restart replays committed valid receipts only once", async () => {
	const { primary, journal, snapshot, row } = seed();
	const damaged = [row("recovered-b", 0.2), "{broken-middle", row("recovered-c", 0.3)].join("\n");
	fs.writeFileSync(journal, damaged);
	const rename = fs.renameSync;
	const diskFull = spyOn(fs, "renameSync").mockImplementation((from, to) => {
		if (String(to) === primary) throw Object.assign(new Error("synthetic disk full"), { code: "ENOSPC" });
		return rename(from, to);
	});
	try {
		const blocked = reconcileWavespeedSpend();
		expect(blocked).toMatchObject({ total: null, health: "write_failed", needsReconciliation: true, pendingRecoveryCount: 2 });
		expect(fs.readFileSync(primary, "utf8")).toBe(snapshot);
		expect(fs.readFileSync(journal, "utf8")).toBe(damaged);
	} finally {
		diskFull.mockRestore();
	}
	expect(reconcileWavespeedSpend()).toMatchObject({ total: null, knownTotal: 0.75, health: "corrupt" });
	const worker = `import { setServiceKeysForTests } from "@/studio/server/providers/services"; import { wavespeedSpent } from "@/wavespeed/server"; setServiceKeysForTests({ wavespeed: "synthetic-durability-account" }); console.log(JSON.stringify(wavespeedSpent()));`;
	const child = Bun.spawn([process.execPath, "-e", worker], { env: { ...process.env, STUDIO_TEST: "1", LIPSYNC_HOME: home }, stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	expect(exit, stderr).toBe(0);
	expect(JSON.parse(stdout)).toMatchObject({ total: null, knownTotal: 0.75, health: "corrupt", needsReconciliation: true, pendingRecoveryCount: 0 });
	expect(fs.readFileSync(journal, "utf8")).toBe(damaged);
});

test("SVC-R02: unreadable journal does not become healthy or disappear when a new receipt is recorded", () => {
	const { journal, row } = seed();
	fs.mkdirSync(journal);
	expect(wavespeedSpent()).toMatchObject({ total: null, knownTotal: 0.25, health: "unreadable", needsReconciliation: true });
	expect(addWavespeedSpend("video", 0.3, "new-d")).toMatchObject({ recorded: true, persisted: true, health: "unreadable" });
	expect(fs.statSync(journal).isDirectory()).toBe(true);
	expect(wavespeedSpent()).toMatchObject({ total: null, knownTotal: 0.55, health: "unreadable" });
	fs.rmdirSync(journal);
	fs.writeFileSync(journal, row("recovered-b", 0.2));
	expect(reconcileWavespeedSpend()).toMatchObject({ total: 0.75, health: "healthy", needsReconciliation: false });
	expect(fs.existsSync(journal)).toBe(false);
});

test("SVC-R02: a healthy journal still merges, cleans up, and deduplicates normal provider replay", () => {
	const { journal, row } = seed();
	fs.writeFileSync(journal, row("normal-b", 0.2) + "\n" + row("normal-b", 0.2) + "\n");
	expect(reconcileWavespeedSpend()).toMatchObject({ total: 0.45, health: "healthy", needsReconciliation: false });
	expect(fs.existsSync(journal)).toBe(false);
	expect(addWavespeedSpend("image", 0.2, "normal-b").recorded).toBe(false);
	expect(wavespeedSpent().total).toBe(0.45);
});
