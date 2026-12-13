// The Export window's work on disk (server side, app/api/export/*): the ffmpeg pass for what the page can't encode
// (HEVC, AV1, ProRes, GIF, HDR, MP3/AAC/FLAC) and saving straight into the «Export to» folder. A finished file that
// goes through the Save dialog waits here under a random id until the app quits.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { findTool, run } from "@/studio/server/tools";
import {
	assertValidTarget,
	type AudioFileFormat,
	audioArgs,
	type ExportTarget,
	type TranscodeExtras,
	transcodeArgs,
} from "../target";
import { isValidCompactRate } from "../compact";
import { exactRate, rateValue } from "../frame-count";
import { endSoundAt, findMoov } from "../mp4-edit-list";
import { partPath, placeFile } from "./place";
import { type CompactJob, type CompactResult, encodeCompact } from "../compact/server";

/**
 * The master as the Mac's media helpers can open it. The app's export file has no media extension (`…/export`, or a
 * hidden `.name.pid-x.gaziyav-part` beside its folder), and AVFoundation picks the reader by the extension: «the file
 * has no picture» — every «Smooth frames» export fell back to ffmpeg's motion interpolation (3 frames short at the end)
 * and every AI upscale to lanczos (exp, 14.11). A link named `master.mp4` in the work folder; the file itself is read
 * in place, never copied (the long-export rule).
 */
function helperInput(input: string, dir: string): string {
	if (/\.(mp4|m4v|mov)$/i.test(input)) return input;
	const link = path.join(dir, "master-in.mp4");
	try {
		fs.rmSync(link, { force: true });
		fs.symlinkSync(input, link);
		return link;
	} catch {
		return input;
	}
}

/** What the ffmpeg pass makes. A video can first go through the app's own AI helpers (st10's tools, run as is):
 * `motion smooth` (Apple frame interpolation) for a higher frame rate, `neuralfx upscale` (MetalFX) for a larger size. */
export type TranscodeJob =
	| { target: ExportTarget; upscale?: { scale: 2 | 4 }; smooth?: { factor: number; fps: number; frames?: number; cut?: number; cuts?: number[] }; force?: ExportFallback[]; compact?: CompactJob }
	| { audio: Exclude<AudioFileFormat, "wav"> };

/**
 * A step of the pass that did not work and was replaced by a plainer one (exp2, 14.11: «Smooth frames» and AI upscale
 * had fallen back on every export without a word). The finished export says each one; the flight recorder gets a line.
 * `force` (tests only, STUDIO_TEST=1) makes a step fail on purpose.
 */
export type ExportFallback = "smooth" | "upscale" | "hardware";
const forced = (job: TranscodeJob, step: ExportFallback) => process.env.STUDIO_TEST === "1" && "target" in job && !!job.force?.includes(step);

const AUDIO_FORMATS = new Set<Exclude<AudioFileFormat, "wav">>(["mp3", "aac", "flac"]);
const FALLBACK_STEPS = new Set<ExportFallback>(["smooth", "upscale", "hardware"]);
const MAX_DURATION_S = 86400 * 7;

const finiteIntIn = (v: unknown, min: number, max: number): v is number =>
	typeof v === "number" && Number.isInteger(v) && Number.isFinite(v) && v >= min && v <= max;
const finiteNumIn = (v: unknown, min: number, max: number): v is number =>
	typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** Strictly validates and normalizes a client-supplied transcode job before any ffmpeg/helper invocation. */
