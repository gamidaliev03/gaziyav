// The waves of library sounds whose catalog carries none (a file that downloads on first use, a sound of the user's own
// folder): made once from the file with the app's ffmpeg the first time the file is on this Mac, and kept beside the
// favourites (<data>/library/peaks.json) — outside the download cache, so trimming that cache never loses a wave. The
// index is answered with the kept waves merged in, so the next launch draws them at once.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { barsOf, isBars } from "@/library/bars";
import type { LibraryIndex } from "@/library/types";
import { dataDir } from "@/studio/server/files";
import { findTool } from "@/studio/server/tools";
import { libraryItem, libraryRemote, resolveLibraryFile } from "./index-store";

/** A kept wave: the bars and the size of the file they were made from (0: a sound found on the web, no file here). */
interface Kept {
	p: string;
	n: number;
}

interface PeaksState {
	file: string;
	kept: Map<string, Kept>;
	timer: ReturnType<typeof setTimeout> | null;
	inflight: Map<string, Promise<string | null>>;
	running: number;
	waiting: Array<() => void>;
	/** How many files were decoded by this process (tests: a kept wave is never made twice). */
	decoded: { count: number };
}

// One state for the whole server (a module may be evaluated once per API route, see content/server/cloud.ts).
const shared = globalThis as { __gaziyavPeaks?: PeaksState };
shared.__gaziyavPeaks ??= { file: "", kept: new Map(), timer: null, inflight: new Map(), running: 0, waiting: [], decoded: { count: 0 } };
const state: PeaksState = shared.__gaziyavPeaks;
export const peaksStats = state.decoded;

/** ffmpeg runs at once: a list of music in view asks for a dozen waves together. */
const DECODE_MAX = 2;
/** Sounds found on the web whose waves are kept (the oldest go first). */
const WEB_MAX = 2000;
/** How long one request waits for its waves; what is not ready by then is answered as «coming» and asked again. */
const ANSWER_MS = 1200;

function storeFile() {
	return path.join(dataDir(), "library", "peaks.json");
}

function store(): Map<string, Kept> {
	const file = storeFile();
	if (state.file === file) return state.kept;
	flush();
	state.file = file;
	state.kept = new Map();
	try {
		const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Kept>;
		for (const [id, v] of Object.entries(raw)) if (isBars(v?.p)) state.kept.set(id, { p: v.p, n: Number(v.n) || 0 });
	} catch {}
	return state.kept;
}

function flush() {
	if (state.timer) clearTimeout(state.timer);
	state.timer = null;
	if (!state.file) return;
	try {
		fs.mkdirSync(path.dirname(state.file), { recursive: true });
		fs.writeFileSync(`${state.file}.tmp`, JSON.stringify(Object.fromEntries(state.kept)));
		fs.renameSync(`${state.file}.tmp`, state.file);
	} catch {
		// a wave is a convenience: a full disk must never break the library
	}
}

function keep(id: string, value: Kept) {
	const kept = store();
	kept.delete(id);
	kept.set(id, value);
	if (state.timer) clearTimeout(state.timer);
	state.timer = setTimeout(flush, 300);
	state.timer.unref?.();
}

/** Tests: write the kept waves now. */
export const flushPeaks = flush;

/** Tests: forget what is in memory, so the kept file is read again as a new launch reads it. */
export function reloadPeaks() {
	flush();
	state.file = "";
	state.kept = new Map();
}

function sizeOf(file: string): number {
	try {
		return fs.statSync(file).size;
	} catch {
		return -1;
	}
}

/** The file's first sound track as 8 kHz mono, at most 20 minutes of it (a longer one is drawn by its first 20). */
function decode(file: string): Promise<string | null> {
	return new Promise((resolve) => {
		let ffmpeg: string;
		try {
			ffmpeg = findTool("ffmpeg");
		} catch {
			resolve(null);
			return;
		}
		state.decoded.count++;
		execFile(
			ffmpeg,
			["-v", "error", "-nostdin", "-i", file, "-vn", "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-t", "1200", "-f", "f32le", "-"],
			{ encoding: "buffer", maxBuffer: 64 << 20, timeout: 30_000 },
			(error, stdout) => {
				const bytes = stdout?.length ?? 0;
				if (error || bytes < 4) {
					resolve(null);
					return;
				}
				// a copy: a Buffer's bytes may start anywhere in its pool, a Float32Array must start on a multiple of 4
				const pcm = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + Math.floor(bytes / 4) * 4));
				resolve(barsOf(pcm));
			},
		);
	});
}

