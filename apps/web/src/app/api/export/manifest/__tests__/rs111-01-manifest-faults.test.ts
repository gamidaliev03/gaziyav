import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { POST } from "@/app/api/export/manifest/route";
import type { ExportManifest } from "@/components/editor/export/manifest";

const makeManifest = (overrides: Partial<ExportManifest> = {}): ExportManifest => ({
	file: "fixture.mp4",
	project: "synthetic",
	platform: "",
	format: "mp4",
	width: 32,
	height: 24,
	fps: 30,
	seconds: 1,
	quality: null,
	video_kbps: null,
	audio: false,
	loudness_lufs: null,
	captions: false,
	range: "whole",
	bytes: 9,
	exported_at: "2026-12-11T00:00:00Z",
	verification: "verified",
	...overrides,
});

async function postManifest(payload: {
	file: string;
	manifest: ExportManifest;
	artifactId?: string;
	attempt?: number;
}) {
	const res = await POST(
		new Request("http://127.0.0.1:3999/api/export/manifest", {
			method: "POST",
			headers: {
				host: "127.0.0.1:3999",
				"x-studio": "1",
				"content-type": "application/json",
			},
			body: JSON.stringify(payload),
		}),
	);
	return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("RS111-01: manifest queue isolation (0 unhandledRejection) and idempotent same-attempt CSV repair", () => {
	test("EISDIR on CSV append emits 0 unhandledRejection, allows same-attempt repair (1 CSV row), blocks duplicate repeat, and preserves FX-SVC-R01 monotonicity", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs111-01-bun-"));
		const unhandled: string[] = [];
		const onUnhandled = (reason: unknown) => {
			unhandled.push(String((reason as { message?: string })?.message ?? reason));
		};
		process.on("unhandledRejection", onUnhandled);
		try {
			const file = path.join(dir, "fixture.mp4");
			const otherFile = path.join(dir, "independent.mp4");
			fs.writeFileSync(file, "synthetic");
			fs.writeFileSync(otherFile, "other-vid");

			// 1. JSON stage failure (directory obstructing fixture.json) -> controlled 500, 0 unhandledRejection
			fs.mkdirSync(path.join(dir, "fixture.json"));
			const jsonFail = await postManifest({
				file,
				manifest: makeManifest(),
				artifactId: "art-rs111-1",
				attempt: 1,
			});
			await new Promise((r) => setTimeout(r, 25));
			expect(jsonFail.status).toBe(500);
			expect(unhandled).toEqual([]);
			fs.rmdirSync(path.join(dir, "fixture.json"));

			// 2. CSV stage failure (directory named exports.csv) after JSON write -> controlled 500, 0 unhandledRejection
			fs.mkdirSync(path.join(dir, "exports.csv"));
			const csvFail = await postManifest({
				file,
				manifest: makeManifest(),
				artifactId: "art-rs111-1",
				attempt: 1,
			});
			await new Promise((r) => setTimeout(r, 25));
			expect(csvFail.status).toBe(500);
			expect(unhandled).toEqual([]);
			expect(fs.existsSync(path.join(dir, "fixture.json"))).toBe(true);

			// 3. Remove obstruction and retry the SAME attempt 1 -> repairs CSV with HTTP 200 and exactly 1 CSV row
			fs.rmdirSync(path.join(dir, "exports.csv"));
			const repaired = await postManifest({
				file,
				manifest: makeManifest(),
				artifactId: "art-rs111-1",
				attempt: 1,
			});
			expect(repaired.status).toBe(200);
			expect(fs.existsSync(path.join(dir, "exports.csv"))).toBe(true);
			const csvAfterRepair = fs.readFileSync(path.join(dir, "exports.csv"), "utf8").trim().split("\n");
			expect(csvAfterRepair).toHaveLength(2); // header + 1 data row

			// 4. Repeat of already-complete same attempt 1 -> 409, NO duplicate CSV row
			const dupRepeat = await postManifest({
				file,
				manifest: makeManifest(),
				artifactId: "art-rs111-1",
				attempt: 1,
			});
			expect(dupRepeat.status).toBe(409);
			expect(fs.readFileSync(path.join(dir, "exports.csv"), "utf8").trim().split("\n")).toHaveLength(2);

			// 5. Next independent commit in same folder succeeds cleanly
			const nextIndependent = await postManifest({
				file: otherFile,
				manifest: makeManifest({ file: "independent.mp4", exported_at: "2026-12-11T00:01:00Z" }),
				artifactId: "art-rs111-2",
				attempt: 1,
			});
			expect(nextIndependent.status).toBe(200);
			expect(fs.readFileSync(path.join(dir, "exports.csv"), "utf8").trim().split("\n")).toHaveLength(3);

			// 6. Cold-restart partial commit recovery: JSON attempt 1 on disk without in-memory state or CSV row
			const coldFile = path.join(dir, "cold.mp4");
			fs.writeFileSync(coldFile, "cold-vid");
			const coldManifest = makeManifest({
				file: "cold.mp4",
				exported_at: "2026-12-11T00:02:00Z",
				artifact_id: "art-cold-restart",
				verification_attempt: 1,
			});
			fs.writeFileSync(path.join(dir, "cold.json"), `${JSON.stringify(coldManifest, null, 2)}\n`);
			const coldRepair = await postManifest({
				file: coldFile,
				manifest: coldManifest,
				artifactId: "art-cold-restart",
				attempt: 1,
			});
			expect(coldRepair.status).toBe(200);
			expect(fs.readFileSync(path.join(dir, "exports.csv"), "utf8").trim().split("\n")).toHaveLength(4);
			const coldDup = await postManifest({
				file: coldFile,
				manifest: coldManifest,
				artifactId: "art-cold-restart",
				attempt: 1,
			});
			expect(coldDup.status).toBe(409);
			expect(fs.readFileSync(path.join(dir, "exports.csv"), "utf8").trim().split("\n")).toHaveLength(4);

			// 7. CONTROL FX-SVC-R01: reverse-order attempt 2 verified -> attempt 1 inconclusive stays 200/409 with verified 2 & 1 row
			const orderDir = fs.mkdtempSync(path.join(dir, "order-"));
			const orderFile = path.join(orderDir, "ordered.mp4");
			fs.writeFileSync(orderFile, "ordered");
			const r2 = await postManifest({
				file: orderFile,
				manifest: makeManifest({ file: "ordered.mp4", verification: "verified" }),
				artifactId: "art-order",
				attempt: 2,
			});
			const r1 = await postManifest({
				file: orderFile,
				manifest: makeManifest({ file: "ordered.mp4", verification: "inconclusive" }),
				artifactId: "art-order",
				attempt: 1,
			});
			expect(r2.status).toBe(200);
			expect(r1.status).toBe(409);
			const orderJson = JSON.parse(fs.readFileSync(path.join(orderDir, "ordered.json"), "utf8")) as ExportManifest;
			expect(orderJson.verification).toBe("verified");
			expect(orderJson.verification_attempt).toBe(2);
			expect(fs.readFileSync(path.join(orderDir, "exports.csv"), "utf8").trim().split("\n")).toHaveLength(2);
			expect(unhandled).toEqual([]);
		} finally {
			process.off("unhandledRejection", onUnhandled);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("real Node 24 runtime: EISDIR + EACCES on JSON/CSV produce 0 unhandledRejection and allow same-attempt CSV repair", () => {
		const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "rs111-01-node24-"));
		try {
			const routePath = path.resolve(import.meta.dir, "../route.ts");
			const entryTs = path.join(workDir, "driver.ts");
			const bundleMjs = path.join(workDir, "driver.mjs");
			fs.writeFileSync(
				entryTs,
				`
import fs from "node:fs";
import path from "node:path";
import { POST } from ${JSON.stringify(routePath)};

const root = ${JSON.stringify(workDir)};
const unhandled: string[] = [];
process.on("unhandledRejection", (e: any) => {
	unhandled.push(String(e?.message ?? e));
});

const manifestBase = {
	file: "fixture.mp4",
	project: "synthetic",
	platform: "",
	format: "mp4",
	width: 32,
	height: 24,
	fps: 30,
	seconds: 1,
	quality: null,
	video_kbps: null,
	audio: false,
	loudness_lufs: null,
	captions: false,
	range: "whole",
	bytes: 9,
	exported_at: "2026-12-11T00:00:00Z",
	verification: "verified" as const,
};

const post = async (file: string, artifactId: string, attempt: number, overrides: Record<string, unknown> = {}) => {
	const r = await POST(
		new Request("http://127.0.0.1:3999/api/export/manifest", {
			method: "POST",
			headers: { host: "127.0.0.1:3999", "x-studio": "1", "content-type": "application/json" },
			body: JSON.stringify({ file, manifest: { ...manifestBase, ...overrides }, artifactId, attempt }),
		}),
	);
	return { status: r.status, body: await r.json() };
};

// Scenario A: EISDIR on CSV append -> 500 + 0 unhandled -> remove dir -> same-attempt 1 returns 200 & repairs CSV
const dirA = fs.mkdtempSync(path.join(root, "case-a-"));
const fileA = path.join(dirA, "fixture.mp4");
fs.writeFileSync(fileA, "synthetic");
fs.mkdirSync(path.join(dirA, "exports.csv"));
const aFailed = await post(fileA, "art-a", 1);
await new Promise((r) => setTimeout(r, 30));
fs.rmdirSync(path.join(dirA, "exports.csv"));
const aRepaired = await post(fileA, "art-a", 1);
const aDup = await post(fileA, "art-a", 1);
const aCsvLines = fs.readFileSync(path.join(dirA, "exports.csv"), "utf8").trim().split("\\n");

// Scenario B: EACCES on folder (JSON write stage) -> 500 + 0 unhandled -> restore 0755 -> attempt 1 returns 200
const dirB = fs.mkdtempSync(path.join(root, "case-b-"));
const fileB = path.join(dirB, "fixture.mp4");
fs.writeFileSync(fileB, "synthetic");
fs.chmodSync(dirB, 0o555);
let bFailed: any;
try {
	bFailed = await post(fileB, "art-b", 1);
	await new Promise((r) => setTimeout(r, 30));
} finally {
	fs.chmodSync(dirB, 0o755);
}
const bRecovered = await post(fileB, "art-b", 1);

// Scenario C: Reverse order attempt 2 verified -> attempt 1 inconclusive -> 200/409, verified 2, 1 CSV row
const dirC = fs.mkdtempSync(path.join(root, "case-c-"));
const fileC = path.join(dirC, "fixture.mp4");
fs.writeFileSync(fileC, "synthetic");
const c2 = await post(fileC, "art-c", 2, { verification: "verified" });
const c1 = await post(fileC, "art-c", 1, { verification: "inconclusive" });
const cJson = JSON.parse(fs.readFileSync(path.join(dirC, "fixture.json"), "utf8"));
const cCsvLines = fs.readFileSync(path.join(dirC, "exports.csv"), "utf8").trim().split("\\n");

await new Promise((r) => setTimeout(r, 30));
console.log(JSON.stringify({
	nodeVersion: process.version,
	unhandled,
	aFailedStatus: aFailed.status,
	aRepairedStatus: aRepaired.status,
	aDupStatus: aDup.status,
	aCsvLineCount: aCsvLines.length,
	bFailedStatus: bFailed.status,
	bRecoveredStatus: bRecovered.status,
	c2Status: c2.status,
	c1Status: c1.status,
	cVerification: cJson.verification,
	cAttempt: cJson.verification_attempt,
	cCsvLineCount: cCsvLines.length,
}));
`,
			);

			execFileSync(process.execPath, ["build", entryTs, "--target=node", `--outfile=${bundleMjs}`], {
				cwd: path.resolve(import.meta.dir, "../../../../.."),
				stdio: "pipe",
			});
			const stdout = execFileSync("node", [bundleMjs], { encoding: "utf8" });
			const res = JSON.parse(stdout.trim()) as {
				nodeVersion: string;
				unhandled: string[];
				aFailedStatus: number;
				aRepairedStatus: number;
				aDupStatus: number;
				aCsvLineCount: number;
				bFailedStatus: number;
				bRecoveredStatus: number;
				c2Status: number;
				c1Status: number;
				cVerification: string;
				cAttempt: number;
				cCsvLineCount: number;
			};

			expect(res.nodeVersion.startsWith("v24.")).toBe(true);
			expect(res.unhandled).toEqual([]);
			expect(res.aFailedStatus).toBe(500);
			expect(res.aRepairedStatus).toBe(200);
			expect(res.aDupStatus).toBe(409);
			expect(res.aCsvLineCount).toBe(2);
			expect(res.bFailedStatus).toBe(500);
			expect(res.bRecoveredStatus).toBe(200);
			expect(res.c2Status).toBe(200);
			expect(res.c1Status).toBe(409);
			expect(res.cVerification).toBe("verified");
			expect(res.cAttempt).toBe(2);
			expect(res.cCsvLineCount).toBe(2);
		} finally {
			fs.rmSync(workDir, { recursive: true, force: true });
		}
	});
});
