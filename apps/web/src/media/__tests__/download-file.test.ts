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

function disk(beforeWrite?: () => Promise<void>) {
	const entries = new Map<string, File | null>();
	const parts: Array<Uint8Array<ArrayBuffer>> = [];
	const writes = mock(async (chunk: Uint8Array) => {
		await beforeWrite?.();
		parts.push(new Uint8Array(chunk));
	});
	const aborted = mock(async (_reason: unknown) => {});
	const directory = {
		keys: async function* () { yield* entries.keys(); },
		getFileHandle: async (name: string) => {
			entries.set(name, null);
			return {
				getFile: async () => entries.get(name),
				createWritable: async () => new WritableStream<Uint8Array>({
					write: writes,
					abort: aborted,
					close: () => { entries.set(name, new File(parts, name)); },
				}),
			};
		},
		removeEntry: async (name: string) => { entries.delete(name); },
	};
	Object.defineProperty(navigator, "storage", {
		configurable: true,
		value: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) },
	});
	return { entries, writes, aborted };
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

test("a cancellable download waits for each disk write before requesting more data", async () => {
	let written = 0;
	const { entries } = disk(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
		written++;
	});
	let sent = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (sent !== written) throw new Error("Read ahead of disk");
			controller.enqueue(bytes.subarray(sent, sent + 1));
			sent++;
			if (sent === bytes.length) controller.close();
		},
	}, { highWaterMark: 0 });
	spyOn(globalThis, "fetch").mockResolvedValueOnce(failingBlob()).mockResolvedValueOnce(new Response(body));
	const result = await downloadMediaFile({ ...download, signal: new AbortController().signal });
	expect(written).toBe(bytes.length);
	expect(new Uint8Array(await result.file.arrayBuffer())).toEqual(bytes);
	expect(body.locked).toBe(false);
	await result.release?.();
	expect(entries.size).toBe(0);
});

test("a failed or incomplete fallback leaves no staged download", async () => {
	const { entries } = disk();
	spyOn(globalThis, "fetch").mockResolvedValueOnce(failingBlob()).mockResolvedValueOnce(new Response(bytes, { headers: { "content-length": "8" } }));
	await expect(downloadMediaFile(download)).rejects.toThrow("incomplete");
	expect(entries.size).toBe(0);
});

test.each([0, 1])("cancelling a stalled read releases both streams and the staged file (chunks written = %i)", async (chunks) => {
	const { entries, writes, aborted } = disk();
	const abort = new AbortController();
	const reason = new DOMException("Download stopped", "AbortError");
	const cancel = mock((_reason: unknown) => {});
	let stagedDuringAbort = false;
	aborted.mockImplementation(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
		stagedDuringAbort = entries.size === 1;
	});
	const body = new ReadableStream<Uint8Array>({
		start(controller) { if (chunks) controller.enqueue(bytes); },
		// The remote end stays silent. Cancellation must not depend on another chunk.
		pull() { setTimeout(() => abort.abort(reason), 0); },
		cancel,
	}, { highWaterMark: 0 });
	spyOn(globalThis, "fetch").mockResolvedValueOnce(failingBlob()).mockResolvedValueOnce(new Response(body));
	await expect(downloadMediaFile({ ...download, signal: abort.signal })).rejects.toBe(reason);
	expect(writes).toHaveBeenCalledTimes(chunks);
	expect(cancel).toHaveBeenCalledTimes(1);
	expect(cancel).toHaveBeenCalledWith(reason);
	expect(aborted).toHaveBeenCalledTimes(1);
	expect(aborted).toHaveBeenCalledWith(reason);
	expect(stagedDuringAbort).toBe(true);
	expect(body.locked).toBe(false);
	expect(entries.size).toBe(0);
});

test("a failed disk write cancels the response and keeps the original quota error", async () => {
	const quota = new DOMException("No space left", "QuotaExceededError");
	const { entries } = disk(async () => { throw quota; });
	const cancel = mock((_reason: unknown) => {});
	const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); }, cancel });
	spyOn(globalThis, "fetch").mockResolvedValueOnce(failingBlob()).mockResolvedValueOnce(new Response(body));
	await expect(downloadMediaFile({ ...download, signal: new AbortController().signal })).rejects.toBe(quota);
	expect(cancel).toHaveBeenCalledWith(quota);
	expect(body.locked).toBe(false);
	expect(entries.size).toBe(0);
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
