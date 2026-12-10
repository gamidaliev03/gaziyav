import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readLimitedBytes, readLimitedText, RequestBodyTooLarge } from "../request-body";

function parts(values: Uint8Array[]) {
	return new Request("http://localhost", { method: "POST", body: new ReadableStream({
		start(controller) {
			for (const value of values) controller.enqueue(value);
			controller.close();
		},
	}) });
}

test("project text keeps Request.text UTF-8 decoding and its UTF-16 unit limit across chunk boundaries", async () => {
	const raw = new TextEncoder().encode("\uFEFF猫😀");
	const chunks = [...raw].map(value => new Uint8Array([value]));
	expect(await readLimitedText(parts(chunks), 3)).toBe("猫😀");
	await expect(readLimitedText(parts(chunks), 2)).rejects.toBeInstanceOf(RequestBodyTooLarge);
	expect(await readLimitedText(parts([new Uint8Array([0xe2])]), 1)).toBe("\uFFFD");
});

test("project text handles empty chunks, partial BOM, stream errors, and reader cancellation on limit", async () => {
	const raw = new TextEncoder().encode("\uFEFFПривет🌍");
	const interleaved = [...raw].flatMap(value => [new Uint8Array(0), new Uint8Array([value])]);
	expect(await readLimitedText(parts(interleaved), 8)).toBe("Привет🌍");
	await expect(readLimitedText(parts(interleaved), 7)).rejects.toBeInstanceOf(RequestBodyTooLarge);

	// Partial BOM prefix without final byte decodes to replacement character
	expect(await readLimitedText(parts([new Uint8Array([0xef]), new Uint8Array([0xbb])]), 1)).toBe("\uFFFD");

	// Stream error propagates cleanly
	const failing = new Request("http://localhost", {
		method: "POST",
		body: new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode("ok"));
				controller.error(new Error("boom-stream"));
			},
		}),
	});
	await expect(readLimitedText(failing, 10)).rejects.toThrow("boom-stream");

	// Limit breach cancels the underlying stream
	let cancelled = false;
	const oversized = new Request("http://localhost", {
		method: "POST",
		body: new ReadableStream({
			pull(controller) {
				controller.enqueue(new TextEncoder().encode("abcdef"));
			},
			cancel() {
				cancelled = true;
			},
		}),
	});
	await expect(readLimitedText(oversized, 3)).rejects.toBeInstanceOf(RequestBodyTooLarge);
	expect(cancelled).toBe(true);
});

test("binary input accepts the limit exactly and rejects extra bytes without a declared length", async () => {
	const data = [new Uint8Array([1, 2]), new Uint8Array([3])];
	expect(await readLimitedBytes(parts(data), 3)).toEqual(new Uint8Array([1, 2, 3]));
	await expect(readLimitedBytes(parts(data), 2)).rejects.toBeInstanceOf(RequestBodyTooLarge);
});

test("rejecting an oversized project upload preserves the previous disk copy", async () => {
	const { POST } = await import("@/app/api/project-files/[[...path]]/route");
	const { MAX_PROJECT_CODE_UNITS, readProjectFile } = await import("@/services/storage/server/project-files");
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "project-body-limit-"));
	const prior = process.env.STUDIO_DATA_DIR;
	process.env.STUDIO_DATA_DIR = tmp;
	const id = "body-limit-fixture", ctx = { params: Promise.resolve({ path: [id] }) };
	const save = (body: string, extra?: Record<string, string>) => POST(new Request("http://localhost/api/project-files/" + id, {
		method: "POST", headers: { host: "localhost", "x-studio": "1", ...extra }, body,
	}), ctx);
	try {
		const time = new Date().toISOString();
		const good = JSON.stringify({
			v: 1, savedAt: Date.now(), media: [],
			project: { metadata: { id, name: "猫😀", createdAt: time, updatedAt: time },
				settings: { canvasSize: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 } }, scenes: [] },
		});
		expect((await save(good)).status).toBe(200);
		expect((await save("small fixture", { "content-length": String(3 * MAX_PROJECT_CODE_UNITS + 4) })).status).toBe(413);
		expect(readProjectFile(id)).toBe(good);
	} finally {
		if (prior === undefined) delete process.env.STUDIO_DATA_DIR;
		else process.env.STUDIO_DATA_DIR = prior;
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});
