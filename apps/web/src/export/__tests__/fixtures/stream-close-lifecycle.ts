import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveToFolder } from "../../server/files";
import { PART_EXT } from "../../server/place";

type Scenario = "abort" | "write-error" | "finish-error" | "success";
type Outcome = { settled: boolean; path?: string; error?: unknown };

async function microtasks() {
	for (let i = 0; i < 80; i++) await Promise.resolve();
}

// A controlled WriteStream boundary: physical .closed state changes before its
// queued events are delivered. releaseClose() is explicit, so the assertion does
// not rely on a timer, a global uncaught handler, or an operating-system race.
class DeferredCloseStream extends EventEmitter {
	destroyed = false;
	closed = false;
	finishing = false;
	writes = 0;
	maxErrorListeners = 0;
	maxCloseListeners = 0;
	destroyError: Error | undefined;
	unhandledEventErrors: string[] = [];

	constructor(private file: string, private backpressure: boolean) {
		super();
		fs.writeFileSync(file, "");
	}

	override on(event: string | symbol, listener: (...args: unknown[]) => void): this {
		super.on(event, listener);
		this.maxErrorListeners = Math.max(this.maxErrorListeners, this.listenerCount("error"));
		this.maxCloseListeners = Math.max(this.maxCloseListeners, this.listenerCount("close"));
		return this;
	}

	write(chunk: Uint8Array): boolean {
		this.writes++;
		fs.appendFileSync(this.file, chunk);
		if (!this.backpressure) return true;
		queueMicrotask(() => this.emit("drain"));
		return false;
	}

	end(): this {
		this.finishing = true;
		this.closed = true;
		this.emit("finish");
		return this;
	}

	destroy(error?: Error): this {
		this.destroyed = true;
		this.closed = true;
		this.destroyError = error;
		return this;
	}

	releaseClose(error?: Error) {
		this.destroyed = true;
		this.closed = true;
		if (error) {
			try {
				this.emit("error", error);
			} catch (failure) {
				// Observe this exact synchronous EventEmitter call only. A missing
				// listener is a failed assertion, never a process-global suppression.
				this.unhandledEventErrors.push(String(failure));
			}
		}
		this.emit("close");
	}
}

export async function runCloseLifecycle() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "rs119-stream-close-"));
	const realCreate = fs.createWriteStream;
	const realSync = fs.fsyncSync;
	const results = [];
	try {
		for (const scenario of ["abort", "write-error", "finish-error", "success"] as const) {
			const folder = fs.mkdtempSync(path.join(root, scenario + "-"));
			const target = path.join(folder, "result.mp4");
			let stream: DeferredCloseStream | undefined;
			let part = "";
			let syncs = 0;
			let cancelled = false;
			let readChunks = 0;
			const ac = new AbortController();
			const originalError = Object.assign(new Error("ENOSPC: controlled close failure"), { code: "ENOSPC" });
			const lateError = Object.assign(new Error("EIO: controlled delayed close error"), { code: "EIO" });
			const successfulBody = scenario === "success" || scenario === "finish-error";
			const chunks = scenario === "success" ? 128 : 1;
			const expectedBytes = chunks * 64;
			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					if (readChunks < chunks) {
						const chunk = new Uint8Array(64).fill(readChunks & 0xff);
						readChunks++;
						controller.enqueue(chunk);
					} else if (successfulBody) controller.close();
				},
				cancel() { cancelled = true; },
			});
			fs.createWriteStream = ((file) => {
				part = String(file);
				stream = new DeferredCloseStream(part, scenario === "success");
				return stream as unknown as fs.WriteStream;
			}) as typeof fs.createWriteStream;
			fs.fsyncSync = ((fd) => { syncs++; return realSync(fd); }) as typeof fs.fsyncSync;

			const outcome: Outcome = { settled: false };
			const completed = saveToFolder({ body, folder, name: "result.mp4", signal: ac.signal }).then(
				(saved) => { outcome.settled = true; outcome.path = saved; },
				(error) => { outcome.settled = true; outcome.error = error; },
			);
			// The producer and fake writable advance only through promise/drain
			// microtasks; this fixed limit comfortably covers all 128 chunks.
			for (let i = 0; i < 20 && !(successfulBody ? stream?.finishing : stream?.writes); i++) await microtasks();
			if (!stream || !(successfulBody ? stream.finishing : stream.writes)) throw new Error("Fixture did not reach controlled lifecycle boundary");

			if (scenario === "abort") ac.abort();
			if (scenario === "write-error") stream.emit("error", originalError);
			await microtasks();
			const beforeClose = {
				settled: outcome.settled,
				closedProperty: stream.closed,
				errorListeners: stream.listenerCount("error"),
				syncs,
				published: fs.existsSync(target),
			};

			const deliveredError = scenario === "abort" ? stream.destroyError
				: scenario === "write-error" ? lateError
				: scenario === "finish-error" ? originalError : undefined;
			stream.releaseClose(deliveredError);
			await completed;
			await microtasks();
			const error = outcome.error as { name?: string; code?: string; message?: string } | undefined;
			results.push({
				scenario: scenario as Scenario,
				beforeClose,
				cancelled,
				error: error ? { name: error.name, code: error.code, message: error.message } : null,
				originalErrorPreserved: scenario === "write-error" ? outcome.error === originalError : true,
				unhandledEventErrors: stream.unhandledEventErrors,
				finalErrorListeners: stream.listenerCount("error"),
				finalCloseListeners: stream.listenerCount("close"),
				maxErrorListeners: stream.maxErrorListeners,
				maxCloseListeners: stream.maxCloseListeners,
				partExists: fs.existsSync(part),
				partsLeft: fs.readdirSync(folder).filter((name) => name.endsWith(PART_EXT)),
				published: fs.existsSync(target),
				bytes: fs.existsSync(target) ? fs.statSync(target).size : 0,
				expectedBytes,
				syncs,
			});
			fs.createWriteStream = realCreate;
			fs.fsyncSync = realSync;
		}
		return { runtime: process.versions.bun ? "Bun " + process.versions.bun : process.version, results };
	} finally {
		fs.createWriteStream = realCreate;
		fs.fsyncSync = realSync;
		fs.rmSync(root, { recursive: true, force: true });
	}
}