export function validateTranscodeJob(raw: unknown): TranscodeJob {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new RangeError("Unknown export settings.");
	const obj = raw as Record<string, unknown>;
	const hasAudio = "audio" in obj && obj.audio !== undefined;
	const hasTarget = "target" in obj && obj.target !== undefined;
	if (hasAudio === hasTarget) throw new RangeError("Unknown export settings.");
	if (hasAudio) {
		if (typeof obj.audio !== "string" || !AUDIO_FORMATS.has(obj.audio as Exclude<AudioFileFormat, "wav">)) {
			throw new RangeError("Invalid audio export format.");
		}
		return { audio: obj.audio as Exclude<AudioFileFormat, "wav"> };
	}
	const rawTarget = obj.target;
	if (!rawTarget || typeof rawTarget !== "object" || Array.isArray(rawTarget)) {
		throw new RangeError("Invalid export target.");
	}
	const t = rawTarget as Record<string, unknown>;
	const target: ExportTarget = assertValidTarget({
		container: t.container as ExportTarget["container"],
		codec: (t.container === "gif" && t.codec === undefined ? "h264" : t.codec) as ExportTarget["codec"],
		width: t.width as number,
		height: t.height as number,
		fps: t.fps as number,
		bitrate: t.bitrate as number,
		color: t.color as ExportTarget["color"],
		bitDepth: t.bitDepth as ExportTarget["bitDepth"],
		hardware: Boolean(t.hardware),
	});

	let upscale: { scale: 2 | 4 } | undefined;
	if (obj.upscale !== undefined) {
		if (!obj.upscale || typeof obj.upscale !== "object" || Array.isArray(obj.upscale)) {
			throw new RangeError("Invalid upscale settings.");
		}
		const scale = (obj.upscale as Record<string, unknown>).scale;
		if (scale !== 2 && scale !== 4) throw new RangeError("Invalid upscale scale.");
		upscale = { scale };
	}

	let smooth: { factor: number; fps: number; frames?: number; cut?: number; cuts?: number[] } | undefined;
	if (obj.smooth !== undefined) {
		if (!obj.smooth || typeof obj.smooth !== "object" || Array.isArray(obj.smooth)) {
			throw new RangeError("Invalid smooth settings.");
		}
		const s = obj.smooth as Record<string, unknown>;
		if (!finiteNumIn(s.factor, 1, 16) || !finiteNumIn(s.fps, 1, 240)) {
			throw new RangeError("Invalid smooth frame rate or factor.");
		}
		let frames: number | undefined;
		if (s.frames !== undefined) {
			if (!finiteIntIn(s.frames, 0, 100_000_000)) throw new RangeError("Invalid smooth frame count.");
			frames = s.frames;
		}
		let cut: number | undefined;
		if (s.cut !== undefined) {
			if (!finiteNumIn(s.cut, 0, MAX_DURATION_S)) throw new RangeError("Invalid smooth cut.");
			cut = s.cut;
		}
		let cuts: number[] | undefined;
		if (s.cuts !== undefined) {
			if (!Array.isArray(s.cuts) || s.cuts.length > 50_000 || s.cuts.some((c) => !finiteNumIn(c, 0, MAX_DURATION_S))) {
				throw new RangeError("Invalid smooth cuts.");
			}
			cuts = s.cuts as number[];
		}
		smooth = { factor: s.factor, fps: s.fps, ...(frames !== undefined ? { frames } : {}), ...(cut !== undefined ? { cut } : {}), ...(cuts !== undefined ? { cuts } : {}) };
	}

	let force: ExportFallback[] | undefined;
	if (obj.force !== undefined) {
		if (!Array.isArray(obj.force) || obj.force.some((x) => typeof x !== "string" || !FALLBACK_STEPS.has(x as ExportFallback))) {
			throw new RangeError("Invalid force fallback list.");
		}
		force = obj.force as ExportFallback[];
	}

	let compact: CompactJob | undefined;
	if (obj.compact !== undefined) {
		if (!obj.compact || typeof obj.compact !== "object" || Array.isArray(obj.compact)) {
			throw new RangeError("Invalid compact settings.");
		}
		const c = obj.compact as Record<string, unknown>;
		if (
			!finiteNumIn(c.bytes, 1, 1e12) ||
			!finiteIntIn(c.width, 2, 16384) ||
			!finiteIntIn(c.height, 2, 16384) ||
			!isValidCompactRate(c.rate) ||
			typeof c.audio !== "boolean"
		) {
			throw new RangeError("Invalid compact settings.");
		}
		let frames: number | undefined;
		if (c.frames !== undefined) {
			if (!finiteIntIn(c.frames, 0, 100_000_000)) throw new RangeError("Invalid compact frames.");
			frames = c.frames;
		}
		let cuts: number[] | undefined;
		if (c.cuts !== undefined) {
			if (!Array.isArray(c.cuts) || c.cuts.length > 50_000 || c.cuts.some((x) => !finiteNumIn(x, 0, MAX_DURATION_S))) {
				throw new RangeError("Invalid compact cuts.");
			}
			cuts = c.cuts as number[];
		}
		let master: { width: number; height: number } | undefined;
		if (c.master !== undefined) {
			if (!c.master || typeof c.master !== "object" || Array.isArray(c.master)) throw new RangeError("Invalid compact master size.");
			const m = c.master as Record<string, unknown>;
			if (!finiteIntIn(m.width, 2, 16384) || !finiteIntIn(m.height, 2, 16384)) throw new RangeError("Invalid compact master size.");
			master = { width: m.width, height: m.height };
		}
		compact = {
			bytes: c.bytes,
			width: c.width,
			height: c.height,
			rate: c.rate,
			audio: c.audio,
			...(frames !== undefined ? { frames } : {}),
			...(cuts !== undefined ? { cuts } : {}),
			...(master !== undefined ? { master } : {}),
		};
	}

	return {
		target,
		...(upscale ? { upscale } : {}),
		...(smooth ? { smooth } : {}),
		...(force ? { force } : {}),
		...(compact ? { compact } : {}),
	};
}

