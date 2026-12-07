import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StudioError, throwIfAborted } from "@/studio/server/errors";
import { studioHome } from "@/studio/server/settings";

export type ModalAsset = { rel: string; kind?: string; name?: string; url?: string; bytes?: number };
type LocalOutput = { name: string; rel: string; bytes: number };
export type StagedResult = { files: LocalOutput[] };
type Delivery = {
	scope: string;
	id: string;
	outputs: ModalAsset[];
	download: (asset: ModalAsset) => Promise<Response>;
};
const RESULT = /^modal-result:(?:([a-f0-9]{20}):)?([\w-]{1,128})\/(\d+)$/;
const FILE = /^[0-9]+(?:\.[a-z0-9]{1,12})?$/;
const staged = new Map<string, Promise<StagedResult>>();
const acknowledging = new Map<string, Promise<void>>();

export const modalResultScope = (origin: string) => createHash("sha256").update(origin).digest("hex").slice(0, 20);
export const modalResultUrl = (id: string, index: number, scope?: string) => `modal-result:${scope ? `${scope}:` : ""}${id}/${index}`;
export function parseModalResult(url: unknown): { scope?: string; id: string; index: number } | null {
	const match = typeof url === "string" ? RESULT.exec(url) : null;
	if (!match) return null;
	const index = Number(match[3]);
	return Number.isSafeInteger(index) ? { scope: match[1], id: match[2], index } : null;
}

const folder = (scope: string, id: string) => {
	if (!/^[a-f0-9]{20}$/.test(scope) || !/^[\w-]{1,128}$/.test(id)) throw new StudioError("Invalid Modal result ID.");
	return path.join(studioHome(), "Cache", "modal-results", scope, id);
};
function syncPath(file: string) {
	const handle = fs.openSync(file, "r");
	try { fs.fsyncSync(handle); } finally { fs.closeSync(handle); }
}

function publish(file: string, temporary: string) {
	syncPath(temporary);
	fs.renameSync(temporary, file);
	syncPath(path.dirname(file));
}

function writeRecord(file: string, data: string) {
	const temporary = `${file}.${randomUUID()}.part`;
	try {
		fs.writeFileSync(temporary, data, { mode: 0o600 });
		publish(file, temporary);
	} finally {
		fs.rmSync(temporary, { force: true });
	}
}

function readManifest(directory: string, id: string): StagedResult | undefined {
	try {
		const record = JSON.parse(fs.readFileSync(path.join(directory, "outputs.json"), "utf8")) as StagedResult;
		if (!Array.isArray(record.files) || !record.files.length) return;
		if (record.files.every((file) => FILE.test(file.name) && typeof file.rel === "string" && file.rel.startsWith(`out/${id}/`))) return record;
	} catch {
		// A partial or externally removed copy is retried from Modal.
	}
}

function validLocalFile(directory: string, file: LocalOutput | undefined): boolean {
	if (!file) return false;
	const info = fs.statSync(path.join(directory, file.name), { throwIfNoEntry: false });
	return !!info?.isFile() && info.size > 0 && info.size === file.bytes;
}

export function readStagedOutput(scope: string, id: string, index: number): StagedResult | undefined {
	const directory = folder(scope, id);
	const record = readManifest(directory, id);
	if (record && validLocalFile(directory, record.files[index])) return record;
}

export function readModalStage(scope: string, id: string): StagedResult | undefined {
	const directory = folder(scope, id);
	const record = readManifest(directory, id);
	if (record?.files.every((file) => validLocalFile(directory, file))) return record;
}

export function pendingModalStage(scope: string, id: string): Promise<StagedResult> | undefined {
	return staged.get(folder(scope, id));
}

async function persistModalOutputs(delivery: Delivery): Promise<StagedResult> {
	const { scope, id, outputs, download } = delivery;
	const directory = folder(scope, id);
	const existing = readModalStage(scope, id);
	if (existing?.files.length === outputs.length && existing.files.every((file, index) => file.rel === outputs[index].rel)) return existing;
	if (!outputs.length || outputs.some((asset) => !asset.rel?.startsWith(`out/${id}/`))) {
		throw new StudioError("Modal returned invalid result files.");
	}
	fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
	// Persist each verified file independently so Retry can reuse a partial transfer.
	const files: LocalOutput[] = [];
	for (let index = 0; index < outputs.length; index++) {
		const asset = outputs[index];
		const extension = path.extname(asset.rel).toLowerCase();
		const name = `${index}${/^\.[a-z0-9]{1,12}$/.test(extension) ? extension : ""}`;
		const file = path.join(directory, name);
		const temporary = `${file}.${randomUUID()}.part`;
		const expected = Number.isSafeInteger(asset.bytes) && asset.bytes! > 0 ? asset.bytes : undefined;
		const current = fs.statSync(file, { throwIfNoEntry: false });
		if (current?.isFile() && current.size === expected) {
			files.push({ name, rel: asset.rel, bytes: current.size });
			continue;
		}
		try {
			const response = await download(asset);
			if (!response.body) throw new StudioError("Modal did not return the result file.");
			await pipeline(Readable.fromWeb(response.body as unknown as import("node:stream/web").ReadableStream<Uint8Array>), fs.createWriteStream(temporary, { mode: 0o600 }));
			const bytes = fs.statSync(temporary).size;
			if (!bytes || (expected !== undefined && bytes !== expected)) {
				throw new StudioError("The Modal result transfer was incomplete. Retry downloads the same result.");
			}
			publish(file, temporary);
			files.push({ name, rel: asset.rel, bytes });
		} finally {
			fs.rmSync(temporary, { force: true });
		}
	}
	const record = { files };
	writeRecord(path.join(directory, "outputs.json"), JSON.stringify(record));
	return record;
}

/** At most one transfer per job, even when several caller surfaces need the files. */
export function stageModalOutputs(delivery: Delivery): Promise<StagedResult> {
	const key = folder(delivery.scope, delivery.id);
	const held = staged.get(key);
	if (held) return held;
	const transfer = persistModalOutputs(delivery).finally(() => staged.delete(key));
	staged.set(key, transfer);
	return transfer;
}

export async function copyStagedModalOutput({ scope, id, index, record, dest, signal }: {
	scope: string; id: string; index: number; record: StagedResult; dest: string; signal?: AbortSignal;
}) {
	throwIfAborted(signal);
	const file = record.files[index];
	if (!file) throw new StudioError("Modal did not produce this result file.");
	fs.mkdirSync(path.dirname(dest), { recursive: true });
	const source = path.join(folder(scope, id), file.name);
	const temporary = `${dest}.${randomUUID()}.part`;
	try {
		await fs.promises.copyFile(source, temporary);
		throwIfAborted(signal);
		publish(dest, temporary);
	} finally {
		fs.rmSync(temporary, { force: true });
	}
}

/** ACK never delays local delivery. Retrying it cannot delete a partial local result. */
export function acknowledgeModalStage(scope: string, id: string, deliver: (record: StagedResult) => Promise<unknown>) {
	const directory = folder(scope, id);
	const receipt = path.join(directory, "acknowledged");
	if (fs.existsSync(receipt) || acknowledging.has(directory)) return;
	const local = readModalStage(scope, id);
	if (!local) return;
	const inFlight = Promise.resolve().then(() => deliver(local))
		.then(() => writeRecord(receipt, "1"))
		.catch(() => { /* The complete local files are already safe. A later access can retry the ACK. */ })
		.finally(() => acknowledging.delete(directory));
	acknowledging.set(directory, inFlight);
}
