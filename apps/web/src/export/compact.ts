/**
 * «Compact» export (wish 118; design: docs/maps-1127/engine-compact.md §6, plan §K): a small file with a good picture.
 * HEVC Main10 (`hvc1`) in MP4 by x265 two-pass, an IDR keyframe on every cut, HE-AAC sound (mono where the film's sound
 * is mono). The page measures the film before the press (compact/features.ts) and this module — pure, no I/O — turns
 * the asked size into a plan: the frame size and rate, the predicted size and quality, the smallest size the film holds
 * when the asked one is too small, and the wait. The server's pass (compact/server.ts) encodes the plan, checks a
 * sample of the result against the master and encodes once more, larger, when it fell under the bar.
 *
 * Today the pass runs on the page's H.264 master (export/server/files.ts); a later route (engine plan E1/E2) calls
 * `planCompact` / `compactEncodeArgs` / `encodeCompact` unchanged on its own intermediate.
 */
import type { FilmFeatures } from "./compact/features";

/** VMAF under which the loss is visible (the map's bar: «заметно мыло» under it). */
export const COMPACT_BAR = 80;
/** VMAF points over the bar the plan keeps for the model's error. */
export const HOLD_MARGIN = 2;
/** VMAF points nobody sees: an excellent film that holds its look within them at less than the asked size gets the smaller file. */
export const SAME_LOOK = 1;
/** Only a film predicted this high is that flat (the model's error near 90 is ~5 points: a still face measured 86–91). */
export const SATURATED = 93;
/** What the window offers first: an interview at 100 MB an hour, scaled to the film's length. */
export const DEFAULT_MB_PER_HOUR = 100;
/** Bytes the MP4 itself takes beside the streams (index, headers): measured ≈ 0.6–1.2 % on HEVC + HE-AAC. */
export const CONTAINER_SHARE = 0.015;
/** The least the picture gets, whatever is asked (below it x265 can't hold even a still frame). */
export const MIN_VIDEO_BPS = 40_000;

export type CompactWord = "excellent" | "good" | "soft";
export const qualityWord = (vmaf: number): CompactWord =>
	vmaf >= 90 ? "excellent" : vmaf >= COMPACT_BAR ? "good" : "soft";

/**
 * The size predictor, fitted on synthetic clips made by the bundled ffmpeg (talking head, a head that moves, a slow and
 * a fast pan, slides; x265 10-bit two-pass medium at 190 … 3400 kbit/s, 720 / 1080; VMAF vmaf_v0.6.1
 * against the clip, upscaled to 1080 bicubic): the rows and the fit are in compact/calibration.ts. The picture's loss
 * under its size's ceiling falls as a power of the bits per pixel and grows with motion and detail:
 * ln(ceiling − VMAF) = a0 + (a1 + a5·ln(motion + 0.5))·ln(bits per pixel) + a2·ln(motion + 0.5) + a3·ln(detail + 0.5)
 * + a4·ln(short / 720).
 * (A still face is near its ceiling at 100 MB an hour; a fast pan gains 15 points per doubling there.)
 */
export const PREDICTOR = {
	// the fit of compact/calibration.ts FITTED_ROWS (45 rows, rmse 3.9 VMAF points)
	a0: -1.5977,
	a1: -0.21484,
	a2: -0.3141,
	a3: 1.47342,
	a4: 0.51498,
	a5: -0.1771,
	/** the ceiling of each short side: an upscaled 720p never scores like a 1080p, whatever its rate */
	ceiling: { 360: 72, 540: 84, 720: 91, 1080: 97 } as Record<number, number>,
	/** x265 medium two-pass, both passes, × real time at 720p30 (the median of the rows, load average 20–30) */
	speed720: 0.915,
	/** how the speed falls with the pixel rate: 1080p30 measured 0.69 × real time, (2.25)^0.35 slower */
	speedExponent: 0.35,
	/** the page's render of the master and the check, × the film's length */
	renderShare: 0.35,
};

export const ceilingOf = (short: number): number => {
	const keys = Object.keys(PREDICTOR.ceiling)
		.map(Number)
		.sort((a, b) => a - b);
	const at = keys.find((k) => short <= k + 8) ?? keys[keys.length - 1];
	return PREDICTOR.ceiling[at];
};

