import { expect, test } from "bun:test";
import { transcriptionService } from "../service";
import type { WorkerMessage, WorkerResponse } from "../worker";

test("a cancelled model load stops the worker, and late replies cannot complete another project", async () => {
	const Original = globalThis.Worker;
	const workers: FakeWorker[] = [];
	class FakeWorker {
		onmessage?: (event: { data: WorkerResponse }) => void;
		onerror?: () => void;
		sent: string[] = [];
		stopped = false;
		constructor() { workers.push(this); }
		postMessage({ type }: WorkerMessage) { this.sent.push(type); }
		terminate() { this.stopped = true; }
	}
	globalThis.Worker = FakeWorker as unknown as typeof Worker;
	try {
		const controller = new AbortController();
		const audioData = new Float32Array(1);
		const waiting = transcriptionService.transcribe({audioData, signal: controller.signal});
		expect(workers[0].sent).toEqual(["init"]);
		controller.abort();
		await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
		expect(workers[0].stopped).toBe(true);
		workers[0].onmessage?.({data:{type:"init-complete"}});
		expect(workers[0].sent).toEqual(["init"]);

		const stages: string[] = [];
		const next = transcriptionService.transcribe({audioData, onProgress: step => stages.push(step.status)});
		const worker = workers[1];
		worker.onmessage?.({ data: {type:"init-complete"} });
		expect(stages).toEqual(["loading-model", "transcribing"]);
		await expect(transcriptionService.transcribe({audioData})).rejects.toThrow("already running");
		worker.onmessage?.({data: {type:"transcribe-complete", text:"ok", segments:[]}});
		expect((await next).text).toBe("ok");
		const cached = transcriptionService.transcribe({audioData});
		expect(worker.sent).toEqual(["init","transcribe","transcribe"]);
		worker.onerror?.();
		await expect(cached).rejects.toThrow("Transcription failed");
		expect(worker.stopped).toBe(true);
	} finally {
		globalThis.Worker = Original;
	}
});