/**
 * Stops `child` when `signal` aborts — also when it has aborted already: a Cancel that lands between the check and the
 * spawn never fires the event, and the encoder ran on to the end with nobody waiting for it (check-export, cancel-encoder).
 * Returns the listener, for removeEventListener at the end.
 */
export function killWhenAborted(child: { kill: (signal: "SIGKILL") => unknown }, signal?: AbortSignal): () => void {
	const abort = () => child.kill("SIGKILL");
	if (signal?.aborted) abort();
	else signal?.addEventListener("abort", abort, { once: true });
	return abort;
}

/** Runs one of the app's native helpers; its progress lines («P 0.4» or JSON with "p") go to `onProgress`. */
function runHelper(name: string, args: string[], onProgress: (progress: number) => void, signal?: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		const child = spawn(findTool(name), args, { stdio: ["ignore", "pipe", "pipe"] });
		let tail = "";
		const abort = killWhenAborted(child, signal);
		child.stdout.on("data", (chunk: Buffer) => {
			const text = String(chunk);
			tail = (tail + text).slice(-1500);
			const match = /"p":\s*([\d.]+)/.exec(text) ?? /(?:^|\n)P\s+([\d.]+)/.exec(text);
			if (match) onProgress(Math.min(1, Number(match[1])));
		});
		child.stderr.on("data", (chunk: Buffer) => {
			tail = (tail + String(chunk)).slice(-1500);
		});
		child.on("error", reject);
		child.on("close", (code) => {
			signal?.removeEventListener("abort", abort);
			if (signal?.aborted) reject(new DOMException("Cancelled", "AbortError"));
			else if (code === 0) resolve();
			else reject(new Error(`${name}: ${tail.trim().split("\n").pop() ?? code}`));
		});
	});
}

/** The copied sound of an ffmpeg pass ends where the film ends (`seconds`): only the «moov» is read and rewritten. */
function endSoundOf(file: string, seconds: number) {
	if (!(seconds > 0)) return;
	let fd: number | null = null;
	try {
		fd = fs.openSync(file, "r+");
		const handle = fd;
		const size = fs.fstatSync(handle).size;
		const read = (position: number, length: number) => {
			const buf = Buffer.alloc(Math.max(0, Math.min(length, size - position)));
			fs.readSync(handle, buf, 0, buf.length, position);
			return new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
		};
		const where = findMoov(read, size);
		if (!where || where.size > 256 * 1024 * 1024) return;
		const moov = read(where.start, where.size);
		if (endSoundAt(moov, seconds)) fs.writeSync(handle, moov, 0, moov.length, where.start);
	} catch {
		// a file this can't read stays as ffmpeg wrote it (the sound a packet longer at most)
	} finally {
		if (fd !== null) fs.closeSync(fd);
	}
}

