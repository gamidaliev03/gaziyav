import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fingerprint, pack, timecode, unpack } from "./site/review/core.mjs";

const chunkSize = 4 * 1024 * 1024;
const key = "v1-" + "ab".repeat(32);
const otherKey = "v1-" + "cd".repeat(32);
const invalid = { name: "Error", message: "invalid" };
const mismatch = { name: "Error", message: "mismatch" };
const note = { ms: 1000, text: "Сделать светлее", done: false };

// Independent v1 reference using Node's incremental SHA-256 rather than Web Crypto.
function expected(chunks) {
	const hash = createHash("sha256");
	const size = Buffer.alloc(8);
	size.writeBigUInt64BE(BigInt(chunks.reduce((sum, buffer) => sum + buffer.length, 0)));
	for (const bytes of chunks) hash.update(createHash("sha256").update(bytes).digest());
	return "v1-" + hash.update(size).digest("hex");
}

test("the full blob is read in consecutive 4 MiB slices and progress finishes exactly once", async () => {
	const reads = [];
	class LocalBlob extends Blob {
		arrayBuffer() { assert.fail("whole-file read"); }
		slice(start, end) {
			reads.push([start, end]);
			return super.slice(start, end);
		}
	}
	const chunks = [Buffer.alloc(chunkSize, 1), Buffer.alloc(chunkSize, 2), Buffer.from([3])];
	const video = new LocalBlob(chunks);
	const updates = [];
	const actual = await fingerprint(video, new AbortController().signal, (value) => updates.push(value));
	assert.equal(actual, expected(chunks));
	assert.deepEqual(reads, [[0, chunkSize], [chunkSize, chunkSize * 2], [chunkSize * 2, video.size]]);
	assert.deepEqual(updates, [0, chunkSize / video.size, chunkSize * 2 / video.size, 1]);

	// Same size, first bytes and last bytes. Only one byte in the middle changes.
	chunks[1][200] ^= 1;
	assert.notEqual(await fingerprint(new Blob(chunks)), actual);
});

test("empty, exact-boundary and renamed files keep deterministic keys", async () => {
	const progress = [];
	assert.equal(await fingerprint(new Blob(), undefined, (n) => progress.push(n)), expected([]));
	assert.deepEqual(progress, [0, 1]);
	const full = Buffer.alloc(chunkSize, 42);
	assert.equal(await fingerprint(new Blob([full])), expected([full]));
	const a = new File(["abc"], "first.mov", { type: "video/quicktime", lastModified: 123 });
	const b = new File(["abc"], "renamed.mp4", { type: "video/mp4", lastModified: 456 });
	assert.equal(await fingerprint(a), "v1-01319eda4720b1a5ee319f9b4044c0fd59e3bfa76488a2f63f36919bccce68b4");
	assert.equal(await fingerprint(a), await fingerprint(b));
	await assert.rejects(fingerprint(null), invalid);
	await assert.rejects(fingerprint(a, {}), invalid);
	await assert.rejects(fingerprint(a, null, true), invalid);
});

test("an aborted fingerprint neither reads another slice nor reports completion", async () => {
	const controller = new AbortController();
	const progress = [];
	let count = 0;
	class LocalBlob extends Blob {
		slice(start, end) { count++; return super.slice(start, end); }
	}
	const file = new LocalBlob([Buffer.alloc(chunkSize + 1)]);
	await assert.rejects(fingerprint(file, controller.signal, (fraction) => {
		progress.push(fraction);
		if (fraction > 0) controller.abort();
	}), { name: "AbortError" });
	assert.deepEqual(progress, [0, chunkSize / file.size]);
	assert.equal(count, 1);
	await assert.rejects(fingerprint(file, controller.signal, () => assert.fail("already aborted")), { name: "AbortError" });
	assert.equal(count, 1);
});