/** Predicted VMAF of a film at `videoBps` for a frame of `width`×`height` at `fps`. */
export function predictVmaf(
	features: Pick<FilmFeatures, "motion" | "detail">,
	frame: { width: number; height: number; fps: number },
	videoBps: number,
): number {
	const { a0, a1, a2, a3, a4, a5 } = PREDICTOR;
	const short = Math.min(frame.width, frame.height);
	const bpp = Math.max(
		1e-6,
		videoBps / Math.max(1, frame.width * frame.height * frame.fps),
	);
	const motion = Math.log(features.motion + 0.5);
	const gap = Math.exp(
		a0 +
			(a1 + a5 * motion) * Math.log(bpp) +
			a2 * motion +
			a3 * Math.log(features.detail + 0.5) +
			a4 * Math.log(short / 720),
	);
	return Math.max(0, ceilingOf(short) - gap);
}

export interface CompactRequest {
	/** the film's length in seconds (with the cover's lead) */
	seconds: number;
	/** the project's canvas (the master's frames) */
	canvas: { width: number; height: number };
	/** the Resolution chosen in the window (short side): the plan never goes above it */
	resolution: number;
	/** the film's frame rate */
	fps: number;
	/** what the page measured (null while it measures) */
	features: FilmFeatures | null;
	/** the size asked in the window, bytes */
	bytes: number;
	/** the film has sound */
	audio: boolean;
}

export interface CompactPlan {
	width: number;
	height: number;
	fps: number;
	/** the file's predicted size (bytes): the asked one, the smaller one a film needs, or the smallest one it holds */
	bytes: number;
	/** the picture's bits per second the encoder is asked for (the server recounts it from `bytes` and its sound) */
	videoBps: number;
	/** the predicted VMAF */
	vmaf: number;
	word: CompactWord;
	/** the asked size can't hold this film without visible loss: `bytes` is the smallest that can */
	tooSmall: boolean;
	/** the smallest size this film holds over the bar (bytes) */
	minBytes: number;
	/** the predicted wait, seconds (the page's render, both passes, the check) */
	waitSeconds: number;
}

/** The sound the compact file carries: HE-AAC, mono where the mix is mono, the least that keeps speech clean. */
export function compactAudio({
	mono,
	totalBps,
}: {
	mono: boolean;
	totalBps: number;
}): { bps: number; channels: 1 | 2; profile: 4 | 28 } {
	if (mono) return { bps: 32_000, channels: 1, profile: 4 };
	// stereo: HE-AAC at 48k; a very small file takes HE-AAC v2 (parametric stereo) at 32k
	return totalBps < 200_000
		? { bps: 32_000, channels: 2, profile: 28 }
		: { bps: 48_000, channels: 2, profile: 4 };
}
/** The sound rate the page counts with before the server has heard the mix (mono speech is the common case). */
export const PLANNED_AUDIO_BPS = 32_000;

/** The picture's bits per second of a file of `bytes` over `seconds` with `audioBps` of sound. */
export function videoBpsFor(
	bytes: number,
	seconds: number,
	audioBps: number,
): number {
	const total = (bytes * 8 * (1 - CONTAINER_SHARE)) / Math.max(0.1, seconds);
	return Math.max(MIN_VIDEO_BPS, Math.round(total - audioBps));
}
/** The file size (bytes) that gives the picture `videoBps`. */
export function bytesFor(
	videoBps: number,
	seconds: number,
	audioBps: number,
): number {
	return Math.round(
		((videoBps + audioBps) * seconds) / 8 / (1 - CONTAINER_SHARE),
	);
}

/** The short sides the plan weighs: the standard steps up to the window's Resolution and the canvas itself. */
function candidateSizes(
	canvas: { width: number; height: number },
	resolution: number,
): Array<{ width: number; height: number }> {
	const canvasShort = Math.min(canvas.width, canvas.height);
	const top = Math.min(resolution, canvasShort);
	const shorts = [
		...new Set([top, ...[1080, 720, 540, 360].filter((s) => s < top)]),
	];
	const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
	return shorts.map((short) => {
		const scale = short / canvasShort;
		return {
			width: even(canvas.width * scale),
			height: even(canvas.height * scale),
		};
	});
}

/** The frame rates the plan weighs: the film's own, and half of it above 30 fps (the motion per frame doubles). */
const candidateRates = (fps: number): number[] =>
	fps > 30.5 ? [fps, fps / 2] : [fps];