const WORK = path.join(os.tmpdir(), "Gaziyav-export-work");
const ready = new Map<string, string>();
const placing = new Set<string>();

function assertContained(folder: string, target: string): string {
	const root = path.resolve(folder);
	const resolved = path.resolve(target);
	const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
	if (!resolved.startsWith(prefix)) throw new Error("Invalid export filename.");
	return resolved;
}

/** What macOS and Windows take as a file name: no folders, no ":" "/" "\", never "." / ".." / dot-only. */
export function safeName(name: string): string {
	const base = [...path.basename(String(name ?? "")).replace(/[/:\\]/g, ".")]
		.filter((char) => char.charCodeAt(0) >= 32)
		.join("")
		.trim()
		.replace(/^\.+/, "");
	if (!base || /^\.+$/.test(base)) return "Export";
	return base.slice(0, 200);
}

/** The «Export to» folder the user picked: absolute, there, a folder. */
export function checkFolder(folder: string): string {
	if (!path.isAbsolute(folder)) throw new Error("Choose the export folder again.");
	let stat: fs.Stats;
	try {
		stat = fs.statSync(folder);
	} catch {
		throw new Error(`The folder «${path.basename(folder)}» isn't there any more. Choose another one.`);
	}
	if (!stat.isDirectory()) throw new Error("Choose a folder to export to.");
	return folder;
}

