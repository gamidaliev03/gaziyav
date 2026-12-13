import { expect, test } from "bun:test";
import { downloadSample } from "../sample-download";

const ok = () => new Response("0000ftypisom00000000");
const input = { ru: true, onStep() {} };

test("retry a temporary failure on one file and preserve order, language and progress", async () => {
	const calls: string[] = [];
	const progress: number[] = [];
	const files = await downloadSample(
		{ ...input, onStep: n => progress.push(n) },
		async (url, options) => {
			calls.push(url);
			if (url === "sample/clip-3.mp4") return new Response("", { status: 503 });
			if (url.includes("?")) expect(options.cache).toBe("reload");
			return ok();
		}, [1],
	);
	expect(files.map(f => f.name)).toEqual(["clip-1.mp4", "clip-2.mp4", "clip-3.mp4", "voice-ru.m4a", "music.m4a"]);
	expect(calls).toHaveLength(6);
	expect(calls[5]).toBe("sample/clip-3.mp4?retry=1");
	expect(progress.at(-1)).toBe(5);
	expect(progress).toEqual([...progress].sort((a, b) => a - b));
});

test("an interrupted connection and a proxy returning HTML are retryable", async () => {
	let requests = 0;
	const files = await downloadSample({ ...input, ru: false }, async url => {
		if (url.includes("voice-en")) {
			requests++;
			if (requests === 1) throw new TypeError("interrupted");
			if (requests === 2) return new Response("<html>offline</html>");
		}
		return ok();
	}, [1, 2]);
	expect(requests).toBe(3);
	expect(files[3].type).toBe("audio/mp4");
});

test("permanent errors stop all siblings and hide raw server messages", async () => {
	let started = 0, stopped = 0;
	await expect(downloadSample(input, async (url, options) => {
		started++;
		if (url.endsWith("clip-2.mp4")) return new Response("missing", { status: 404 });
		return new Promise<Response>((_, reject) => options.signal!.addEventListener("abort", () => {
			stopped++;
			reject(new Error());
		}));
	}, [1])).rejects.toThrow("Проверьте интернет");
	expect(started).toBe(5);
	expect(stopped).toBe(4);
});

test("a user cancel during the backoff prevents all retries", async () => {
	const user = new AbortController();
	let n = 0;
	await expect(downloadSample({
		...input, signal: user.signal,
		onStep: (_, __, label) => { if (label.includes("Повторяем")) user.abort(); },
	}, async () => {
		n++;
		return new Response("", { status: 502 });
	}, [500])).rejects.toThrow();
	expect(n).toBe(5);
});

test("a stalled response times out and cannot keep the loading screen open forever", async () => {
	let requests = 0;
	await expect(downloadSample({ ...input, ru: false }, async (url, options) => {
		if (!url.includes("clip-1")) return ok();
		requests++;
		return new Promise<Response>((_, reject) =>
			options.signal!.addEventListener("abort", () => reject(new Error())));
	}, [1], 20)).rejects.toThrow("Check your connection");
	expect(requests).toBe(2);
});
