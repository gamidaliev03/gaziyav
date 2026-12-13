import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveToFolder } from "@/export/server/files";
import { PART_EXT } from "@/export/server/place";

const partsIn = (folder: string) => fs.readdirSync(folder).filter((name) => name.endsWith(PART_EXT));

function createStalledStream(firstChunk = new Uint8Array([1, 2, 3])) {
	let cancelled = false;
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(firstChunk);
		},
		cancel() {
			cancelled = true;
		},
	});
	return { body, isCancelled: () => cancelled };
}

class MockFaultWriteStream extends EventEmitter {
	destroyed = false;
	closed = false;
	private readonly onFirstWrite: () => void;
	private wroteOnce = false;
	constructor(onFirstWrite: () => void) {
		super();
		this.onFirstWrite = onFirstWrite;
	}
	write(_chunk: Uint8Array): boolean {
		if (!this.wroteOnce) {
			this.wroteOnce = true;
			this.onFirstWrite();
		}
		return true;
	}
	end(): this {
		this.emit("finish");
		this.closed = true;
		this.emit("close");
		return this;
	}
	destroy(): this {
		this.destroyed = true;
		if (!this.closed) {
			this.closed = true;
			queueMicrotask(() => this.emit("close"));
		}
		return this;
	}
}

describe("RS111-02: saveToFolder aborts pending reader.read() promptly on output failure or premature close", () => {
	test("Bun: simulated ENOSPC and premature close during pending read settle promptly, cancel producer, remove .part, and emit 0 unhandledRejection", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs111-02-bun-"));
		const unhandled: string[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(String((reason as { message?: string })?.message ?? reason));
		process.on("unhandledRejection", onUnhandled);
		try {
			// 1. Simulated ENOSPC arriving while reader.read() is pending
			{
				const folder = fs.mkdtempSync(path.join(dir, "enospc-"));
				let partFilePath = "";
				const spy = spyOn(fs, "createWriteStream").mockImplementation((target) => {
					partFilePath = String(target);
					fs.writeFileSync(partFilePath, "partial-bytes");
					const stream = new MockFaultWriteStream(() => {
						setTimeout(() => {
							const err = Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
							stream.emit("error", err);
						}, 15);
					});
					return stream as unknown as fs.WriteStream;
				});
				const { body, isCancelled } = createStalledStream();
				const started = Date.now();
				try {
					await expect(saveToFolder({ body, folder, name: "diskfull.mp4" })).rejects.toMatchObject({ code: "ENOSPC" });
				} finally {
					spy.mockRestore();
				}
				expect(Date.now() - started).toBeLessThan(350);
				expect(isCancelled()).toBe(true);
				expect(fs.existsSync(partFilePath)).toBe(false);
				expect(partsIn(folder)).toEqual([]);
			}

			// 2. Premature close (without error event) arriving while reader.read() is pending
			{
				const folder = fs.mkdtempSync(path.join(dir, "early-close-"));
				let partFilePath = "";
				const spy = spyOn(fs, "createWriteStream").mockImplementation((target) => {
					partFilePath = String(target);
					fs.writeFileSync(partFilePath, "partial-bytes");
					const stream = new MockFaultWriteStream(() => {
						setTimeout(() => {
							stream.closed = true;
							stream.emit("close");
						}, 15);
					});
					return stream as unknown as fs.WriteStream;
				});
				const { body, isCancelled } = createStalledStream();
				const started = Date.now();
				try {
					await expect(saveToFolder({ body, folder, name: "closed.mp4" })).rejects.toThrow("closed prematurely");
				} finally {
					spy.mockRestore();
				}
				expect(Date.now() - started).toBeLessThan(350);
				expect(isCancelled()).toBe(true);
				expect(fs.existsSync(partFilePath)).toBe(false);
				expect(partsIn(folder)).toEqual([]);
			}

			// 3. Positive controls: abort before start, abort during pending read, normal upload + backpressure
			{
				const folder = fs.mkdtempSync(path.join(dir, "controls-"));
				const preAborted = new AbortController();
				preAborted.abort();
				await expect(
					saveToFolder({ body: new Response("abc").body, folder, name: "pre.mp4", signal: preAborted.signal }),
				).rejects.toMatchObject({ name: "AbortError" });
				expect(partsIn(folder)).toEqual([]);

				const midAbort = new AbortController();
				const { body, isCancelled } = createStalledStream();
				setTimeout(() => midAbort.abort(), 20);
				await expect(
					saveToFolder({ body, folder, name: "mid.mp4", signal: midAbort.signal }),
				).rejects.toMatchObject({ name: "AbortError" });
				expect(isCancelled()).toBe(true);
				expect(partsIn(folder)).toEqual([]);

				// Bounded multi-chunk upload (> 256 KiB triggers drain backpressure on standard 16 KiB WriteStream)
				let pulls = 0;
				const totalChunks = 32;
				const chunkSize = 16 * 1024;
				const bigStream = new ReadableStream<Uint8Array>({
					pull(controller) {
						if (pulls >= totalChunks) {
							controller.close();
							return;
						}
						const chunk = new Uint8Array(chunkSize);
						chunk.fill(pulls & 0xff);
						pulls++;
						controller.enqueue(chunk);
					},
				});
				const saved = await saveToFolder({ body: bigStream, folder, name: "big.mp4" });
				expect(fs.statSync(saved).size).toBe(totalChunks * chunkSize);
				expect(partsIn(folder)).toEqual([]);
			}

			await new Promise((r) => setTimeout(r, 25));
			expect(unhandled).toEqual([]);
		} finally {
			process.off("unhandledRejection", onUnhandled);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("real Node 24 runtime: EACCES (0555), ENOSPC, premature close, abort, drain backpressure, and fsync/rename all pass with 0 unhandledRejection", () => {
		const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "rs111-02-node24-"));
		try {
			const filesModPath = path.resolve(import.meta.dir, "../server/files.ts");
			const entryTs = path.join(workDir, "pump-node24.ts");
			const bundleMjs = path.join(workDir, "pump-node24.mjs");
			fs.writeFileSync(
				entryTs,
				`
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { saveToFolder } from ${JSON.stringify(filesModPath)};

const root = ${JSON.stringify(workDir)};
const unhandled: string[] = [];
process.on("unhandledRejection", (e: any) => unhandled.push(String(e?.message ?? e)));

const parts = (dir: string) => fs.readdirSync(dir).filter((n) => n.endsWith(".gaziyav-part"));

// 1. Positive control: normal streaming upload + fsync/rename
const ctrlDir = fs.mkdtempSync(path.join(root, "ctrl-"));
const ctrlPath = await saveToFolder({
	body: new Response("normal streaming bytes").body,
	folder: ctrlDir,
	name: "control.mp4",
});
const ctrlContent = fs.readFileSync(ctrlPath, "utf8");
const ctrlParts = parts(ctrlDir);

// 2. Real EACCES (chmod 0555) with stalled ReadableStream — must settle BEFORE any Abort!
const eaccesDir = fs.mkdtempSync(path.join(root, "eacces-"));
fs.chmodSync(eaccesDir, 0o555);
let eaccesResult: any;
try {
	let settled = false;
	let cancelled = false;
	let outcome: any = null;
	const body = new ReadableStream<Uint8Array>({
		start(c) {
			c.enqueue(new Uint8Array([1, 2, 3]));
		},
		cancel() {
			cancelled = true;
		},
	});
	const t0 = Date.now();
	const p = saveToFolder({ body, folder: eaccesDir, name: "stalled.mp4" }).then(
		(x) => {
			settled = true;
			outcome = { ok: true, path: x };
		},
		(e: any) => {
			settled = true;
			outcome = { ok: false, code: e?.code, message: e?.message };
		},
	);
	await Promise.race([p, new Promise((r) => setTimeout(r, 400))]);
	eaccesResult = { settled, cancelled, outcome, elapsedMs: Date.now() - t0 };
} finally {
	fs.chmodSync(eaccesDir, 0o755);
}

// 3. Simulated ENOSPC during pending read (real Node fs.WriteStream subclass / Writable)
const origCreate = fs.createWriteStream;
const enospcDir = fs.mkdtempSync(path.join(root, "enospc-"));
let enospcPart = "";
(fs as any).createWriteStream = (target: any) => {
	enospcPart = String(target);
	fs.writeFileSync(enospcPart, "partial");
	let triggered = false;
	const ws = new Writable({
		write(_chunk, _enc, cb) {
			cb();
			if (!triggered) {
				triggered = true;
				setTimeout(() => {
					ws.destroy(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }));
				}, 15);
			}
		},
	});
	return ws as any;
};
let enospcResult: any;
try {
	let cancelled = false;
	const body = new ReadableStream<Uint8Array>({
		start(c) {
			c.enqueue(new Uint8Array([9, 8, 7]));
		},
		cancel() {
			cancelled = true;
		},
	});
	const t0 = Date.now();
	let errCode = "";
	try {
		await saveToFolder({ body, folder: enospcDir, name: "enospc.mp4" });
	} catch (e: any) {
		errCode = e?.code ?? e?.message;
	}
	enospcResult = {
		errCode,
		cancelled,
		elapsedMs: Date.now() - t0,
		partExists: fs.existsSync(enospcPart),
		partsLeft: parts(enospcDir),
	};
} finally {
	(fs as any).createWriteStream = origCreate;
}

// 4. Premature close (without error) during pending read
const earlyDir = fs.mkdtempSync(path.join(root, "early-"));
let earlyPart = "";
(fs as any).createWriteStream = (target: any) => {
	earlyPart = String(target);
	fs.writeFileSync(earlyPart, "partial");
	let triggered = false;
	const ws = new Writable({
		write(_chunk, _enc, cb) {
			cb();
			if (!triggered) {
				triggered = true;
				setTimeout(() => {
					ws.destroy();
				}, 15);
			}
		},
	});
	return ws as any;
};
let earlyResult: any;
try {
	let cancelled = false;
	const body = new ReadableStream<Uint8Array>({
		start(c) {
			c.enqueue(new Uint8Array([4, 5, 6]));
		},
		cancel() {
			cancelled = true;
		},
	});
	const t0 = Date.now();
	let errMsg = "";
	try {
		await saveToFolder({ body, folder: earlyDir, name: "early.mp4" });
	} catch (e: any) {
		errMsg = String(e?.message ?? e);
	}
	earlyResult = {
		errMsg,
		cancelled,
		elapsedMs: Date.now() - t0,
		partExists: fs.existsSync(earlyPart),
		partsLeft: parts(earlyDir),
	};
} finally {
	(fs as any).createWriteStream = origCreate;
}

// 5. Abort before start & abort during pending read
const abortDir = fs.mkdtempSync(path.join(root, "abort-"));
const preAc = new AbortController();
preAc.abort();
let preAbortName = "";
try {
	await saveToFolder({ body: new Response("x").body, folder: abortDir, name: "pre.mp4", signal: preAc.signal });
} catch (e: any) {
	preAbortName = e?.name ?? "";
}

const midAc = new AbortController();
let midCancelled = false;
let midAbortName = "";
setTimeout(() => midAc.abort(), 20);
try {
	await saveToFolder({
		body: new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(new Uint8Array([1, 2]));
			},
			cancel() {
				midCancelled = true;
			},
		}),
		folder: abortDir,
		name: "mid.mp4",
		signal: midAc.signal,
	});
} catch (e: any) {
	midAbortName = e?.name ?? "";
}

// 6. Backpressure drain control (>512 KiB stream across 32 chunks)
const bpDir = fs.mkdtempSync(path.join(root, "bp-"));
let chunkIdx = 0;
const bpPath = await saveToFolder({
	body: new ReadableStream<Uint8Array>({
		pull(c) {
			if (chunkIdx >= 32) {
				c.close();
				return;
			}
			const buf = new Uint8Array(16 * 1024);
			buf.fill(chunkIdx & 0xff);
			chunkIdx++;
			c.enqueue(buf);
		},
	}),
	folder: bpDir,
	name: "bp.mp4",
});
const bpSize = fs.statSync(bpPath).size;

await new Promise((r) => setTimeout(r, 30));
console.log(JSON.stringify({
	nodeVersion: process.version,
	unhandled,
	ctrlContent,
	ctrlParts,
	eaccesResult,
	enospcResult,
	earlyResult,
	preAbortName,
	midAbortName,
	midCancelled,
	abortParts: parts(abortDir),
	bpSize,
	bpParts: parts(bpDir),
}));
`,
			);

			execFileSync(process.execPath, ["build", entryTs, "--target=node", `--outfile=${bundleMjs}`], {
				cwd: path.resolve(import.meta.dir, "../../.."),
				stdio: "pipe",
			});
			const stdout = execFileSync("node", [bundleMjs], { encoding: "utf8" });
			const res = JSON.parse(stdout.trim()) as {
				nodeVersion: string;
				unhandled: string[];
				ctrlContent: string;
				ctrlParts: string[];
				eaccesResult: { settled: boolean; cancelled: boolean; outcome: { ok: boolean; code: string }; elapsedMs: number };
				enospcResult: { errCode: string; cancelled: boolean; elapsedMs: number; partExists: boolean; partsLeft: string[] };
				earlyResult: { errMsg: string; cancelled: boolean; elapsedMs: number; partExists: boolean; partsLeft: string[] };
				preAbortName: string;
				midAbortName: string;
				midCancelled: boolean;
				abortParts: string[];
				bpSize: number;
				bpParts: string[];
			};

			expect(res.nodeVersion.startsWith("v24.")).toBe(true);
			expect(res.unhandled).toEqual([]);
			expect(res.ctrlContent).toBe("normal streaming bytes");
			expect(res.ctrlParts).toEqual([]);

			// EACCES settled promptly on its own without Cancel!
			expect(res.eaccesResult.settled).toBe(true);
			expect(res.eaccesResult.cancelled).toBe(true);
			expect(res.eaccesResult.outcome.ok).toBe(false);
			expect(res.eaccesResult.outcome.code).toBe("EACCES");
			expect(res.eaccesResult.elapsedMs).toBeLessThan(350);

			// ENOSPC settled promptly, cancelled producer, removed .part
			expect(res.enospcResult.errCode).toBe("ENOSPC");
			expect(res.enospcResult.cancelled).toBe(true);
			expect(res.enospcResult.elapsedMs).toBeLessThan(350);
			expect(res.enospcResult.partExists).toBe(false);
			expect(res.enospcResult.partsLeft).toEqual([]);

			// Early close settled promptly, cancelled producer, removed .part
			expect(res.earlyResult.errMsg).toContain("closed prematurely");
			expect(res.earlyResult.cancelled).toBe(true);
			expect(res.earlyResult.elapsedMs).toBeLessThan(350);
			expect(res.earlyResult.partExists).toBe(false);
			expect(res.earlyResult.partsLeft).toEqual([]);

			// Abort & backpressure controls
			expect(res.preAbortName).toBe("AbortError");
			expect(res.midAbortName).toBe("AbortError");
			expect(res.midCancelled).toBe(true);
			expect(res.abortParts).toEqual([]);
			expect(res.bpSize).toBe(32 * 16 * 1024);
			expect(res.bpParts).toEqual([]);
		} finally {
			fs.rmSync(workDir, { recursive: true, force: true });
		}
	});
});
