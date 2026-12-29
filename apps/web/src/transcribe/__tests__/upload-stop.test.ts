import { afterEach, expect, spyOn, test } from "bun:test";
import { DEMO } from "@/demo/flag";
import { useJobsStore } from "@/jobs/store";
import { useSpeechRuns } from "../runs";

const originalXhr = globalThis.XMLHttpRequest;
afterEach(() => { globalThis.XMLHttpRequest = originalXhr; });
const transcript = { words: [{ text: "fixture", start: 0, end: 1 }], speech: [{ start: 0, end: 1 }], language: "en", duration: 1 };
const audio = new Blob(["synthetic-audio"]);
const gate = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; };

for (const mode of ["status", "already", "retry", "accepted", "tracked", "same"] as const) test(`local transcription Stop at ${mode} boundary`, async () => {
	expect(DEMO).toBe(false);
	// Fresh client module: other tests may already have cached a ready engine.
	const clientPath = `../client.ts?upload-stop=${mode}`;
	const { transcribeWords, transcribeTracked } = await import(clientPath) as typeof import("../client");
	const controller = new AbortController();
	const held = gate(), entered = gate();
	const calls: string[] = [], sent: Blob[] = [], unexpected: string[] = [];
	const oldJobs = useJobsStore.getState().jobs;
	const oldRuns = useSpeechRuns.getState().runs;
	const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input), method = init?.method ?? "GET";
		calls.push(`${method} ${url}`);
		if (url === "/api/transcribe/status") {
			if (mode === "status") { entered.release(); await held.promise; }
			return Response.json({ available: true });
		}
		if (url === "/api/transcribe/jobs" && method === "POST") return Response.json({ id: "job-fixture", status: "done", stages: [], result: transcript });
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
		send(blob: Blob) {
			sent.push(blob);
			queueMicrotask(() => {
				if (mode === "retry" && sent.length === 1) {
					this.onerror?.(); controller.abort(); // connection dropped, then Stop before retry
				} else {
					this.onload?.(); // upload receipt arrived
					if (mode === "accepted") controller.abort(); // before inference can start
				}
			});
		}
		abort() { this.onabort?.(); }
	}
	globalThis.XMLHttpRequest = MockUpload as unknown as typeof XMLHttpRequest;
	let task: Promise<unknown> | undefined;
	try {
		useJobsStore.setState({ jobs: [] });
		useSpeechRuns.setState({ runs: [] });
		if (mode === "already" || mode === "tracked") controller.abort();
		task = (mode === "tracked" ? transcribeTracked({ media: audio, signal: controller.signal }) : transcribeWords({ media: audio, signal: controller.signal })).catch((error: Error) => error.name);
		if (mode === "status") { await entered.promise; controller.abort(); held.release(); }
		const outcome = await task;
		expect(sent).toHaveLength(mode === "accepted" || mode === "retry" || mode === "same" ? 1 : 0);
		expect(calls.filter(call => call === "POST /api/transcribe/jobs")).toHaveLength(mode === "same" ? 1 : 0);
		expect(calls.filter(call => call === "DELETE /api/transcribe/file/temporary-fixture")).toHaveLength(mode === "accepted" || mode === "same" ? 1 : 0);
		expect(outcome).toEqual(mode === "same" ? transcript : "AbortError");
		expect(unexpected).toEqual([]);
		if (mode === "already" || mode === "tracked") expect(calls).toEqual([]);
		if (mode === "tracked") {
			expect(useJobsStore.getState().jobs).toEqual([]);
			expect(useSpeechRuns.getState().runs).toEqual([]);
		}
	} finally {
		held.release(); await task; fetchMock.mockRestore(); useJobsStore.setState({ jobs: oldJobs }); useSpeechRuns.setState({ runs: oldRuns });
	}
});
