import { expect, test } from "bun:test";
import { convertForImport } from "../convert";

const input = new File(["fake camera data"], "take.mkv");
const output = { id: "j", status: "done", stages: [], result: { fileId: "temp", name: "take.mp4", mime: "video/mp4" } };

async function harness(status: "done" | "running", run: (f: {
	start: (signal?: AbortSignal) => Promise<File>;
	sends: () => number; xhrAborts: () => number; deleted: string[];
	polling: Promise<void>; releasePoll: () => void;
}) => Promise<void>) {
	const originalFetch = globalThis.fetch;
	const originalXHR = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
	let sends = 0, aborts = 0;
	const entered = Promise.withResolvers<void>(), pending = Promise.withResolvers<Response>();
	const deleted: string[] = [];
	class FakeXHR {
		status = 200; upload = {}; responseText = JSON.stringify(status === "done" ? output : { id: "j", status, stages: [] });
		onload: (() => void) | null = null; onabort: (() => void) | null = null;
		open() {} setRequestHeader() {}
		send() { sends++; this.onload?.(); }
		abort() { aborts++; this.onabort?.(); }
	}
	const fakeFetch = async (request: RequestInfo | URL, init?: RequestInit) => {
		const path = String(request);
		if (init?.method === "DELETE") { deleted.push(path); return new Response(); }
		if (path.endsWith("/jobs/j")) {
			entered.resolve();
			const signal = init?.signal;
			const abort = () => pending.reject(new DOMException("Cancelled", "AbortError"));
			signal?.addEventListener("abort", abort, { once: true });
			try { return await pending.promise; }
			finally { signal?.removeEventListener("abort", abort); }
		}
		if (path.endsWith("/file/temp")) {
			if (init?.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
			return new Response("converted bytes");
		}
		throw new Error("Unexpected request: " + path);
	};
	Object.defineProperty(globalThis, "XMLHttpRequest", { configurable: true, writable: true, value: FakeXHR });
	globalThis.fetch = fakeFetch as typeof fetch;
	try {
		await run({ start: signal => convertForImport({ file: input, kind: "video", signal }),
			sends: () => sends, xhrAborts: () => aborts, deleted, polling: entered.promise,
			releasePoll: () => pending.resolve(Response.json(output)) });
	} finally {
		globalThis.fetch = originalFetch;
		if (originalXHR) Object.defineProperty(globalThis, "XMLHttpRequest", originalXHR);
		else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
	}
}

test("pre-cancelled imports never upload their source file", () => harness("done", async f => {
	const controller = new AbortController(); controller.abort();
	await expect(f.start(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
	expect(f.sends()).toBe(0);
	expect(f.deleted).toEqual([]);
}));

test("Cancel while the status request is stuck aborts it and stops the known local job without waiting for a reply", () => harness("running", async f => {
	const controller = new AbortController();
	const outcome = f.start(controller.signal).then(() => "done", e => (e as Error).name);
	await f.polling;
	controller.abort();
	const beforeRelease = await Promise.race([outcome, new Promise(resolve => setTimeout(() => resolve("still waiting"), 100))]);
	f.releasePoll(); await outcome;
	expect(beforeRelease).toBe("AbortError");
	expect(f.deleted).toEqual(["/api/studio/jobs/j"]);
}));

test("completed transfers release the signal listener instead of keeping the prior XHR alive", () => harness("done", async f => {
	const controller = new AbortController();
	const file = await f.start(controller.signal);
	expect(await file.text()).toBe("converted bytes");
	expect(file.name).toBe("take.mp4");
	expect(f.deleted).toEqual(["/api/studio/file/temp"]);
	controller.abort();
	expect(f.xhrAborts()).toBe(0);
}));
