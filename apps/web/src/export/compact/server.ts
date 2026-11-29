// The «Compact» pass on this Mac (wish 118): the plan the page made (export/compact.ts) encoded from a master — today
// the page's H.264 master (export/server/files.ts), later the raw route's intermediate (engine plan E1/E2) — by x265
// two-pass, HE-AAC sound, then a sampled VMAF check; a result under the bar is encoded once more, larger.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findTool } from "@/studio/server/tools";
import {
	type CompactEncode,
	type CompactJob,
	checkArgs,
	checkScore,
	checkWindows,
	compactAudio,
	compactEncodeArgs,
	keyframeTimes,
	monoFromLevels,
	rateNumber,
	retryBytes,
	underBar,
	videoBpsFor,
	vmafOf,
	withPlainAac,
} from "../compact";

export type { CompactJob };

export interface CompactResult {
	/** the encoder that made the file */
	encoder: "x265" | "videotoolbox";
	/** the sampled VMAF of the file against the master (null: the check could not run) */
	vmaf: number | null;
	worst: number | null;
	/** the size the last encode aimed at */
	aimedBytes: number;
	/** encoded once more, larger, because the first one fell under the bar */
	retried: boolean;
	/** the sound's channels and rate */
	sound: { channels: 1 | 2; bps: number } | null;
}

type Run = (
	args: string[],
	opts: {
		cwd: string;
		seconds: number;
		onProgress?: (p: number) => void;
		signal?: AbortSignal;
	},
) => Promise<string>;

/** Runs ffmpeg in `cwd`; resolves with its stderr's tail; progress 0…1 from its progress lines. */
const runFfmpeg: Run = (args, { cwd, seconds, onProgress, signal }) =>
	new Promise((resolve, reject) => {
		const child = spawn(
			findTool("ffmpeg"),
			["-progress", "pipe:1", "-nostats", ...args],
			{ cwd, stdio: ["ignore", "pipe", "pipe"] },
		);
		let tail = "";
		const abort = () => child.kill("SIGKILL");
		if (signal?.aborted) abort();
		else signal?.addEventListener("abort", abort, { once: true });
		child.stdout.on("data", (chunk: Buffer) => {
			const line = String(chunk)
				.split("\n")
				.filter((l) => l.startsWith("out_time_us="))
				.pop();
			const us = line ? Number(line.slice(12)) : Number.NaN;
			if (onProgress && seconds > 0 && Number.isFinite(us))
				onProgress(Math.max(0, Math.min(1, us / 1e6 / seconds)));
		});
		child.stderr.on("data", (chunk: Buffer) => {
			tail = (tail + String(chunk)).slice(-6000);
		});
		child.on("error", reject);
		child.on("close", (code) => {
			signal?.removeEventListener("abort", abort);
			if (signal?.aborted) reject(new DOMException("Cancelled", "AbortError"));
			else if (code === 0) resolve(tail);
			else
				reject(
					new Error(
						tail.trim().split("\n").slice(-2).join(" ").slice(0, 300) ||
							`ffmpeg stopped (${code})`,
					),
				);
		});
	});

let encoders: Promise<string> | null = null;
/** The bundled ffmpeg's encoder list (once per run of the app). */
function encoderList(): Promise<string> {
	encoders ??= new Promise((resolve) => {
		const child = spawn(findTool("ffmpeg"), ["-hide_banner", "-encoders"], {
			stdio: ["ignore", "pipe", "ignore"],
		});
		let out = "";
		child.stdout.on("data", (chunk: Buffer) => {
			out += String(chunk);
		});
		child.on("error", () => resolve(""));
		child.on("close", () => resolve(out));
	});
	return encoders;
}

/** The mix's channels and the levels of its mid and side (dB), from the first ten minutes. */
async function soundLevels(
	input: string,
	cwd: string,
	signal?: AbortSignal,
): Promise<{ channels: number; midDb: number | null; sideDb: number | null }> {
	const level = (stderr: string) => {
		const match = /mean_volume: (-?[\d.]+|-inf) dB/.exec(stderr);
		return match
			? match[1] === "-inf"
				? Number.NEGATIVE_INFINITY
				: Number(match[1])
			: null;
	};
	try {
		const head = ["-hide_banner", "-nostdin", "-t", "600", "-i", input, "-vn"];
		// (a mono mix: «c1» is the same channel again, the side is silence)
		const mid = await runFfmpeg(
			[
				...head,
				"-af",
				"pan=mono|c0=0.5*c0+0.5*c1,volumedetect",
				"-f",
				"null",
				"-",
			],
			{ cwd, seconds: 0, signal },
		);
		const channels = /\bmono\b/.test(
			/Stream #0:\d+.*Audio:.*/.exec(mid)?.[0] ?? "",
		)
			? 1
			: 2;
		if (channels === 1) return { channels, midDb: null, sideDb: null };
		const side = await runFfmpeg(
			[
				...head,
				"-af",
				"pan=mono|c0=0.5*c0-0.5*c1,volumedetect",
				"-f",
				"null",
				"-",
			],
			{ cwd, seconds: 0, signal },
		);
		const sideDb = level(side);
		return {
			channels,
			midDb: level(mid),
			sideDb: sideDb === Number.NEGATIVE_INFINITY ? null : sideDb,
		};
	} catch (error) {
		if (signal?.aborted) throw error;
		return { channels: 2, midDb: 0, sideDb: 0 };
	}
}

