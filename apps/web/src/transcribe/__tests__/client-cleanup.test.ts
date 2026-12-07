import { afterEach, describe, expect, mock, test } from "bun:test";
import { transcribeWords } from "../client";

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;

afterEach(() => {
	globalThis.fetch = originalFetch;
	globalThis.XMLHttpRequest = originalXhr;
	mock.restore();
});

describe("transcription temporary files", () => {
	test("the upload is removed when creating the transcription job fails", async () => {
		class Upload {
			upload = {};
			responseText = JSON.stringify({ fileId: "temporary-upload" });
			status = 200;
			onload: (() => void) | null = null;
			onabort: (() => void) | null = null;
			onerror: (() => void) | null = null;
			open() {}
			setRequestHeader() {}
			send() { queueMicrotask(() => this.onload?.()); }
			abort() { this.onabort?.(); }
		}
		globalThis.XMLHttpRequest = Upload as unknown as typeof XMLHttpRequest;
		const calls: Array<{ url: string; method: string }> = [];
		globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			calls.push({ url, method });
			if (url.endsWith("/status")) return Response.json({ available: true });
			if (url.endsWith("/jobs")) return Response.json({ error: "engine unavailable" }, { status: 503 });
			return Response.json({});
		}) as unknown as typeof fetch;

		await expect(transcribeWords({ media: new Blob(["synthetic audio"]) })).rejects.toThrow("engine unavailable");
		expect(calls).toContainEqual({ url: "/api/transcribe/file/temporary-upload", method: "DELETE" });
	});

	test("polling leaves no abort listeners on the caller's long-lived signal", async () => {
		class Upload {
			upload = {};
			responseText = JSON.stringify({ fileId: "temporary-upload" });
			status = 200;
			onload: (() => void) | null = null;
			onabort: (() => void) | null = null;
			onerror: (() => void) | null = null;
			open() {}
			setRequestHeader() {}
			send() { queueMicrotask(() => this.onload?.()); }
			abort() { this.onabort?.(); }
		}
		globalThis.XMLHttpRequest = Upload as unknown as typeof XMLHttpRequest;
		globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			if (url.endsWith("/status")) return Response.json({ available: true });
			if (url.endsWith("/jobs") && init?.method === "POST") return Response.json({ id: "job", status: "running", stages: [] });
			if (url.endsWith("/jobs/job")) return Response.json({ id: "job", status: "succeeded", stages: [], result: { words: [], speech: [], language: "en", duration: 1 } });
			return Response.json({});
		}) as unknown as typeof fetch;
		const controller = new AbortController();
		let listeners = 0;
		const add = controller.signal.addEventListener.bind(controller.signal);
		const remove = controller.signal.removeEventListener.bind(controller.signal);
		controller.signal.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
			if (type === "abort") listeners++;
			add(type, listener, options);
		}) as typeof controller.signal.addEventListener;
		controller.signal.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
			if (type === "abort") listeners--;
			remove(type, listener, options);
		}) as typeof controller.signal.removeEventListener;

		await transcribeWords({ media: new Blob(["synthetic audio"]), signal: controller.signal });
		expect(listeners).toBe(0);
	});

	test("an aborted upload removes its abort listener", async () => {
		class Upload {
			upload = {};
			onload: (() => void) | null = null;
			onabort: (() => void) | null = null;
			onerror: (() => void) | null = null;
			open() {}
			setRequestHeader() {}
			send() { queueMicrotask(() => this.abort()); }
			abort() { this.onabort?.(); }
		}
		globalThis.XMLHttpRequest = Upload as unknown as typeof XMLHttpRequest;
		const controller = new AbortController();
		let listeners = 0;
		const add = controller.signal.addEventListener.bind(controller.signal);
		const remove = controller.signal.removeEventListener.bind(controller.signal);
		controller.signal.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
			if (type === "abort") listeners++;
			add(type, listener, options);
		}) as typeof controller.signal.addEventListener;
		controller.signal.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
			if (type === "abort") listeners--;
			remove(type, listener, options);
		}) as typeof controller.signal.removeEventListener;

		await expect(transcribeWords({ media: new Blob(["synthetic audio"]), signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
		expect(listeners).toBe(0);
	});
});