async function writeBody(body: ReadableStream<Uint8Array> | null, file: string, signal?: AbortSignal): Promise<number> {
	if (!body) throw new Error("Nothing was sent to save.");
	signal?.throwIfAborted();
	const out = fs.createWriteStream(file);
	const reader = body.getReader();
	let streamError: Error | null = null;
	let finished = false;
	let outClosed = false;
	let failWaiter: ((err: Error) => void) | null = null;
	let readerCancelPromise: Promise<void> | null = null;

	const cancelReader = (reason?: unknown): Promise<void> => {
		if (!readerCancelPromise) {
			readerCancelPromise = reader.cancel(reason).then(
				() => undefined,
				() => undefined,
			);
		}
		return readerCancelPromise;
	};

	const recordFailure = (err: Error) => {
		if (!streamError) streamError = err;
		const waiter = failWaiter;
		failWaiter = null;
		if (waiter) waiter(streamError);
	};

	const onError = (err: Error) => {
		recordFailure(err);
	};
	const onClose = () => {
		outClosed = true;
		if (!finished && !streamError) {
			recordFailure(new Error("Write stream closed prematurely."));
		}
	};
	// .closed may become true before the queued error/close events are delivered.
	// Keep the error listener until our own close handler has observed completion.
	const waitForClose = () => new Promise<void>((resolve) => {
		if (outClosed) resolve();
		else out.once("close", () => resolve());
	});
	const onAbort = () => {
		const abortErr = new DOMException("Cancelled", "AbortError");
		recordFailure(abortErr);
		if (!out.destroyed) out.destroy(abortErr);
		void cancelReader(abortErr);
	};
	out.on("error", onError);
	out.on("close", onClose);
	signal?.addEventListener("abort", onAbort, { once: true });

	// Race each reader.read() against asynchronous output error/premature-close/abort using a single
	// waiter slot (O(1) memory & listeners across arbitrarily many chunks; zero unhandled rejections).
	type ReadResult = Awaited<ReturnType<typeof reader.read>>;
	const readNext = (): Promise<ReadResult> => {
		if (streamError) return Promise.reject(streamError);
		if (signal?.aborted) return Promise.reject(new DOMException("Cancelled", "AbortError"));
		if (outClosed || out.closed) return Promise.reject(new Error("Write stream closed prematurely."));
		return new Promise<ReadResult>((resolve, reject) => {
			let settled = false;
			failWaiter = (err) => {
				if (settled) return;
				settled = true;
				reject(err);
			};
			reader.read().then(
				(res) => {
					if (settled) return;
					settled = true;
					failWaiter = null;
					resolve(res);
				},
				(err) => {
					if (settled) return;
					settled = true;
					failWaiter = null;
					reject(err);
				},
			);
		});
	};

	try {
		for (;;) {
			if (streamError) throw streamError;
			if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
			const { done, value } = await readNext();
			if (done) break;
			if (streamError) throw streamError;
			if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
			if (!value || value.byteLength === 0) continue;
			if (!out.write(value)) {
				if (streamError) throw streamError;
				if (outClosed || out.closed) throw new Error("Write stream closed prematurely.");
				if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
				await new Promise<void>((resolve, reject) => {
					const cleanup = () => {
						out.off("drain", onDrain);
						out.off("error", onDrainError);
						out.off("close", onDrainClose);
						signal?.removeEventListener("abort", onDrainAbort);
					};
					const onDrain = () => {
						cleanup();
						resolve();
					};
					const onDrainError = (err: Error) => {
						cleanup();
						reject(err);
					};
					const onDrainClose = () => {
						cleanup();
						reject(streamError ?? new Error("Write stream closed prematurely."));
					};
					const onDrainAbort = () => {
						cleanup();
						reject(new DOMException("Cancelled", "AbortError"));
					};
					out.once("drain", onDrain);
					out.once("error", onDrainError);
					out.once("close", onDrainClose);
					signal?.addEventListener("abort", onDrainAbort, { once: true });
				});
			}
		}
		if (streamError) throw streamError;
		if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
		if (outClosed || out.closed) throw new Error("Write stream closed prematurely.");
		await new Promise<void>((resolve, reject) => {
			const cleanup = () => {
				out.off("finish", onFinish);
				out.off("error", onEndError);
				out.off("close", onEndClose);
				signal?.removeEventListener("abort", onEndAbort);
			};
			const onFinish = () => {
				finished = true;
				cleanup();
				resolve();
			};
			const onEndError = (err: Error) => {
				cleanup();
				reject(err);
			};
			const onEndClose = () => {
				cleanup();
				if (finished) resolve();
				else reject(streamError ?? new Error("Write stream closed prematurely."));
			};
			const onEndAbort = () => {
				cleanup();
				reject(new DOMException("Cancelled", "AbortError"));
			};
			out.once("finish", onFinish);
			out.once("error", onEndError);
			out.once("close", onEndClose);
			signal?.addEventListener("abort", onEndAbort, { once: true });
			out.end();
		});
		// finish only ends writes; closing the file can still fail. Never fsync or
		// publish the part until close has arrived without a recorded error.
		await waitForClose();
		if (streamError) throw streamError;
		if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
	} catch (error) {
		failWaiter = null;
		await cancelReader(error);
		if (!out.destroyed) out.destroy();
		await waitForClose();
		throw error;
	} finally {
		failWaiter = null;
		signal?.removeEventListener("abort", onAbort);
		out.off("error", onError);
		out.off("close", onClose);
		try {
			reader.releaseLock();
		} catch {}
	}
	// on the disk before it gets its name (a power cut after the rename must not leave a file of nothing)
	const fd = fs.openSync(file, "r+");
	try {
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
	return fs.statSync(file).size;
}

/** Saves the request body as `name` in `folder` (a free name), returns the path. */
export async function saveToFolder({ body, folder, name, signal }: { body: ReadableStream<Uint8Array> | null; folder: string; name: string; signal?: AbortSignal }) {
	const dir = checkFolder(folder);
	const target = assertContained(dir, path.join(dir, safeName(name)));
	const part = partPath(target);
	try {
		await writeBody(body, part, signal);
		return await placeFile(part, target, signal);
	} catch (error) {
		fs.rmSync(part, { force: true });
		throw error;
	}
}

/** The length of a file's picture in seconds (its video stream, not the container), or null when it can't be read. */
async function videoSeconds(file: string, signal?: AbortSignal): Promise<number | null> {
	signal?.throwIfAborted();
	const result = await run(
		findTool("ffprobe"),
		["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=duration", "-of", "csv=p=0", file],
		{ signal, timeout: 60 },
	).catch(() => null);
	signal?.throwIfAborted();
	const seconds = Number.parseFloat(result?.stdout.trim().split("\n")[0] ?? "");
	return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** Runs ffmpeg; `onProgress` gets 0…1 from its progress lines when the length is known. */
function runFfmpeg(args: string[], seconds: number, onProgress: (progress: number) => void, signal?: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		const child = spawn(findTool("ffmpeg"), ["-progress", "pipe:1", "-nostats", ...args], { stdio: ["ignore", "pipe", "pipe"] });
		let tail = "";
		const abort = killWhenAborted(child, signal);
		child.stdout.on("data", (chunk: Buffer) => {
			const match = /out_time_us=(\d+)/.exec(String(chunk).split("\n").filter((l) => l.startsWith("out_time_us=")).pop() ?? "");
			if (match && seconds > 0) onProgress(Math.min(1, Number(match[1]) / 1e6 / seconds));
		});
		child.stderr.on("data", (chunk: Buffer) => {
			tail = (tail + String(chunk)).slice(-2000);
		});
		child.on("error", reject);
		child.on("close", (code) => {
			signal?.removeEventListener("abort", abort);
			if (signal?.aborted) reject(new DOMException("Cancelled", "AbortError"));
			else if (code === 0) resolve();
			else reject(new Error(tail.trim().split("\n").slice(-2).join(" ").slice(0, 300) || `ffmpeg stopped (${code})`));
		});
	});
}

