import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { downloadMediaFile, MediaDownloadError } from "../download-file";

const download = { url: "/api/studio/file/test", name: "AI layer.mov" };
const bytes = new Uint8Array([1, 2, 3, 4, 5]);
const mime = "video/quicktime";

const originalStorage = Object.getOwnPropertyDescriptor(navigator, "storage");
afterEach(() => {
	mock.restore();
	if (originalStorage) Object.defineProperty(navigator, "storage", originalStorage);
	else Reflect.deleteProperty(navigator, "storage");
});

function disk() {
	const entries = new Map<string, File | null>();
	const parts: Array<Uint8Array<ArrayBuffer>> = [];
	const writes = mock((chunk: Uint8Array) => { parts.push(new Uint8Array(chunk)); });
	const aborts = mock(() => {});
	const directory = {
		keys: async function* () { yield* entries.keys(); },
		getFileHandle: async (name: string) => {
			entries.set(name, null);
			return {
				getFile: async () => entries.get(name),
				createWritable: async () => new WritableStream<Uint8Array>({
					write: writes,
					close: () => { entries.set(name, new File(parts, name)); },
					abort: aborts,
				}),
			};
		},
		removeEntry: async (name: string) => { entries.delete(name); },
	};
	Object.defineProperty(navigator, "storage", {
		configurable: true,
		value: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) },
	});
	return { entries, writes, aborts };
}

function jsonError(status: number) {
	return Response.json({ error: "Missing result" }, { status });
}

function failingBlob(beforeFailure: () => void = () => {}) {
	const response = new Response(null);
	spyOn(response, "blob").mockImplementation(async () => {
		beforeFailure();
		throw new TypeError("Failed to fetch");
	});
	return response;
}

test("a normal media download uses one GET and keeps the response MIME", async () => {
	const fetch = spyOn(globalThis, "fetch").mockResolvedValue(new Response(bytes, { headers: { "content-type": mime } }));
	const result = await downloadMediaFile(download);
	expect(result.file.name).toBe(download.name);
	expect(result.file.type).toBe(mime);
	expect(result.file.size).toBe(bytes.length);
	expect(result.release).toBeUndefined();
	expect(fetch).toHaveBeenCalledTimes(1);
});

test("a browser blob rejection streams the same result to a releasable file", async () => {
	const { entries, writes } = disk();
	const expired = `${Date.now() - 2 * 86400000}-abcdef.download`;
	entries.set(expired, null);
	const response = new Response(new ReadableStream({
		start(controller) {
			controller.enqueue(bytes.subarray(0, 2));
			controller.enqueue(bytes.subarray(2));
			controller.close();
		},
	}), { headers: { "content-type": mime, "content-length": String(bytes.length) } });
	const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(failingBlob()).mockResolvedValueOnce(response);
	const result = await downloadMediaFile({ ...download, headers: { "X-Studio": "1" } });
	expect(result.file.name).toBe(download.name);
	expect(result.file.type).toBe(mime);
	expect(new Uint8Array(await result.file.arrayBuffer())).toEqual(bytes);
	expect(writes).toHaveBeenCalledTimes(2);
	expect(fetch).toHaveBeenNthCalledWith(1, download.url, { headers: { "X-Studio": "1" }, signal: undefined });
	expect(fetch).toHaveBeenNthCalledWith(2, download.url, { headers: { "X-Studio": "1" }, signal: undefined });
	expect(entries.has(expired)).toBe(false);
	expect(entries.size).toBe(1);
	await result.release?.();
	expect(entries.size).toBe(0);
});

test("a failed or incomplete fallback leaves no staged download", async () => {
	const { entries } = disk();
	spyOn(globalThis, "fetch").mockResolvedValueOnce(failingBlob()).mockResolvedValueOnce(new Response(bytes, { headers: { "content-length": "8" } }));
	await expect(downloadMediaFile(download)).rejects.toThrow("incomplete");
	expect(entries.size).toBe(0);
});

test("an interrupted stream is cancelled and leaves no staged download", async () => {
	const { entries, aborts } = disk();
	const abort = new AbortController();
	const cancel = mock(() => {});
	const realFetch = globalThis.fetch;
	const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(failingBlob());
	fetch.mockImplementationOnce(Object.assign(async (_url: Parameters<typeof realFetch>[0], init?: Parameters<typeof realFetch>[1]) => {
		// Model Fetch, not a standalone stream disconnected from its request:
		// aborting the actual fetch signal cancels the network transport AND
		// errors any pending body read. Bun 1.2.18's bare pipeTo(signal)
		// hangs on a stalled pull if the mock ignores request cancellation.
		const signal = init?.signal;
		expect(signal).toBe(abort.signal);
		let finished = false;
		let scheduled = false;
		function stopTransport() {
			if (finished) return;
			finished = true;
			cancel();
		}
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				signal?.addEventListener("abort", () => {
					stopTransport();
					controller.error(signal.reason);
				}, { once: true });
			},
			pull() {
				if (!scheduled) {
					scheduled = true;
					setTimeout(() => abort.abort(), 0);
				}
			},
			cancel: stopTransport,
		});
		return new Response(body);
	}, { preconnect: realFetch.preconnect }));
	await expect(downloadMediaFile({ ...download, signal: abort.signal })).rejects.toThrow();
	expect(cancel).toHaveBeenCalledTimes(1);
	expect(aborts).toHaveBeenCalledTimes(1);
	expect(entries.size).toBe(0);
	expect(fetch).toHaveBeenCalledTimes(2);
});

test("HTTP failures preserve the status and cancellation skips the second GET", async () => {
	const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonError(404));
	try {
		await downloadMediaFile(download);
		throw new Error("A missing result cannot be downloaded");
	} catch (error) {
		expect(error).toBeInstanceOf(MediaDownloadError);
		expect((error as MediaDownloadError).status).toBe(404);
	}
	const controller = new AbortController();
	fetch.mockResolvedValueOnce(failingBlob(() => controller.abort()));
	await expect(downloadMediaFile({ ...download, signal: controller.signal })).rejects.toThrow();
	expect(fetch).toHaveBeenCalledTimes(2);
});
