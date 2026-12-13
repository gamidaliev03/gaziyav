import { describe, expect, test } from "bun:test";
import { createTask, LIMIT_MB, MAX_PROMPT, MAX_REQUEST, packResult, readResult, readTask } from "../format";

const signal = new AbortController().signal;
// Container prefixes only. Browser checks separately exercise real image / video decoding.
const image = new File([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), "pixels"], "sensitive-source.png", { type: "text/plain" });
const video = new File(["\0\0\0 ftypisom", new Uint8Array(4194304), "end"], "private-source.mp4");
const request = () => createTask("image", "  Лось на рассвете 🌅  ");

describe("portable request", () => {
	test("only the selected task is transferred, by text or file", async () => {
		const task = await request();
		const text = JSON.stringify(task);
		expect(Object.keys(task).sort()).toEqual(["hash", "id", "kind", "prompt", "type", "version"]);
		expect(task.prompt).toBe("Лось на рассвете 🌅");
		expect(await readTask(text, "image")).toEqual(task);
		expect(await readTask(new File([text], "name.json"), "image")).toEqual(task);
		expect((await request()).id).not.toBe(task.id);
	});
	test("rejects empty, oversized and private input", async () => {
		for (const text of [" ", "a ".repeat(MAX_PROMPT), "file:///some/file", "/Users/person/file", "C:\\Users\\me", "user@example.invalid", "sk-test-only", "Bearer fake", "+1 (234) 567 89 00", "a\u202eb"]) {
			await expect(createTask("image", text)).rejects.toThrow();
		}
		await expect(readTask(new File([new Uint8Array(MAX_REQUEST + 1)], "large"), "image")).rejects.toThrow("request");
	});
	test("only this version, kind and complete schema with exact fingerprint", async () => {
		const task = await request();
		for (const item of [null, [], 12, { ...task, version: 2 }, { ...task, kind: "sound" }, { ...task, cost: 0 }, { ...task, id: 42 }, { ...task, prompt: {} }, { ...task, prompt: "другое" }, { ...task, hash: "x" }]) {
			await expect(readTask(JSON.stringify(item), "image")).rejects.toThrow();
		}
		await expect(readTask(JSON.stringify(task), "video")).rejects.toThrow("kind");
		await expect(readTask("{", "image")).rejects.toThrow("request");
	});
});

describe("manual result file", () => {
	test("no names or prompt, original bytes and type recovered", async () => {
		const task = await request();
		const { blob } = await packResult(task, image, signal);
		expect(await blob.text()).not.toContain(image.name);
		expect(await blob.text()).not.toContain(task.prompt);
		const result = await readResult(task, blob, signal);
		expect(result.name).toBe("gaziyav.png");
		expect(result.type).toBe("image/png");
		expect(await result.arrayBuffer()).toEqual(await image.arrayBuffer());
	});
	test("new task with identical text, swapped IDs, altered media or versions cannot match", async () => {
		const task = await request();
		const other = await request();
		const { blob } = await packResult(task, image, signal);
		await expect(readResult(other, blob, signal)).rejects.toThrow("different");
		await expect(readResult({ ...task, hash: other.hash }, blob, signal)).rejects.toThrow("different");
		const header = JSON.parse((await blob.text()).split("\n")[0]);
		const amended = (o: object) => new Blob([JSON.stringify({ ...header, ...o }), "\n", image]);
		await expect(readResult(task, amended({ extra: 1 }), signal)).rejects.toThrow("response");
		await expect(readResult(task, amended({ version: 2 }), signal)).rejects.toThrow("response");
		await expect(readResult(other, amended({ id: other.id, request: other.hash }), signal)).rejects.toThrow("damaged");
		await expect(readResult(task, blob.slice(0, -1), signal)).rejects.toThrow("damaged");
		await expect(readResult(task, new Blob([blob.slice(0, -1), "x"]), signal)).rejects.toThrow("damaged");
		await expect(readResult(task, new Blob(["broken"]), signal)).rejects.toThrow("response");
	});
	test("wrong kind, arbitrary data and oversized payloads do not enter the decoder", async () => {
		const task = await request();
		await expect(packResult(task, video, signal)).rejects.toThrow("format");
		await expect(packResult(task, new File(["<svg/>"], "image.png", { type: "image/png" }), signal)).rejects.toThrow("format");
		await expect(packResult(task, new File([], "empty"), signal)).rejects.toThrow("size");
		const huge = { size: LIMIT_MB.image * 1024 * 1024 + 1025 } as File;
		await expect(packResult(task, huge, signal)).rejects.toThrow("size");
		await expect(readResult(task, huge, signal)).rejects.toThrow("size");
	});
	test("multi-block video validates the last block and honours cancellation", async () => {
		const task = await createTask("video", "slow pan");
		const { blob } = await packResult(task, video, signal);
		expect((await readResult(task, blob, signal)).type).toBe("video/mp4");
		await expect(readResult(task, new Blob([blob.slice(0, -1), "x"]), signal)).rejects.toThrow("damaged");
		await expect(readResult(task, blob, AbortSignal.abort())).rejects.toThrow();
		await expect(packResult(task, video, AbortSignal.abort())).rejects.toThrow();
	});
});