/** What the page measured, or — while it measures — a talking head (the common case; the line says «estimating»). */
export const TALKING_HEAD: FilmFeatures = {
	motion: 0.6,
	detail: 2.8,
	still: 0.5,
	samples: 0,
};

/** The plan of a compact file: the frame size and rate with the best predicted picture for the asked size. */
export function planCompact(req: CompactRequest): CompactPlan {
	const features = req.features ?? TALKING_HEAD;
	const seconds = Math.max(0.1, req.seconds);
	const audioBps = req.audio ? PLANNED_AUDIO_BPS : 0;
	const options = candidateSizes(req.canvas, req.resolution).flatMap((size) =>
		candidateRates(req.fps).map((fps) => ({
			...size,
			fps,
			motion: features.motion * (req.fps / fps),
		})),
	);
	const score = (option: (typeof options)[number], videoBps: number) =>
		predictVmaf(
			{ motion: option.motion, detail: features.detail },
			option,
			videoBps,
		);
	// the best option at a rate: the highest score; a tie (within a point) goes to the larger frame, then the full rate
	const best = (videoBps: number) =>
		options.reduce(
			(top, option) => {
				const s = score(option, videoBps);
				return s > top.vmaf + 1 ? { option, vmaf: s } : top;
			},
			{ option: options[0], vmaf: score(options[0], videoBps) },
		);
	// the least rate that reaches `goal` (bisection on a log scale between the floor and 200 Mbit/s)
	const rateFor = (goal: number): number => {
		let lo = Math.log(MIN_VIDEO_BPS);
		let hi = Math.log(200_000_000);
		if (best(Math.exp(hi)).vmaf < goal) return Math.exp(hi);
		for (let i = 0; i < 40; i++) {
			const mid = (lo + hi) / 2;
			if (best(Math.exp(mid)).vmaf >= goal) hi = mid;
			else lo = mid;
		}
		return Math.exp(hi);
	};
	const askedBps = videoBpsFor(req.bytes, seconds, audioBps);
	// the bar plus a margin (the prediction is a model; the check after the encode is the truth): under it the asked
	// size is too small, and the smallest size that reaches it is what the line names
	const hold = COMPACT_BAR + HOLD_MARGIN;
	const holdBps = rateFor(hold);
	const minBytes = bytesFor(Math.round(holdBps), seconds, audioBps);
	let videoBps = askedBps;
	let tooSmall = false;
	if (best(askedBps).vmaf < hold) {
		videoBps = Math.max(askedBps, Math.round(holdBps));
		tooSmall = true;
	} else if (best(askedBps).vmaf >= SATURATED) {
		// more bits than the picture needs (its curve is flat up there): the smaller file within a point of it
		videoBps = Math.min(
			askedBps,
			Math.round(rateFor(best(askedBps).vmaf - SAME_LOOK)),
		);
	}
	const chosen = best(videoBps);
	const bytes = tooSmall
		? Math.max(minBytes, req.bytes)
		: videoBps === askedBps
			? Math.round(req.bytes)
			: bytesFor(videoBps, seconds, audioBps);
	return {
		width: chosen.option.width,
		height: chosen.option.height,
		fps: chosen.option.fps,
		bytes,
		videoBps,
		vmaf: Math.round(chosen.vmaf * 10) / 10,
		word: qualityWord(chosen.vmaf),
		tooSmall,
		minBytes,
		waitSeconds: compactWait(seconds, chosen.option),
	};
}

/** The predicted wait (seconds): the page's render of the master, both x265 passes, the sampled check. */
export function compactWait(
	seconds: number,
	frame: { width: number; height: number; fps: number },
): number {
	const load = (frame.width * frame.height * frame.fps) / (1280 * 720 * 30);
	const speed = PREDICTOR.speed720 / load ** PREDICTOR.speedExponent;
	return Math.round(
		seconds * (1 / Math.max(0.05, speed) + PREDICTOR.renderShare),
	);
}

/** A result under the bar is encoded once more at this size: the predictor's slope from the measured score to the bar. */
export function retryBytes(bytes: number, measured: number): number {
	// the gap to the ceiling shrinks as bpp^a1 (a1 < 0): the factor that brings the measured gap to the bar's
	const ceiling = 91;
	const gapNow = Math.max(1, ceiling - measured);
	const gapWanted = Math.max(1, ceiling - (COMPACT_BAR + 4));
	const slope = PREDICTOR.a1 < 0 ? PREDICTOR.a1 : -0.6;
	const factor = (gapWanted / gapNow) ** (1 / slope);
	return Math.round(bytes * Math.max(1.3, Math.min(4, factor)));
}

