// The «.gaziyav» project file: the magic line, a 4-byte header length, JSON, then the media bytes.
import type { SerializedProject } from "@/services/storage/types";
import type { MediaAsset } from "@/media/types";

export const MAGIC = "GAZIYAV-PROJECT 1\n";
export const EXTENSION = ".gaziyav";
const PREFIX_BYTES = MAGIC.length + 4;
// Bound the one allocation we make for an untrusted file. Media never shares this limit.
const MAX_HEADER_BYTES = 64 * 1024 * 1024;

export interface Header {
	project: SerializedProject;
	media: Array<{ meta: Omit<MediaAsset, "file" | "url">; name: string; type: string; size: number }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function validMediaId(v: unknown): v is string {
	return typeof v === "string" && v.length > 0 && v.length <= 255 && v !== "." && v !== ".." && !/[\\/\u0000-\u001f]/.test(v);
}

export function encode(header: Header, files: Blob[]): Blob {
	const json = new TextEncoder().encode(JSON.stringify(header));
	if (json.byteLength > MAX_HEADER_BYTES) throw new Error("The project information is too large to save in a project file.");
	const size = new Uint8Array(4);
	new DataView(size.buffer).setUint32(0, json.byteLength);
	return new Blob([MAGIC, size, json, ...files], { type: "application/octet-stream" });
}

export async function decode(file: Blob): Promise<{ header: Header; files: Blob[] }> {
	const prefix = new Uint8Array(await file.slice(0, PREFIX_BYTES).arrayBuffer());
	if (new TextDecoder().decode(prefix.subarray(0, MAGIC.length)) !== MAGIC) throw new Error("This is not a Gaziyav project file");
	if (prefix.byteLength < PREFIX_BYTES) throw new Error("The project file is cut short");
	const length = new DataView(prefix.buffer).getUint32(MAGIC.length);
	if (length > MAX_HEADER_BYTES) throw new Error("The project information is too large to open.");
	if (length > file.size - PREFIX_BYTES) throw new Error("The project file is cut short");
	const json = await file.slice(PREFIX_BYTES, PREFIX_BYTES + length).text();
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		throw new Error("The project file's information is damaged.");
	}
	if (!isRecord(raw) || !isRecord(raw.project) || !isRecord(raw.project.metadata) || !Array.isArray(raw.media)) {
		throw new Error("The project file's information is damaged.");
	}
	const ids = new Set<string>();
	const files: Blob[] = [];
	let at = PREFIX_BYTES + length;
	for (const entry of raw.media) {
		if (!isRecord(entry) || !isRecord(entry.meta) || !validMediaId(entry.meta.id) || ids.has(entry.meta.id)
			|| typeof entry.name !== "string" || typeof entry.type !== "string"
			|| typeof entry.size !== "number" || !Number.isSafeInteger(entry.size) || entry.size <= 0) {
			throw new Error("The project file's media list is damaged.");
		}
		if (entry.size > file.size - at) throw new Error("The project file is cut short");
		ids.add(entry.meta.id);
		files.push(file.slice(at, at + entry.size, entry.type));
		at += entry.size;
	}
	if (at !== file.size) throw new Error("The project file contains extra data.");
	return { header: raw as unknown as Header, files };
}
