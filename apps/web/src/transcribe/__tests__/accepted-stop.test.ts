import { afterEach, expect, spyOn, test } from "bun:test";
import { DEMO } from "@/demo/flag";

const originalXhr = globalThis.XMLHttpRequest;
afterEach(() => { globalThis.XMLHttpRequest = originalXhr; });
const transcript = { words: [{ text: "fixture", start: 0, end: 1 }], speech: [{ start: 0, end: 1 }], language: "en", duration: 1 };
const audio = new Blob(["synthetic-audio"]);
const gate = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; };

for (const mode of ["late-running", "late-done", "rejected-start", "known-running", "same"] as const) test(`local transcription cancels only a known accepted running job at ${mode}`, async () => {
	expect(DEMO).toBe(false);
	const clientPath = `../client.ts?accepted-stop=${mode}`;
	const { transcribeWords } = await import(clientPath) as typeof import("../client");
	const controller = new AbortController();
	const held = gate(), entered = gate();
	const calls: string[] = [], unexpected: string[] = [];
	const job = { id: "accepted-local-job", status: "running", stages: [] };
	const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input), method = init?.method ?? "GET";
		calls.push(`${method} ${url}`);
		if (url === "/api/transcribe/status") return Response.json({ available: true });
		if (url === "/api/transcribe/jobs" && method === "POST") {
			if (mode === "late-running" || mode === "late-done" || mode === "rejected-start") {
				entered.release(); await held.promise;
				if (mode === "rejected-start") throw new DOMException("Cancelled", "AbortError");
				// Buffered successful response ignored the request's abort, so now the job ID is known.
				if (mode === "late-done") return Response.json({ ...job, status: "done", result: transcript });
			}
			return Response.json(job);
		}
		if (url === "/api/transcribe/jobs/accepted-local-job" && method === "GET") {
			if (mode === "known-running") { entered.release(); await held.promise; }
			return Response.json({ ...job, status: "done", result: transcript });
		}
		if (url === "/api/transcribe/jobs/accepted-local-job" && method === "DELETE") return Response.json({ cancelled: true });
		if (url === "/api/transcribe/file/temporary-fixture" && method === "DELETE") return Response.json({ removed: true });
		unexpected.push(url); throw Error("Unexpected mock request");
	}) as unknown as typeof globalThis.fetch);
	class MockUpload {
		upload = {};
		responseText = JSON.stringify({ fileId: "temporary-fixture" });
		status = 200;
		onload: (() => void) | null = null;
		onabort: (() => void) | null = null;
		onerror: (() => void) | null = null;
		open() {}
		setRequestHeader() {}
		send() { queueMicrotask(() => this.onload?.()); }
		abort() { this.onabort?.(); }
	}
	globalThis.XMLHttpRequest = MockUpload as unknown as typeof XMLHttpRequest;
	let task: Promise<unknown> | undefined;
	try {
		task = transcribeWords({ media: audio, signal: controller.signal }).catch((error: Error) => error.name);
		if (mode !== "same") {
			await entered.promise;
			controller.abort();
			controller.abort();
			held.release();
		}
		const outcome = await task;
		expect(calls.filter(call => call === "POST /api/transcribe/jobs")).toHaveLength(1);
		const cancel = mode === "known-running" || mode === "late-running";
		expect(calls.filter(call => call === "DELETE /api/transcribe/jobs/accepted-local-job")).toHaveLength(cancel ? 1 : 0);
		expect(calls.filter(call => call === "GET /api/transcribe/jobs/accepted-local-job")).toHaveLength(mode === "same" || mode === "known-running" ? 1 : 0);
		expect(calls.filter(call => call === "DELETE /api/transcribe/file/temporary-fixture")).toHaveLength(1);
		if (cancel) expect(calls.indexOf("DELETE /api/transcribe/jobs/accepted-local-job")).toBeLessThan(calls.indexOf("DELETE /api/transcribe/file/temporary-fixture"));
		expect(outcome).toEqual(mode === "same" ? transcript : "AbortError");
		expect(unexpected).toEqual([]);
	} finally {
		held.release(); await task; fetchMock.mockRestore();
	}
});