/** The keyframe times of the cuts (seconds of the file), sorted, inside the film, at least a frame apart. */
export function keyframeTimes(
	cuts: number[],
	seconds: number,
	fps: number,
): number[] {
	const frame = 1 / Math.max(1, fps);
	const sorted = [
		...new Set(
			cuts
				.filter(
					(t) => Number.isFinite(t) && t > frame / 2 && t < seconds - frame / 2,
				)
				.map((t) => Math.round(t * 1e6) / 1e6),
		),
	].sort((a, b) => a - b);
	return sorted.filter((t, i) => i === 0 || t - sorted[i - 1] >= frame);
}

/** What the page sends with the job: its plan, the film's cuts and frames. */
export interface CompactJob {
	/** the file size the plan aims at, bytes */
	bytes: number;
	width: number;
	height: number;
	/** the file's frame rate as ffmpeg reads it ("30", "30000/1001") */
	rate: string;
	/** the cuts in seconds of the file (the cover's lead included) */
	cuts?: number[];
	/** exactly this many frames, 0 = as many as the master has */
	frames?: number;
	/** the film has sound */
	audio: boolean;
	/** the master's frame size: the check compares at it */
	master?: { width: number; height: number };
}

export interface CompactEncode {
	input: string;
	output: string;
	width: number;
	height: number;
	/** the file's frame rate as ffmpeg reads it ("30", "30000/1001") */
	rate: string;
	videoBps: number;
	/** keyframes on these times (seconds of the file) */
	cuts: number[];
	/** exactly this many frames (the timeline's count), or 0 */
	frames: number;
	/** the x265 stats file, relative to the encoder's working folder (x265 refuses a long absolute path) */
	stats: string;
	/** null: a film without sound */
	audio: { bps: number; channels: 1 | 2; profile: 4 | 28 } | null;
	/** "x265": the recipe; "videotoolbox": the Mac's encoder, one pass (a build whose ffmpeg has no libx265) */
	encoder: "x265" | "videotoolbox";
}

export const COMPACT_RATE_RE = /^\d{1,6}(?:\/\d{1,6})?$|^\d{1,3}(?:\.\d{1,4})?$/;
const COMPACT_STATS_RE = /^[A-Za-z0-9._-]{1,120}$/;

export function isValidCompactRate(rate: unknown): rate is string {
	if (typeof rate !== "string" || !COMPACT_RATE_RE.test(rate)) return false;
	const value = rateNumber(rate);
	return Number.isFinite(value) && value > 0 && value <= 240;
}

/**
 * The picture filter of the compact encode: the plan's rate first (a halved rate drops every other frame before the
 * count), exactly the timeline's frames, the plan's size, Rec.709 tags, 10-bit.
 */
function videoFilter(job: CompactEncode, pixelFormat: string): string {
	return [
		`fps=${job.rate}`,
		job.frames > 0 ? `trim=end_frame=${Math.round(job.frames)}` : "",
		`scale=${job.width}:${job.height}:flags=lanczos`,
		"setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv",
		`format=${pixelFormat}`,
	]
		.filter(Boolean)
		.join(",");
}

const COLOUR_TAGS = [
	"-color_primaries",
	"bt709",
	"-color_trc",
	"bt709",
	"-colorspace",
	"bt709",
];

/**
 * ffmpeg arguments of one compact encode. x265: `pass` 1 writes only the stats (no file, no sound), pass 2 the file;
 * VideoToolbox: one pass (`pass` 2). Keyframes: an IDR on every cut (`-force_key_frames` + x265's forced IDR), and at
 * most 10 s apart inside a shot.
 */
