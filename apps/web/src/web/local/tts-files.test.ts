import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { corruptFile, loadSpeechFile } from "./tts-files";

// SHA-256 of "abc". Neither the runtime nor the voice models are needed here.
const model = {
	url: "data:application/octet-stream,fixture",
	bytes: 3,
	sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
};
const expected = new TextEncoder().encode("abc");

afterEach(() => mock.restore());

function fixture(saved?: Response) {
	const request = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 503 }));
	const cache = {
		match: async () => saved,
		put: mock(async (_url: RequestInfo | URL, response: Response) => { saved = response; }),
		delete: mock(async () => { saved = undefined; return true; }),
	};
	const progress: number[] = [];
	const load = () => loadSpeechFile({ model, cache, report: (n) => progress.push(n) });
	return { load, request, cache, progress };
}

function interrupted() {
	return new Response(new ReadableStream<Uint8Array>({
		start(controller) { controller.enqueue(expected.slice(0, 1)); },
		pull(controller) { controller.error(new TypeError("offline")); },
	}));
}

test("a broken download is never cached, a retry verifies the file and the next run works offline", async () => {
	const { load, request, cache, progress } = fixture();
	request.mockResolvedValueOnce(interrupted()).mockResolvedValueOnce(new Response(expected));
	await expect(load()).rejects.toThrow("offline");
	expect(cache.put).not.toHaveBeenCalled();
	expect(progress).toEqual([]);
	expect(await load()).toEqual(expected);
	expect(await load()).toEqual(expected);
	expect(request).toHaveBeenCalledTimes(2);
	expect(cache.put).toHaveBeenCalledTimes(1);
	expect(progress).toEqual([3, 3]);
});

test("a failed digest cannot replay the same HTTP cache entry on retry", async () => {
	const { load, request, cache } = fixture();
	request.mockResolvedValueOnce(new Response("xyz")).mockResolvedValueOnce(new Response(expected));
	await expect(load()).rejects.toBe(corruptFile);
	expect(cache.put).not.toHaveBeenCalled();
	expect(cache.delete).not.toHaveBeenCalled();
	expect(await load()).toEqual(expected);
	expect(request).toHaveBeenLastCalledWith(model.url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
});

test("a cached stream that fails while reading is evicted before retry", async () => {
	const { load, request, cache } = fixture(interrupted());
	request.mockResolvedValueOnce(new Response(expected));
	await expect(load()).rejects.toThrow("offline");
	expect(cache.delete).toHaveBeenCalledWith(model.url);
	expect(request).not.toHaveBeenCalled();
	expect(await load()).toEqual(expected);
	expect(request).toHaveBeenCalledTimes(1);
});

test("a file larger than the manifest stops the transfer without storing partial data", async () => {
	const { load, request, cache, progress } = fixture();
	const cancel = mock(() => {});
	request.mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({
		start(controller) { controller.enqueue(new Uint8Array(model.bytes + 1)); },
		cancel,
	})));
	await expect(load()).rejects.toBe(corruptFile);
	expect(cancel).toHaveBeenCalledTimes(1);
	expect(cache.put).not.toHaveBeenCalled();
	expect(progress).toEqual([]);
});
