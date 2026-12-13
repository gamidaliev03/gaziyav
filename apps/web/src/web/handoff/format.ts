// Files are passed by the author. No account, path, local editor IDs or cloud job IDs travel with them.
export type Kind = "image" | "video";
export type Task = {
	type: "gaziyav-request";
	version: 1;
	id: string;
	kind: Kind;
	prompt: string;
	hash: string;
};

export const MAX_PROMPT = 4000;
export const MAX_REQUEST = 24 * 1024;
export const LIMIT_MB = { image: 32, video: 128 };
const HEADER = 1024;
const CHUNK = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;

export type Problem = "empty" | "long" | "private" | "request" | "kind" | "response" | "different" | "damaged" | "size" | "format" | "decode" | "unavailable" | "read";

export class TransferError extends Error {
	constructor(readonly problem: Problem) {
		super(problem);
	}
}

// An extra guard for common accidental pastes. Names and other personal details still need human review.
export function promptProblem(text: string): Problem | undefined {
	if (!text.trim()) return "empty";
	if (text.length > MAX_PROMPT) return "long";
	const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
	const contact = /[^\s@]+@[^\s@]+\.|(?:\+?\d[ ().-]*){10,}/;
	const location = /:\/\/|www\.|(?:^|[\s"'(])(?:[a-z]:[\\/]|\\\\|(?:~|\.{1,2})?\/[^/\s]+\/)/i;
	const credentials = /\b(?:bearer\s+|sk-|ghp_|github_pat_|AKIA)|(?:api[-_ ]?key|token|secret|password|пароль|ключ)\s*[:=]|[a-z\d_-]{32,}/i;
	if (controls.test(text) || contact.test(text) || location.test(text) || credentials.test(text)) return "private";
}

async function hash(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	if (!globalThis.crypto?.subtle) throw new TransferError("unavailable");
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
}

async function taskFor(id: string, kind: Kind, prompt: string): Promise<Task> {
	const problem = promptProblem(prompt);
	if (problem) throw new TransferError(problem);
	const body = { type: "gaziyav-request", version: 1, id, kind, prompt } as const;
	return { ...body, hash: await hash(encoder.encode(JSON.stringify(body))) };
}

export function createTask(kind: Kind, prompt: string): Promise<Task> {
	if (!globalThis.crypto?.randomUUID) throw new TransferError("unavailable");
	return taskFor(crypto.randomUUID(), kind, prompt.trim());
}

function fields(text: string, keys: string, issue: "request" | "response"): Record<string, unknown> {
	try {
		const value: unknown = JSON.parse(text);
		const allowed = keys.split(" ");
		if (value && typeof value === "object" && !Array.isArray(value) &&
			Object.keys(value).length === allowed.length && allowed.every(key => Object.hasOwn(value, key))) {
			return value as Record<string, unknown>;
		}
	} catch {}
	throw new TransferError(issue);
}

export async function readTask(input: string | File, kind: Kind): Promise<Task> {
	if ((typeof input === "string" ? input.length : input.size) > MAX_REQUEST) throw new TransferError("request");
	const text = typeof input === "string" ? input : await input.text();
	const { type, version, id, kind: requested, prompt, hash } = fields(text, "hash id kind prompt type version", "request");
	if (type !== "gaziyav-request" || version !== 1 || typeof id !== "string" || !uuid.test(id) ||
		typeof prompt !== "string" || (requested !== "image" && requested !== "video")) throw new TransferError("request");
	const task = await taskFor(id, requested, prompt);
	if (task.hash !== hash) throw new TransferError("damaged");
	if (requested !== kind) throw new TransferError("kind");
	return task;
}

const maxBytes = (kind: Kind) => LIMIT_MB[kind] * 1024 * 1024;

// Ignore file names and declared content types. The panel additionally decodes the image or a video frame.
async function mediaFile(blob: Blob, kind: Kind): Promise<File> {
	if (!blob.size || blob.size > maxBytes(kind)) throw new TransferError("size");
	const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
	const tag = String.fromCharCode(...bytes);
	let mime: string | undefined;
	if (kind === "image") {
		if (tag.startsWith("\x89PNG\r\n\x1a\n")) mime = "image/png";
		else if (tag.startsWith("\xff\xd8\xff")) mime = "image/jpeg";
		else if (tag.startsWith("RIFF") && tag.slice(8, 12) === "WEBP") mime = "image/webp";
	} else {
		if (tag.startsWith("\x1a\x45\xdf\xa3")) mime = "video/webm";
		else if (/^ftyp(isom|iso\d|mp4[12]|M4V |avc1|dash)/.test(tag.slice(4))) mime = "video/mp4";
	}
	if (!mime) throw new TransferError("format");
	return new File([blob], "gaziyav." + mime.split("/")[1].replace("jpeg", "jpg"), { type: mime });
}

// v1 = one short JSON line followed by the unmodified media. Hash 4 MiB blocks to bound peak memory.
// The checksum binds the exact request and bytes. It does not authenticate who chose that file.
async function checksum(task: Task, file: File, signal: AbortSignal) {
	const parts = ["gaziyav-result", 1, task.id, task.hash, file.type, file.size];
	for (let at = 0; at < file.size; at += CHUNK) {
		signal.throwIfAborted();
		parts.push(await hash(new Uint8Array(await file.slice(at, at + CHUNK).arrayBuffer())));
	}
	signal.throwIfAborted();
	const digest = await hash(encoder.encode(JSON.stringify(parts)));
	signal.throwIfAborted();
	return digest;
}

export async function packResult(task: Task, source: File, signal: AbortSignal) {
	const file = await mediaFile(source, task.kind);
	const header = { type: "gaziyav-result", version: 1, id: task.id, request: task.hash, size: file.size, hash: await checksum(task, file, signal) };
	return { file, blob: new Blob([JSON.stringify(header), "\n", file], { type: "application/octet-stream" }) };
}

export async function readResult(task: Task, response: Blob, signal: AbortSignal): Promise<File> {
	if (response.size > maxBytes(task.kind) + HEADER) throw new TransferError("size");
	const prefix = new Uint8Array(await response.slice(0, HEADER).arrayBuffer());
	const end = prefix.indexOf(10);
	if (end < 0) throw new TransferError("response");
	let line: string;
	try {
		line = new TextDecoder("utf-8", { fatal: true }).decode(prefix.subarray(0, end));
	} catch {
		throw new TransferError("response");
	}
	const { type, version, id, request, size, hash } = fields(line, "hash id request size type version", "response");
	if (type !== "gaziyav-result" || version !== 1 || typeof hash !== "string" || !sha.test(hash)) throw new TransferError("response");
	if (id !== task.id || request !== task.hash) throw new TransferError("different");
	const bytes = response.slice(end + 1);
	if (size !== bytes.size) throw new TransferError("damaged");
	const file = await mediaFile(bytes, task.kind);
	if (await checksum(task, file, signal) !== hash) throw new TransferError("damaged");
	return file;
}