export function compactEncodeArgs(job: CompactEncode, pass: 1 | 2): string[] {
	if (
		!Number.isInteger(job.width) ||
		job.width < 2 ||
		job.width > 16384 ||
		!Number.isInteger(job.height) ||
		job.height < 2 ||
		job.height > 16384
	) {
		throw new RangeError("Invalid compact dimensions.");
	}
	if (!isValidCompactRate(job.rate)) throw new RangeError("Invalid compact frame rate.");
	if (typeof job.videoBps !== "number" || !Number.isFinite(job.videoBps) || job.videoBps <= 0 || job.videoBps > 2_000_000_000) {
		throw new RangeError("Invalid compact bitrate.");
	}
	if (typeof job.frames !== "number" || !Number.isInteger(job.frames) || job.frames < 0 || job.frames > 100_000_000) {
		throw new RangeError("Invalid compact frame count.");
	}
	if (typeof job.stats !== "string" || !COMPACT_STATS_RE.test(job.stats)) {
		throw new RangeError("Invalid compact stats file.");
	}
	if (job.encoder !== "x265" && job.encoder !== "videotoolbox") {
		throw new RangeError("Invalid compact encoder.");
	}
	if (!Array.isArray(job.cuts) || job.cuts.some((t) => typeof t !== "number" || !Number.isFinite(t) || t < 0)) {
		throw new RangeError("Invalid compact cuts.");
	}
	if (job.audio !== null) {
		if (
			typeof job.audio.bps !== "number" ||
			!Number.isFinite(job.audio.bps) ||
			job.audio.bps <= 0 ||
			job.audio.bps > 2_000_000 ||
			(job.audio.channels !== 1 && job.audio.channels !== 2) ||
			(job.audio.profile !== 4 && job.audio.profile !== 28)
		) {
			throw new RangeError("Invalid compact audio settings.");
		}
	}
	const x265 = job.encoder === "x265";
	const pixelFormat = x265 ? "yuv420p10le" : "p010le";
	const fps = rateNumber(job.rate);
	const keyint = Math.max(1, Math.round(fps * 10));
	const cuts = job.cuts.length
		? ["-force_key_frames", job.cuts.map((t) => t.toFixed(6)).join(",")]
		: [];
	const video = [
		"-vf",
		videoFilter(job, pixelFormat),
		"-r",
		job.rate,
		"-fps_mode",
		"cfr",
	];
	const bitrate = String(Math.round(job.videoBps));
	if (x265) {
		const params = [
			`pass=${pass}`,
			`stats=${job.stats}`,
			`keyint=${keyint}`,
			"min-keyint=1",
			"log-level=error",
		].join(":");
		video.push(
			"-c:v",
			"libx265",
			"-preset",
			"medium",
			"-b:v",
			bitrate,
			"-profile:v",
			"main10",
			"-x265-params",
			params,
			"-forced-idr",
			"1",
		);
	} else {
		video.push(
			"-c:v",
			"hevc_videotoolbox",
			"-b:v",
			bitrate,
			"-profile:v",
			"main10",
			"-g",
			String(keyint),
		);
	}
	video.push(...cuts, "-tag:v", "hvc1", ...COLOUR_TAGS);
	const head = [
		"-hide_banner",
		"-nostdin",
		"-y",
		"-i",
		job.input,
		"-map",
		"0:v:0",
	];
	if (x265 && pass === 1) return [...head, ...video, "-an", "-f", "null", "-"];
	const audio = job.audio
		? [
				"-map",
				"0:a:0?",
				"-c:a",
				"aac_at",
				"-profile:a",
				String(job.audio.profile),
				"-b:a",
				String(job.audio.bps),
				"-ac",
				String(job.audio.channels),
			]
		: ["-an"];
	return [...head, ...video, ...audio, "-movflags", "+faststart", job.output];
}

/** The same encode with the plain AAC encoder: a build whose ffmpeg has no AudioToolbox (aac_at) — never HE-AAC then. */
export function withPlainAac(args: string[]): string[] {
	const at = args.indexOf("aac_at");
	if (at < 0) return args;
	const next = [...args];
	next[at] = "aac";
	const profile = next.indexOf("-profile:a");
	if (profile >= 0) next.splice(profile, 2);
	const rate = next.indexOf("-b:a");
	if (rate >= 0)
		next[rate + 1] = String(Math.max(48_000, Number(next[rate + 1]) + 16_000));
	return next;
}

/** «30000/1001» → 29.97… */
export function rateNumber(rate: string): number {
	if (typeof rate !== "string" || !COMPACT_RATE_RE.test(rate)) return Number.NaN;
	const parts = rate.split("/");
	if (parts.length === 2) {
		const n = Number(parts[0]);
		const d = Number(parts[1]);
		return Number.isFinite(n) && Number.isFinite(d) && n > 0 && d > 0 ? n / d : Number.NaN;
	}
	const n = Number(parts[0]);
	return Number.isFinite(n) && n > 0 ? n : Number.NaN;
}