async function slot<T>(work: () => Promise<T>): Promise<T> {
	if (state.running >= DECODE_MAX) await new Promise<void>((go) => state.waiting.push(go));
	state.running++;
	try {
		return await work();
	} finally {
		state.running--;
		state.waiting.shift()?.();
	}
}

/** The wave of a file on this Mac: made once (one ffmpeg per id however many ask), kept, then read from the kept file. */
function compute(id: string, file: string): Promise<string | null> {
	const running = state.inflight.get(id);
	if (running) return running;
	const job = slot(() => decode(file))
		.then((p) => {
			if (p) keep(id, { p, n: Math.max(0, sizeOf(file)) });
			return p;
		})
		.finally(() => state.inflight.delete(id));
	state.inflight.set(id, job);
	return job;
}

export interface PeaksAnswer {
	/** id → 48 bars (base64). */
	peaks: Record<string, string>;
	/** Being made right now: ask again in a moment. */
	pending: string[];
	/** The file is not on this Mac yet: its wave is made when it has come down. */
	absent: string[];
}

/**
 * The waves of these library ids. Kept ones answer at once; a file on this Mac without one is decoded now (the answer
 * waits for it a moment, `waitMs`); ids that are not in the library and have nothing kept are left out.
 */
export async function peaksFor(ids: string[], waitMs = ANSWER_MS): Promise<PeaksAnswer> {
	const kept = store();
	const out: PeaksAnswer = { peaks: {}, pending: [], absent: [] };
	const jobs: Array<Promise<void>> = [];
	const made = new Map<string, string | null>();
	const making: string[] = [];
	for (const id of new Set(ids)) {
		const have = kept.get(id);
		const item = libraryItem(id);
		// not a library sound (one found on the web, a row of a pack that is gone): only what is kept
		if (!item) {
			if (have) out.peaks[id] = have.p;
			continue;
		}
		// the catalog's own wave (a saved row asks before the index has loaded in the page)
		if (item.peaks) {
			out.peaks[id] = item.peaks;
			continue;
		}
		const file = resolveLibraryFile(id);
		if (have && (!file || have.n === sizeOf(file))) {
			out.peaks[id] = have.p;
			continue;
		}
		if (file) {
			making.push(id);
			jobs.push(compute(id, file).then((p) => void made.set(id, p)));
			continue;
		}
		if (libraryRemote(id)) out.absent.push(id);
	}
	if (jobs.length) {
		let timer: ReturnType<typeof setTimeout> | null = null;
		await Promise.race([Promise.all(jobs), new Promise<void>((done) => (timer = setTimeout(done, waitMs)))]);
		if (timer) clearTimeout(timer);
		// what is ready now; a job that ends after this line is in the next answer
		for (const id of making) {
			if (!made.has(id)) out.pending.push(id);
			else if (made.get(id)) out.peaks[id] = made.get(id) as string;
		}
	}
	return out;
}

/** The index with the kept waves on the items whose catalog has none. */
export function withKeptPeaks(index: LibraryIndex): LibraryIndex {
	const kept = store();
	if (!kept.size) return index;
	return {
		...index,
		items: index.items.map((item) => {
			if (item.peaks) return item;
			const have = kept.get(item.id);
			return have ? { ...item, peaks: have.p } : item;
		}),
	};
}

/** A sound found on the web («site:id»): the page made its wave from the file it played; kept so the next search has it. */
export function keepWebPeaks(id: unknown, p: unknown): boolean {
	if (typeof id !== "string" || !/^[a-z0-9_]{2,24}:[\w.-]{1,120}$/i.test(id) || !isBars(p)) return false;
	const kept = store();
	keep(id, { p, n: 0 });
	let web = 0;
	for (const [key, v] of kept) if (v.n === 0 && key.includes(":")) web++;
	if (web > WEB_MAX) {
		for (const [key, v] of kept) {
			if (web <= WEB_MAX) break;
			if (v.n !== 0 || !key.includes(":")) continue;
			kept.delete(key);
			web--;
		}
	}
	return true;
}
