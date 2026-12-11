import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCloseLifecycle } from "./fixtures/stream-close-lifecycle";

type Report = Awaited<ReturnType<typeof runCloseLifecycle>>;

function checkLifecycle(report: Report) {
	expect(report.results).toHaveLength(4);
	for (const row of report.results) {
		expect(row.beforeClose.closedProperty).toBe(true);
		expect(row.beforeClose.settled).toBe(false);
		expect(row.beforeClose.errorListeners).toBe(1);
		expect(row.beforeClose.syncs).toBe(0);
		expect(row.beforeClose.published).toBe(false);
		expect(row.unhandledEventErrors).toEqual([]);
		expect(row.finalErrorListeners).toBe(0);
		expect(row.finalCloseListeners).toBe(0);
		expect(row.maxErrorListeners).toBeLessThanOrEqual(2);
		expect(row.maxCloseListeners).toBeLessThanOrEqual(3);
		expect(row.partExists).toBe(false);
		expect(row.partsLeft).toEqual([]);
		expect(row.originalErrorPreserved).toBe(true);
		if (row.scenario === "success") {
			expect(row.error).toBeNull();
			expect(row.published).toBe(true);
			expect(row.bytes).toBe(row.expectedBytes);
			expect(row.syncs).toBeGreaterThan(0);
			expect(row.cancelled).toBe(false);
		} else {
			expect(row.published).toBe(false);
			expect(row.syncs).toBe(0);
			if (row.scenario === "abort") expect(row.error?.name).toBe("AbortError");
			else expect(row.error?.code).toBe("ENOSPC");
			if (row.scenario !== "finish-error") expect(row.cancelled).toBe(true);
		}
	}
}

test("RS119 stream lifecycle: Bun retains error handling and .part until observed close, including finish errors", async () => {
	const report = await runCloseLifecycle();
	checkLifecycle(report);
});

test("RS119 stream lifecycle: actual Node 24 honors the same controlled close ordering and original failures", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs119-close-node-"));
	try {
		const entry = path.join(dir, "entry.ts");
		const bundle = path.join(dir, "entry.mjs");
		const fixture = path.resolve(import.meta.dir, "fixtures/stream-close-lifecycle.ts");
		fs.writeFileSync(entry, 'import { runCloseLifecycle } from ' + JSON.stringify(fixture) + ';\nconsole.log(JSON.stringify(await runCloseLifecycle()));\n');
		execFileSync(process.execPath, ["build", entry, "--target=node", "--outfile=" + bundle], {
			cwd: path.resolve(import.meta.dir, "../../.."), stdio: "pipe",
		});
		const report = JSON.parse(execFileSync("node", [bundle], { encoding: "utf8" }).trim()) as Report;
		expect(report.runtime.startsWith("v24.")).toBe(true);
		checkLifecycle(report);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