/**
 * The sampled quality check: `count` stretches of `length` seconds spread over the film, each a VMAF of the file
 * (upscaled bicubic) against the master (at the master's size), as the predictor was fitted.
 */
export function checkWindows(
	seconds: number,
	count = Math.max(3, Math.min(12, Math.ceil(seconds / 30))),
	length = 2,
): Array<{ start: number; length: number }> {
	const span = Math.min(length, seconds);
	const room = Math.max(0, seconds - span);
	return Array.from({ length: count }, (_, i) => ({
		start: Math.round(((room * (i + 0.5)) / count) * 1000) / 1000,
		length: span,
	}));
}

/**
 * ffmpeg arguments of one check stretch; the score is read from «VMAF score: N» on stderr. With the frame rate the
 * stretch is the same FRAMES of both files, picked by their number (round(t × fps)) after a seek 2 s earlier: an
 * input seek alone took the frame before the start in the page's H.264 master and the frame after it in the HEVC file
 * (31.667 s of a 30 fps film), the two were compared a frame apart — VMAF 4 — and every fast film was encoded again
 * 4× larger (1.0.74).
 */
export function checkArgs({
	file,
	master,
	start,
	length,
	width,
	height,
	fps = 0,
}: {
	file: string;
	master: string;
	start: number;
	length: number;
	width: number;
	height: number;
	fps?: number;
}): string[] {
	if (!Number.isInteger(width) || width < 2 || width > 16384 || !Number.isInteger(height) || height < 2 || height > 16384) {
		throw new RangeError("Invalid check dimensions.");
	}
	if (!Number.isFinite(start) || start < 0 || !Number.isFinite(length) || length <= 0 || !Number.isFinite(fps) || fps < 0 || fps > 240) {
		throw new RangeError("Invalid check window.");
	}
	const fit = `scale=${width}:${height}:flags=bicubic,format=yuv420p,setpts=PTS-STARTPTS`;
	if (fps > 0) {
		const first = Math.round(start * fps);
		const last = first + Math.max(1, Math.round(length * fps)) - 1;
		const from = Math.max(0, start - 2);
		const at = ["-ss", from.toFixed(3), "-t", (start - from + length + 1).toFixed(3)];
		const pick = `select='between(round(t*${fps}),${first},${last})'`;
		return ["-hide_banner", "-nostdin", "-copyts", ...at, "-i", file, ...at, "-i", master, "-lavfi", `[0:v]${pick},${fit}[d];[1:v]${pick},${fit}[r];[d][r]libvmaf=n_subsample=2`, "-f", "null", "-"];
	}
	const at = ["-ss", start.toFixed(3), "-t", length.toFixed(3)];
	const graph = `[0:v]${fit}[d];[1:v]${fit}[r];[d][r]libvmaf=n_subsample=2`;
	return [
		"-hide_banner",
		"-nostdin",
		...at,
		"-i",
		file,
		...at,
		"-i",
		master,
		"-lavfi",
		graph,
		"-f",
		"null",
		"-",
	];
}
export const vmafOf = (stderr: string): number | null => {
	const match = /VMAF score: ([\d.]+)/.exec(stderr);
	return match ? Number(match[1]) : null;
};

/** The duration-weighted score of the check stretches (each the same length): their mean, and the worst. */
export function checkScore(
	scores: number[],
): { mean: number; worst: number } | null {
	if (!scores.length) return null;
	return {
		mean: scores.reduce((a, b) => a + b, 0) / scores.length,
		worst: Math.min(...scores),
	};
}
/** Under the bar: the film's mean, or one stretch far under it (the map: any shot < 60). */
export const underBar = (score: { mean: number; worst: number }): boolean =>
	score.mean < COMPACT_BAR || score.worst < 60;

/** «Is the mix mono?»: the side (L − R) at least 40 dB under the mid, or a single channel. */
export function monoFromLevels({
	channels,
	midDb,
	sideDb,
}: {
	channels: number;
	midDb: number | null;
	sideDb: number | null;
}): boolean {
	if (channels <= 1) return true;
	if (sideDb == null || !Number.isFinite(sideDb)) return true;
	if (midDb == null || !Number.isFinite(midDb)) return false;
	return sideDb <= midDb - 40;
}
