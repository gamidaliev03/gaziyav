// No storage, network or DOM. A review belongs to the bytes of a particular
// export, independently of the name, timestamp or MIME type on either device.
const CHUNK_SIZE = 4 * 1024 * 1024;
const HASH_SIZE = 32;
const VERSION = 1;
const TYPE = "gaziyav-review";
const KEY = /^v1-[0-9a-f]{64}$/;
const MAX_JSON_LENGTH = 1024 * 1024;

function requireValid(condition) {
	if (!condition) throw new Error("invalid");
}

function checkAbort(signal) {
	if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

// Web Crypto has no incremental digest API. The v1 input to the final SHA-256
// is SHA-256(chunk 0) || ... || SHA-256(chunk n) || uint64be(file size).
// Retain 8 KiB per GiB of video, plus the one slice currently being hashed.
async function hashChunks(file, signal, onProgress) {
	const size = file.size;
	const count = Math.ceil(size / CHUNK_SIZE);
	const summary = new Uint8Array(count * HASH_SIZE + 8);
	new DataView(summary.buffer).setBigUint64(summary.length - 8, BigInt(size));
	onProgress?.(0);
	for (let i = 0; i < count; i++) {
		checkAbort(signal);
		const start = i * CHUNK_SIZE;
		const end = Math.min(start + CHUNK_SIZE, size);
		const bytes = await file.slice(start, end).arrayBuffer();
		checkAbort(signal);
		requireValid(bytes.byteLength === end - start);
		const hash = await crypto.subtle.digest("SHA-256", bytes);
		checkAbort(signal);
		summary.set(new Uint8Array(hash), i * HASH_SIZE);
		if (end < size) onProgress?.(end / size);
	}
	checkAbort(signal);
	const result = await crypto.subtle.digest("SHA-256", summary);
	checkAbort(signal);
	const hex = Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, "0")).join("");
	onProgress?.(1);
	checkAbort(signal);
	return "v1-" + hex;
}

export async function fingerprint(file, signal, onProgress) {
	requireValid(signal == null || signal instanceof AbortSignal);
	checkAbort(signal);
	requireValid(file instanceof Blob && Number.isSafeInteger(file.size) && file.size >= 0);
	requireValid(onProgress == null || typeof onProgress === "function");
	if (!signal) return hashChunks(file, signal, onProgress);
	// Some file providers can stall on a read. Reject immediately on abort;
	// once the in-flight operation settles, its checkpoint prevents further work.
	let abort;
	const cancelled = new Promise((_, reject) => {
		abort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
		signal.addEventListener("abort", abort, { once: true });
	});
	try {
		return await Promise.race([hashChunks(file, signal, onProgress), cancelled]);
	} finally {
		signal.removeEventListener("abort", abort);
	}
}

const isTime = (ms) => Number.isSafeInteger(ms) && ms >= 0;
const pad = (n) => String(n).padStart(2, "0");

export function timecode(ms) {
	requireValid(isTime(ms));
	const hours = Math.floor(ms / 3600000);
	const minutes = Math.floor(ms / 60000) % 60;
	const seconds = Math.floor(ms / 1000) % 60;
	const fraction = String(ms % 1000).padStart(3, "0");
	return (hours ? pad(hours) + ":" : "") + pad(minutes) + ":" + pad(seconds) + "." + fraction;
}

function validateMedia(key, durationMs) {
	requireValid(typeof key === "string" && KEY.test(key) && isTime(durationMs));
}

function copyNotes(notes, durationMs) {
	requireValid(Array.isArray(notes) && notes.length <= 200);
	const clean = [];
	for (const note of notes) {
		requireValid(note && typeof note === "object" && !Array.isArray(note));
		const { ms, text, done } = note;
		requireValid(isTime(ms) && ms <= durationMs && typeof done === "boolean");
		// Count Unicode code points so a single emoji does not consume two slots.
		requireValid(typeof text === "string" && text.length <= 1000 && text.trim() && Array.from(text).length <= 500);
		clean.push({ ms, text, done });
	}
	return clean;
}

export function pack(key, durationMs, notes) {
	validateMedia(key, durationMs);
	return JSON.stringify({ type: TYPE, version: VERSION, key, durationMs, notes: copyNotes(notes, durationMs) });
}

// Text remains literal. Render it with textContent, including any angle brackets.
export function unpack(text, key, durationMs) {
	validateMedia(key, durationMs);
	requireValid(typeof text === "string" && text.length <= MAX_JSON_LENGTH);
	let data;
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error("invalid");
	}
	requireValid(data?.type === TYPE && data.version === VERSION);
	validateMedia(data.key, data.durationMs);
	const notes = copyNotes(data.notes, data.durationMs);
	if (data.key !== key || data.durationMs !== durationMs) throw new Error("mismatch");
	return notes;
}