/**
 * The second pass: the body (the page's H.264 master, or its WAV mix) becomes `name` — in `folder` when given,
 * else kept for the Save dialog (`id`).
 */
export async function transcode({
	body,
	inputFile,
	job,
	name,
	folder,
	seconds,
	onProgress,
	onStage,
	signal,
}: {
	body: ReadableStream<Uint8Array> | null;
	/** The master as a file of the app's on disk (rendered-file.ts) instead of `body`: read in place, never removed here. */
	inputFile?: string;
	job: TranscodeJob;
	name: string;
	folder?: string;
	seconds: number;
	onProgress: (progress: number) => void;
	onStage?: (stage: string) => void;
	signal?: AbortSignal;
}): Promise<{ path: string; id?: string; bytes: number; fallbacks?: { step: ExportFallback; reason: string }[]; compact?: CompactResult }> {
	const validJob = validateTranscodeJob(job);
	job = validJob;
	const fallbacks: { step: ExportFallback; reason: string }[] = [];
	let compact: CompactResult | undefined;
	const fellBack = (step: ExportFallback, error: unknown) => fallbacks.push({ step, reason: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
	signal?.throwIfAborted();
	if (folder) checkFolder(folder);
	// (the folder carries this server's pid: what a kill leaves is cleared at the next start, not a day later)
	const id = `${process.pid}-${randomUUID()}`;
	const workspace = path.join(WORK, id);
	const dir = path.join(workspace, "work");
	const resultDir = path.join(workspace, "result");
	// A master the app already has on disk is read where it is: no second copy of gigabytes, no time spent copying.
	const input = inputFile ?? path.join(dir, "audio" in job ? "mix.wav" : "master.mp4");
	const file = safeName(name);
	const output = assertContained(resultDir, path.join(resultDir, file));
	try {
		fs.mkdirSync(dir, { recursive: true });
		fs.mkdirSync(path.dirname(output));
		if (!inputFile) await writeBody(body, input, signal);
		let args: string[];
		let base = 0;
		// «Compact» (wish 118): its own two-pass encode, check and second try (export/compact/server.ts)
		if ("target" in job && job.compact) {
			const forceEncoder = forced(job, "hardware") ? ("videotoolbox" as const) : undefined;
			compact = await encodeCompact({ input, output, dir, job: job.compact, seconds, masterSize: job.compact.master, onProgress, onStage, signal, forceEncoder });
			args = [];
		} else if ("audio" in job) args = audioArgs(job.audio, input, output);
		else {
			// Higher frame rate: in-between frames by frame interpolation, drawn straight at the target rate over the
			// master's own length. (Slowed and played back faster through setpts + -r, the file got one frame more than
			// the timeline and, at 50 fps, the picture sat a frame behind the sound: check-export E2.)
			const extras: TranscodeExtras = {};
			let video = input;
			if ((job.smooth && job.smooth.factor > 1) || job.upscale) video = helperInput(input, dir);
			if (job.smooth && job.smooth.factor > 1) {
				onStage?.("Smoothing frames (optical flow)");
				const smooth = path.join(dir, "smooth.mp4");
				// the exact rate (60000/1001, never 59.94) and the exact number of frames the page counted from ticks;
				// an older page without it: the picture's length (not the container's: the last AAC packet is longer)
				const rate = exactRate(job.target.fps);
				const fps = rateValue(rate);
				const frames = job.smooth.frames && job.smooth.frames > 0 ? Math.round(job.smooth.frames) : 0;
				const measured = frames ? null : ((await videoSeconds(input, signal)) ?? seconds);
				const length = frames ? (frames * rate.denominator) / rate.numerator : (measured ?? 0);
				if (length > 0) extras.frames = frames || Math.max(1, Math.ceil(length * fps - 1e-6));
				try {
					// Test harness only: a Mac without Apple frame interpolation (macOS < 15.4, Intel) takes the fallback.
					if ((process.env.STUDIO_TEST === "1" && process.env.STUDIO_NO_FRAME_INTERPOLATION === "1") || forced(job, "smooth")) throw new Error("frame interpolation off");
					// the cover's end and every cut of the film: no frame is made across one (exp2, 14.11)
					const cuts = [...(job.smooth.cut && job.smooth.cut > 0 ? [job.smooth.cut] : []), ...(job.smooth.cuts ?? [])].filter((t) => Number.isFinite(t) && t > 0);
					const cut = cuts.length ? ["--cuts", cuts.map((t) => t.toFixed(6)).join(",")] : [];
					const args = ["smooth", video, smooth, "--start", "0", ...(length > 0 ? ["--end", String(length)] : []), "--factor", "1", "--fps", String(fps), ...cut];
					await runHelper("motion", args, (p) => onProgress(p * 0.35), signal);
					video = smooth;
				} catch (error) {
					if (signal?.aborted) throw error;
					extras.minterpolate = true;
					fellBack("smooth", error);
					onStage?.("Smoothing frames (motion interpolation)");
				}
				base = 0.35;
			}
			// Larger than the project: the AI upscaler (MetalFX) enlarges the frames, ffmpeg brings them to the exact size.
			if (job.upscale) {
				onStage?.("AI upscale");
				const upscaled = path.join(dir, "upscaled.mov");
				try {
					if (forced(job, "upscale")) throw new Error("AI upscale off");
					await runHelper("neuralfx", ["upscale", video, upscaled, "--scale", String(job.upscale.scale)], (p) => onProgress(base + p * 0.25), signal);
					video = upscaled;
				} catch (error) {
					if (signal?.aborted) throw error;
					fellBack("upscale", error);
					onStage?.("AI upscale isn't available on this Mac: enlarged by lanczos");
				}
				base += 0.25;
			}
			if (video !== input) extras.audio = input;
			if (base > 0) onStage?.("Encoding");
			args = transcodeArgs(job.target, video, output, extras);
			// the Mac's hardware encoder (VideoToolbox) refused: the same file by the software encoder, said at the end
			if (job.target.hardware && hardwareEncodes(job.target)) {
				const software = transcodeArgs({ ...job.target, hardware: false }, video, output, extras);
				const encode = args;
				args = [];
				try {
					if (forced(job, "hardware")) throw new Error("hardware encoder off");
					await runFfmpeg(encode, seconds, (p) => onProgress(base + p * (1 - base)), signal);
				} catch (error) {
					// (a full disk is no encoder's fault: said as such by the page, not retried here)
					if (signal?.aborted || /no space|ENOSPC|disk full/i.test(String((error as Error)?.message ?? error))) throw error;
					fellBack("hardware", error);
					fs.rmSync(output, { force: true });
					args = software;
				}
			}
		}
		if (args.length) await runFfmpeg(args, seconds, (p) => onProgress(base + p * (1 - base)), signal);
		signal?.throwIfAborted();
		if (!fs.existsSync(output) || fs.statSync(output).size === 0) throw new Error("ffmpeg wrote an empty file.");
		if (!("audio" in job) && (job.target.container === "mp4" || job.target.container === "mov")) endSoundOf(output, seconds);
		fs.rmSync(dir, { recursive: true, force: true });
	} catch (error) {
		fs.rmSync(workspace, { recursive: true, force: true });
		throw error;
	}
	const bytes = fs.statSync(output).size;
	ready.set(id, output);
	const fell = { ...(fallbacks.length ? { fallbacks } : {}), ...(compact ? { compact } : {}) };
	if (!folder) return { path: output, id, bytes, ...fell };
	// Made; only its place is left. A folder whose disk is full or gone keeps the file here (`id`): the page waits for
	// room, or the user picks another place, and it is placed without being encoded again.
	try {
		return { path: await placeReady(id, folder, file, signal), bytes, ...fell };
	} catch (error) {
		if (signal?.aborted) {
			ready.delete(id);
			fs.rmSync(workspace, { recursive: true, force: true });
			throw error;
		}
		throw Object.assign(error instanceof Error ? error : new Error(String(error)), { kept: { id, path: output, bytes, ...(fallbacks.length ? { fallbacks } : {}) } });
	}
}

/** The target goes through a VideoToolbox encoder when `hardware` is on (target.ts transcodeArgs). */
function hardwareEncodes(target: ExportTarget): boolean {
	const probe = transcodeArgs(target, "in.mp4", "out.mp4", {});
	return probe.some((arg) => /_videotoolbox$/.test(arg));
}

/** A file made earlier and kept (`id`) goes into `folder` under a free name, in one step; returns where. */
export async function placeReady(id: string, folder: string, name?: string, signal?: AbortSignal): Promise<string> {
	const file = readyFile(id);
	if (!file) throw new Error("This export is gone: export it again.");
	if (placing.has(id)) throw new Error("This export is already being saved.");
	placing.add(id);
	try {
		const targetDir = checkFolder(folder);
		const target = assertContained(targetDir, path.join(targetDir, safeName(name || path.basename(file))));
		const saved = await placeFile(file, target, signal);
		ready.delete(id);
		fs.rmSync(path.join(WORK, id), { recursive: true, force: true });
		return saved;
	} finally {
		placing.delete(id);
	}
}

/** A finished file waiting for the Save dialog. */
export function readyFile(id: string): string | null {
	const file = ready.get(id);
	return file && fs.existsSync(file) ? file : null;
}

const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
};

/**
 * Files of an earlier run of the app: a folder whose server no longer runs goes at once (a kill in the middle of a
 * ProRes pass left gigabytes for a day), one of a running server (this one, another copy of the app, a test) never;
 * a folder from before the pid was in its name goes after a day.
 */
export function sweepOldWork(maxAgeMs = 24 * 3600 * 1000) {
	try {
		for (const entry of fs.readdirSync(WORK)) {
			const dir = path.join(WORK, entry);
			const pid = Number(/^(\d+)-/.exec(entry)?.[1] ?? 0);
			if (pid ? !alive(pid) : Date.now() - fs.statSync(dir).mtimeMs > maxAgeMs && !ready.has(entry)) fs.rmSync(dir, { recursive: true, force: true });
		}
	} catch {}
}
