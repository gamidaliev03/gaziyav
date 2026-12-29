import { expect, spyOn, test } from "bun:test";
import type { WorkerMessage, WorkerResponse } from "../worker";
import type { TranscriptionModelId } from "@/transcription/types";

class MockWorker extends EventTarget {
	readonly messages: WorkerMessage[] = [];
	terminated = false;
	postMessage(message: WorkerMessage) { this.messages.push(message); }
	terminate() { this.terminated = true; }
	emit(message: WorkerResponse) { this.dispatchEvent(new MessageEvent("message", { data: message })); }
	get inputs() { return this.messages.flatMap(message => message.type === "transcribe" ? [message.audio[0]] : []); }
}
const wait = async (check: () => boolean) => {
	for (let i = 0; i < 80 && !check(); i++) await Bun.sleep(5);
	if (!check()) throw Error("Synthetic Worker did not reach expected state");
};
const completed = (worker: MockWorker, text: string) => worker.emit({ type: "transcribe-complete", text, segments: [{ text, start: 0, end: 1 }] });

for (const mode of ["warm", "cold", "queued-stop", "active-stop", "init-stop", "reuse"] as const) test(`browser transcription worker ownership at ${mode}`, async () => {
	const clientPath = `../service.ts?worker-ownership=${mode}`;
	const { transcriptionService: service } = await import(clientPath) as typeof import("../service");
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Worker");
	const workers: MockWorker[] = [];
	const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async () => { throw Error("No network in synthetic worker tests"); }) as unknown as typeof globalThis.fetch);
	Object.defineProperty(globalThis, "Worker", { configurable: true, value: class extends MockWorker { constructor() { super(); workers.push(this); } } });
	const request = (sample: number, signal?: AbortSignal, modelId?: TranscriptionModelId) => service.transcribe({ audioData: new Float32Array([sample]), signal, modelId } as Parameters<typeof service.transcribe>[0] & { signal?: AbortSignal }).then(result => result.text, error => (error as Error).name);
	const initialise = async (worker: MockWorker) => { worker.emit({ type: "init-complete" }); await Bun.sleep(0); };
	const warm = async () => {
		const first = request(0);
		await wait(() => workers[0]?.messages.some(m => m.type === "init"));
		await initialise(workers[0]);
		await wait(() => workers[0].inputs.length === 1);
		completed(workers[0], "warm");
		expect(await first).toBe("warm");
	};
	try {
		if (mode === "cold") {
			const a = request(1), b = request(2);
			await wait(() => workers.length >= 1);
			await Bun.sleep(10);
			// A second cold call must not kill the first init.
			expect(workers).toHaveLength(1);
			expect(workers[0].terminated).toBe(false);
			await initialise(workers[0]); await wait(() => workers[0].inputs.length === 1);
			completed(workers[0], "A");
			expect(await a).toBe("A");
			await wait(() => workers[0].inputs.length === 2);
			completed(workers[0], "B"); expect(await b).toBe("B");
		} else if (mode === "init-stop") {
			const ac = new AbortController();
			const a = request(1, ac.signal), b = request(2, undefined, "whisper-base");
			await wait(() => workers.length >= 1);
			ac.abort();
			expect(await Promise.race([a, Bun.sleep(100).then(() => "waiting")])).toBe("AbortError");
			await wait(() => workers.length === 2);
			expect(workers[0].terminated).toBe(true);
			// A stale init completion on the terminated old worker cannot release B.
			await initialise(workers[0]);
			expect(workers[1].inputs).toEqual([]);
			await initialise(workers[1]); await wait(() => workers[1].inputs.length === 1);
			expect(workers[1].inputs).toEqual([2]);
			completed(workers[1], "B"); expect(await b).toBe("B");
		} else {
			await warm();
			const worker = workers[0];
			if (mode === "warm" || mode === "reuse") {
				const a = request(1);
				const b = mode === "warm" ? request(2) : undefined;
				await wait(() => worker.inputs.length >= 2);
				completed(worker, "A");
				expect(await a).toBe("A");
				expect(b ? await Promise.race([b, Bun.sleep(30).then(() => "waiting")]) : "waiting").toBe("waiting");
				const next = b ?? request(2);
				await wait(() => worker.inputs.length === 3);
				completed(worker, "B"); expect(await next).toBe("B");
				expect(worker.inputs).toEqual([0, 1, 2]);
				expect(workers).toHaveLength(1);
			} else if (mode === "queued-stop") {
				const ac = new AbortController();
				const a = request(1), b = request(2, ac.signal);
				await wait(() => worker.inputs.length >= 2);
				ac.abort();
				expect(await Promise.race([b, Bun.sleep(100).then(() => "waiting")])).toBe("AbortError");
				expect(worker.terminated).toBe(false);
				expect(worker.inputs).toEqual([0, 1]);
				completed(worker, "A"); expect(await a).toBe("A");
				await Bun.sleep(10);
				expect(worker.inputs).toEqual([0, 1]);
			} else {
				const ac = new AbortController();
				const a = request(1, ac.signal), b = request(2);
				await wait(() => worker.inputs.length >= 2);
				ac.abort();
				expect(await Promise.race([a, Bun.sleep(100).then(() => "waiting")])).toBe("AbortError");
				await wait(() => workers.length === 2);
				expect(worker.terminated).toBe(true);
				await initialise(workers[1]); await wait(() => workers[1].inputs.length === 1);
				completed(worker, "stale A");
				expect(await Promise.race([b, Bun.sleep(30).then(() => "waiting")])).toBe("waiting");
				expect(workers[1].inputs).toEqual([2]);
				completed(workers[1], "B"); expect(await b).toBe("B");
			}
		}
		expect(fetchMock).not.toHaveBeenCalled();
	} finally {
		service.terminate();
		fetchMock.mockRestore();
		if (descriptor) Object.defineProperty(globalThis, "Worker", descriptor); else Reflect.deleteProperty(globalThis, "Worker");
	}
});