/** The sampled VMAF of `file` against `master`; null when the check can't run (a build without libvmaf). */
async function check(
	file: string,
	master: string,
	seconds: number,
	size: { width: number; height: number },
	cwd: string,
	signal?: AbortSignal,
	fps = 0,
) {
	const scores: number[] = [];
	for (const window of checkWindows(seconds)) {
		try {
			const stderr = await runFfmpeg(
				checkArgs({ file, master, ...window, ...size, fps }),
				{ cwd, seconds: 0, signal },
			);
			const score = vmafOf(stderr);
			if (score != null) scores.push(score);
		} catch (error) {
			if (signal?.aborted) throw error;
		}
	}
	return checkScore(scores);
}

/**
 * Encodes `input` (the master) into `output` by the plan. `dir` is the pass's work folder (the x265 stats live there).
 * Progress: the first encode 0…0.9 of the way, the check after it; a second encode takes the rest.
 */
export async function encodeCompact({
	input,
	output,
	dir,
	job,
	seconds,
	masterSize,
	onProgress,
	onStage,
	signal,
	forceEncoder,
}: {
	input: string;
	output: string;
	dir: string;
	job: CompactJob;
	seconds: number;
	/** the master's frame size (the check compares at it) */
	masterSize?: { width: number; height: number };
	onProgress?: (progress: number) => void;
	onStage?: (stage: string) => void;
	signal?: AbortSignal;
	/** tests only: the fallback encoder */
	forceEncoder?: "videotoolbox";
}): Promise<CompactResult> {
	const list = await encoderList();
	const encoder: CompactEncode["encoder"] =
		forceEncoder ??
		(/\blibx265\b/.test(list) || !list ? "x265" : "videotoolbox");
	const heAac = /\baac_at\b/.test(list) || !list;
	const fps = rateNumber(job.rate);
	onStage?.("Listening to the sound");
	const levels = job.audio ? await soundLevels(input, dir, signal) : null;
	const totalBps = (job.bytes * 8) / Math.max(0.1, seconds);
	const sound = levels
		? compactAudio({ mono: monoFromLevels(levels), totalBps })
		: null;
	const cuts = keyframeTimes(job.cuts ?? [], seconds, fps);
	const encode = async (bytes: number, from: number, to: number) => {
		const plan: CompactEncode = {
			input,
			output,
			width: job.width,
			height: job.height,
			rate: job.rate,
			videoBps: videoBpsFor(bytes, seconds, sound?.bps ?? 0),
			cuts,
			frames: job.frames ?? 0,
			stats: "x265-pass.log",
			audio: sound,
			encoder,
		};
		const span = to - from;
		const step = (args: string[], a: number, b: number) =>
			runFfmpeg(heAac ? args : withPlainAac(args), {
				cwd: dir,
				seconds,
				signal,
				onProgress: (p) => onProgress?.(from + span * (a + p * (b - a))),
			});
		fs.rmSync(output, { force: true });
		if (encoder === "x265") {
			onStage?.("Compact: first pass");
			await step(compactEncodeArgs(plan, 1), 0, 0.4);
			onStage?.("Compact: second pass");
			await step(compactEncodeArgs(plan, 2), 0.4, 1);
		} else {
			onStage?.("Compact: encoding by the Mac");
			await step(compactEncodeArgs(plan, 2), 0, 1);
		}
		for (const name of fs.readdirSync(dir))
			if (name.startsWith("x265-pass.log"))
				fs.rmSync(path.join(dir, name), { force: true });
	};
	const size = masterSize ?? { width: job.width, height: job.height };
	await encode(job.bytes, 0, 0.85);
	onStage?.("Compact: checking the picture");
	let score = await check(output, input, seconds, size, dir, signal, fps);
	let aimed = job.bytes;
	let retried = false;
	if (score && underBar(score)) {
		aimed = retryBytes(job.bytes, score.mean);
		retried = true;
		onStage?.("Compact: encoding again, larger");
		await encode(aimed, 0.88, 0.99);
		score = await check(output, input, seconds, size, dir, signal, fps);
	}
	onProgress?.(1);
	const round = (n: number | undefined) =>
		n == null ? null : Math.round(n * 10) / 10;
	return {
		encoder,
		vmaf: round(score?.mean),
		worst: round(score?.worst),
		aimedBytes: aimed,
		retried,
		sound: sound ? { channels: sound.channels, bps: sound.bps } : null,
	};
}