test("cancel also releases the caller when a file provider stalls", { timeout: 2000 }, async () => {
	const controller = new AbortController();
	let finish;
	class PendingBlob extends Blob {
		slice() {
			return { arrayBuffer: () => new Promise((resolve) => { finish = resolve; }) };
		}
	}
	const seen = [];
	const pending = fingerprint(new PendingBlob(["x"]), controller.signal, (n) => seen.push(n));
	controller.abort();
	await assert.rejects(pending, { name: "AbortError" });
	finish(new ArrayBuffer(1));
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(seen, [0]);
});

test("timecode includes hours only when needed, without wrapping at 24 hours", () => {
	for (const [ms, label] of [
		[0, "00:00.000"], [7, "00:00.007"], [61002, "01:01.002"],
		[3599999, "59:59.999"], [3600000, "01:00:00.000"], [360061999, "100:01:01.999"],
	]) assert.equal(timecode(ms), label);
	for (const ms of [null, "1", -1, 0.5, NaN, Infinity, 2 ** 53]) assert.throws(() => timecode(ms), invalid);
});

test("the exchange contains only the file key, duration, schema and plain notes in the given order", () => {
	const first = { ms: 0, text: 'Титр «<b>го́род</b>» & "дом"\n🌇', done: true };
	const document = pack(key, 1000, [{ ...note, name: "private.mov", source: "/secret/path" }, first]);
	assert.deepEqual(JSON.parse(document), {
		type: "gaziyav-review", version: 1, key, durationMs: 1000, notes: [note, first],
	});
	assert.deepEqual(unpack(document, key, 1000), [note, first]);
	assert.deepEqual(unpack(pack(key, 0, []), key, 0), []);
	const imported = JSON.parse(document);
	imported.notes[0].name = "private.mov";
	assert.deepEqual(unpack(JSON.stringify(imported), key, 1000), [note, first]);
});

test("different valid keys or durations signal a mismatch, including a shorter destination", () => {
	const document = pack(key, 1000, [note]);
	assert.throws(() => unpack(document, otherKey, 1000), mismatch);
	assert.throws(() => unpack(document, key, 999), mismatch);
	assert.throws(() => unpack(document, key, 1001), mismatch);
});

test("reject malformed documents and unsupported versions", () => {
	const data = JSON.parse(pack(key, 1000, [note]));
	for (const bad of [undefined, "", "null", "false", "[]", "{}", "broken", " ".repeat(1024 * 1024) + JSON.stringify(data)]) {
		assert.throws(() => unpack(bad, key, 1000), invalid);
	}
	for (const patch of [
		{ type: "project" }, { version: 2 }, { key: "private.mp4" }, { key: key.slice(1) },
		{ durationMs: 1.1 }, { durationMs: -1 }, { durationMs: "1000" }, { notes: null },
	]) assert.throws(() => unpack(JSON.stringify({ ...data, ...patch }), key, 1000), invalid);
	assert.throws(() => pack("v1-", 1, []), invalid);
	assert.throws(() => pack(key, Infinity, []), invalid);
	assert.throws(() => unpack(JSON.stringify(data), key, -1), invalid);
});

test("the same note validation runs before saving and after parsing", () => {
	const limit = Array.from({ length: 200 }, () => ({ ...note, text: "👍".repeat(500) }));
	assert.deepEqual(unpack(pack(key, 1000, limit), key, 1000), limit);
	const base = JSON.parse(pack(key, 1000, []));
	for (const notes of [
		{}, null, [null], new Array(2), [...limit, note], [{ ...note, ms: -1 }], [{ ...note, ms: 1001 }],
		[{ ...note, ms: "123" }], [{ ...note, ms: 1.5 }], [{ ...note, done: 1 }], [{ ...note, done: undefined }],
		[{ ...note, text: "  " }], [{ ...note, text: 123 }], [{ ...note, text: "я".repeat(501) }],
		[{ ...note, text: "👍".repeat(501) }],
	]) {
		assert.throws(() => pack(key, 1000, notes), invalid);
		assert.throws(() => unpack(JSON.stringify({ ...base, notes }), key, 1000), invalid);
	}
});
