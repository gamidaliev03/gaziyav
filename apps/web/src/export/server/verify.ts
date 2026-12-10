// The exported file is looked at before the editor says «Done» (IDEAL reliable §4): not empty, its container/codec/size/
// rate/length match the output contract, required video and audio streams exist and decode cleanly (including middle
// packets and boundaries), and animated GIFs are structurally & decode-validated rather than trusted on byte count.
import fs from "node:fs";
import path from "node:path";
import { findTool, run } from "@/studio/server/tools";

export type VerifyStatus = "verified" | "invalid" | "inconclusive";

/** Explicit stream presence contract: true/"require" requires stream, false/"forbid" rejects unexpected stream, "unspecified" allows either. */
export type StreamContract = boolean | "require" | "forbid" | "unspecified";

export interface VerifyExpect {
	/** the timeline's (or the range's) length in seconds; 0 = unknown */
	seconds?: number;
	fps?: number | null;
	/** exact rational frame rate numerator/denominator (e.g. 30000 / 1001) */
	fpsNum?: number | null;
	fpsDen?: number | null;
	/** constant frame rate cadence verification when fps/fpsNum+fpsDen is expected (defaults to true) */
	cfr?: boolean;
	/** audio stream contract: true/"require" requires audio, false/"forbid" forbids unexpected audio, omitted/"unspecified" leaves unconstrained */
	audio?: StreamContract;
	/** video stream contract: true/"require" requires timed video, false/"forbid" forbids timed video (e.g. audio-only), "unspecified" leaves unconstrained */
	video?: StreamContract;
	/** the delivered video is expected to carry an alpha channel */
	alpha?: boolean;
	/** explicit output kind */
	kind?: "video" | "audio" | "gif" | "still";
	/** expected container/format (e.g. mp4, mov, webm, gif, wav, mp3, m4a, flac) */
	format?: string;
	/** expected primary codec (e.g. h264, hevc, av1, prores, qtrle, vp9, gif, aac, mp3, flac, pcm) */
	codec?: string;
	/** expected display dimensions */
	width?: number | null;
	height?: number | null;
	/** true for animated GIF exports (rejects single-frame files unless expectedFrames === 1) */
	animated?: boolean;
	/** expected exact frame count when known */
	expectedFrames?: number | null;
	/** expected audio stream properties */
	sampleRate?: number | null;
	channels?: number | null;
	/** run full stream decode to catch interior packet corruption (defaults to true for files <= 180s) */
	fullDecode?: boolean;
	/** overall verification deadline in milliseconds (defaults to 90_000) */
	deadlineMs?: number;
}

/** What is wrong, as an English template and its values (the page says it in its language). */
export type Issue = { text: string; vars?: Record<string, string | number> };

export interface VerifyDiscrepancy {
	field: string;
	expected: unknown;
	actual: unknown;
	message: string;
}

export interface VerifyActual {
	format?: string;
	videoCodec?: string;
	audioCodec?: string;
	width?: number;
	height?: number;
	fps?: number;
	fpsRational?: string;
	frames?: number;
	sampleRate?: number;
	channels?: number;
}

export interface VerifyResult {
	ok: boolean;
	status: VerifyStatus;
	reason?: string;
	problems: Issue[];
	discrepancies?: VerifyDiscrepancy[];
	seconds: number | null;
	streams: { video: boolean; audio: boolean; alpha?: boolean };
	actual?: VerifyActual;
	bytes: number;
}

const STILL_IMAGE = /\.(png|jpe?g|webp|heic|avif|bmp|tiff?)$/i;
const GIF_EXT = /\.gif$/i;
const ALPHA_PIXEL_FORMAT = /^(?:(?:yuva|gbrap)[a-z0-9]*|argb|abgr|(?:rgba|bgra)(?:64(?:le|be))?)$/;
const FULL_DECODE_MAX_SECONDS = 180;
const DEFAULT_DEADLINE_MS = 90_000;

interface ProbeStream {
	index?: number;
	codec_type?: string;
	codec_name?: string;
	width?: number;
	height?: number;
	sample_aspect_ratio?: string;
	pix_fmt?: string;
	avg_frame_rate?: string;
	r_frame_rate?: string;
	time_base?: string;
	duration?: string;
	nb_frames?: string;
	nb_read_frames?: string;
	sample_rate?: string;
	channels?: number;
	disposition?: { attached_pic?: number };
	tags?: { rotate?: string };
	side_data_list?: Array<{ rotation?: number }>;
}

interface ProbeInfo {
	format?: { format_name?: string; duration?: string };
	streams?: ProbeStream[];
}

interface Rational {
	num: number;
	den: number;
	value: number;
	text: string;
}

function parseRational(text?: string): Rational | null {
	if (!text) return null;
	const parts = text.split("/");
	if (parts.length === 2) {
		const num = Number(parts[0]);
		const den = Number(parts[1]);
		if (Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0) {
			return { num, den, value: num / den, text };
		}
		return null;
	}
	const val = Number(text);
	if (Number.isFinite(val) && val > 0) return { num: val, den: 1, value: val, text: `${val}/1` };
	return null;
}

type ResolvedStreamMode = "require" | "forbid" | "unspecified";

function resolveStreamMode(value: StreamContract | undefined, fallback: ResolvedStreamMode): ResolvedStreamMode {
	if (value === true || value === "require") return "require";
	if (value === false || value === "forbid") return "forbid";
	if (value === "unspecified") return "unspecified";
	return fallback;
}

const NTSC_RATIONALS: ReadonlyArray<readonly [number, number]> = [
	[24_000, 1_001],
	[30_000, 1_001],
	[48_000, 1_001],
	[60_000, 1_001],
	[120_000, 1_001],
];

// Container timebase rounding tolerance: at least 50 ppm (covers decimal shorthand like 29.97 vs 30000/1001 = 1 ppm)
// and up to 1 container time_base tick over the stream duration, strictly capped at 400 ppm (0.04%) so the 1000 ppm
// (0.1%) NTSC 1000/1001 pulldown factor (30/1 vs 30000/1001, 24/1 vs 24000/1001, 60/1 vs 60000/1001) is never masked.
const BASE_CFR_RATE_REL_TOL = 5e-5;
const MAX_CFR_RATE_REL_TOL = 4e-4;

function containerRateRelTolerance(timeBase: Rational | null, durationSeconds: number | null): number {
	const tbSeconds = timeBase ? timeBase.num / timeBase.den : 0;
	const bound = tbSeconds > 0 && durationSeconds && durationSeconds > 0 ? tbSeconds / durationSeconds : 0;
	return Math.min(MAX_CFR_RATE_REL_TOL, Math.max(BASE_CFR_RATE_REL_TOL, bound));
}

function canonicalFramePeriodSeconds(expect: { fps?: number | null; fpsNum?: number | null; fpsDen?: number | null }): number | null {
	if (expect.fpsNum && expect.fpsDen && expect.fpsNum > 0 && expect.fpsDen > 0) {
		return expect.fpsDen / expect.fpsNum;
	}
	if (expect.fps && expect.fps > 0) {
		const ntsc = NTSC_RATIONALS.find(([n, d]) => Math.abs(expect.fps! - n / d) / (n / d) <= BASE_CFR_RATE_REL_TOL);
		if (ntsc) return ntsc[1] / ntsc[0];
		return 1 / expect.fps;
	}
	return null;
}

function matchesFps(
	actual: Rational,
	expect: { fps?: number | null; fpsNum?: number | null; fpsDen?: number | null },
	timeBase: Rational | null = null,
	durationSeconds: number | null = null,
): boolean {
	const relTol = containerRateRelTolerance(timeBase, durationSeconds);
	if (expect.fpsNum && expect.fpsDen && expect.fpsNum > 0 && expect.fpsDen > 0) {
		if (actual.num * expect.fpsDen === expect.fpsNum * actual.den) return true;
		const target = expect.fpsNum / expect.fpsDen;
		return Math.abs(actual.value - target) / target <= relTol;
	}
	if (expect.fps && expect.fps > 0) {
		return Math.abs(actual.value - expect.fps) / expect.fps <= relTol;
	}
	return true;
}

function displayDimensions(stream: ProbeStream): { width: number; height: number } | null {
	const rawW = stream.width;
	const rawH = stream.height;
	if (!rawW || !rawH || rawW <= 0 || rawH <= 0) return null;
	let width = rawW;
	let height = rawH;
	const sar = stream.sample_aspect_ratio && stream.sample_aspect_ratio !== "0:1" && stream.sample_aspect_ratio !== "1:1"
		? stream.sample_aspect_ratio.split(":").map(Number)
		: null;
	if (sar && sar.length === 2 && sar[0] > 0 && sar[1] > 0 && sar[0] !== sar[1]) {
		width = Math.round((rawW * sar[0]) / sar[1]);
	}
	const tagRotate = stream.tags?.rotate ? Number(stream.tags.rotate) : 0;
	const sideRotate = stream.side_data_list?.find((d) => typeof d.rotation === "number")?.rotation ?? 0;
	const rotation = Math.abs(tagRotate || sideRotate) % 180;
	if (rotation === 90) return { width: height, height: width };
	return { width, height };
}

function matchesContainer(formatName: string | undefined, expectedFormat: string): boolean {
	if (!formatName) return false;
	const names = new Set(formatName.toLowerCase().split(",").map((s) => s.trim()));
	const want = expectedFormat.toLowerCase().replace(/^\./, "");
	if (names.has(want)) return true;
	if ((want === "mp4" || want === "mov" || want === "m4a") && (names.has("mp4") || names.has("mov"))) return true;
	if (want === "webm" && (names.has("webm") || names.has("matroska"))) return true;
	if (want === "jpg" || want === "jpeg") return names.has("image2") || names.has("jpeg_pipe") || names.has("mjpeg");
	if (want === "png") return names.has("image2") || names.has("png_pipe");
	if (want === "webp") return names.has("image2") || names.has("webp_pipe");
	return false;
}

function matchesCodec(codecName: string | undefined, expectedCodec: string): boolean {
	if (!codecName) return false;
	const actual = codecName.toLowerCase();
	const want = expectedCodec.toLowerCase();
	if (actual === want) return true;
	if ((want === "h264" || want === "avc") && actual === "h264") return true;
	if ((want === "hevc" || want === "h265") && actual === "hevc") return true;
	if (want === "av1" && actual === "av1") return true;
	if (want.startsWith("prores") && actual === "prores") return true;
	if ((want === "rle" || want === "qtrle") && actual === "qtrle") return true;
	if ((want === "pcm" || want === "wav") && actual.startsWith("pcm_")) return true;
	if (want === "m4a" && actual === "aac") return true;
	return false;
}

interface GifParseResult {
	valid: boolean;
	reason?: string;
	width: number;
	height: number;
	frames: number;
	delayCentiseconds: number;
	zeroDelayFrames: number;
	frameDelaysCentiseconds: number[];
	hasTrailer: boolean;
}

/** Validates GIF87a/GIF89a container structure, frame descriptors, LZW sub-blocks, trailer, and centisecond delays. */
function inspectGifFile(file: string): GifParseResult {
	const data = fs.readFileSync(file);
	const fail = (reason: string): GifParseResult => ({
		valid: false,
		reason,
		width: 0,
		height: 0,
		frames: 0,
		delayCentiseconds: 0,
		zeroDelayFrames: 0,
		frameDelaysCentiseconds: [],
		hasTrailer: false,
	});
	if (data.length < 14) return fail("GIF header is truncated");
	const header = data.subarray(0, 6).toString("ascii");
	if (header !== "GIF87a" && header !== "GIF89a") return fail("not a valid GIF header");
	const width = data.readUInt16LE(6);
	const height = data.readUInt16LE(8);
	if (width <= 0 || height <= 0) return fail("GIF has invalid dimensions");
	const packed = data[10];
	let pos = 13;
	if (packed & 0x80) {
		const gctSize = 3 * (1 << ((packed & 0x07) + 1));
		pos += gctSize;
		if (pos > data.length) return fail("GIF global color table is truncated");
	}

	const skipSubBlocks = (): boolean => {
		while (pos < data.length) {
			const size = data[pos++];
			if (size === 0) return true;
			pos += size;
			if (pos > data.length) return false;
		}
		return false;
	};

	let frames = 0;
	let delayCentiseconds = 0;
	let zeroDelayFrames = 0;
	const frameDelaysCentiseconds: number[] = [];
	let pendingDelay = 0;
	let hasGceForNextFrame = false;
	let hasTrailer = false;

	while (pos < data.length) {
		const introducer = data[pos++];
		if (introducer === 0x3b) {
			hasTrailer = true;
			break;
		}
		if (introducer === 0x21) {
			if (pos >= data.length) return fail("GIF extension block is truncated");
			const label = data[pos++];
			if (label === 0xf9) {
				// Graphic Control Extension
				if (pos >= data.length) return fail("GIF graphic control extension is truncated");
				const blockSize = data[pos++];
				if (blockSize < 4 || pos + blockSize + 1 > data.length) return fail("GIF graphic control extension is malformed");
				pendingDelay = data.readUInt16LE(pos + 1);
				hasGceForNextFrame = true;
				pos += blockSize;
				if (data[pos++] !== 0) return fail("GIF graphic control extension missing terminator");
			} else {
				if (!skipSubBlocks()) return fail("GIF extension sub-blocks are truncated");
			}
		} else if (introducer === 0x2c) {
			// Image Descriptor
			if (pos + 9 > data.length) return fail("GIF image descriptor is truncated");
			const imgW = data.readUInt16LE(pos + 4);
			const imgH = data.readUInt16LE(pos + 6);
			const imgPacked = data[pos + 8];
			pos += 9;
			if (imgW <= 0 || imgH <= 0) return fail("GIF frame has invalid dimensions");
			if (imgPacked & 0x80) {
				const lctSize = 3 * (1 << ((imgPacked & 0x07) + 1));
				pos += lctSize;
				if (pos > data.length) return fail("GIF local color table is truncated");
			}
			if (pos >= data.length) return fail("GIF LZW minimum code size is missing");
			const lzwMinCodeSize = data[pos++];
			if (lzwMinCodeSize < 2 || lzwMinCodeSize > 12) return fail("GIF LZW minimum code size is invalid");
			if (!skipSubBlocks()) return fail("GIF image data is truncated");
			frames++;
			const frameDelay = hasGceForNextFrame ? pendingDelay : 0;
			delayCentiseconds += frameDelay;
			if (frameDelay === 0) zeroDelayFrames++;
			frameDelaysCentiseconds.push(frameDelay);
			pendingDelay = 0;
			hasGceForNextFrame = false;
		} else {
			return fail(`unexpected GIF block marker 0x${introducer.toString(16)}`);
		}
	}

	if (!hasTrailer) return fail("GIF is truncated (missing trailer)");
	if (frames <= 0) return fail("GIF contains no image frames");
	return { valid: true, width, height, frames, delayCentiseconds, zeroDelayFrames, frameDelaysCentiseconds, hasTrailer };
}

function remainingSeconds(deadline: number, cap = 30): number {
	const leftMs = deadline - Date.now();
	if (leftMs <= 0) return 0;
	return Math.max(1, Math.min(cap, Math.ceil(leftMs / 1000)));
}

function tryFindTool(name: "ffprobe" | "ffmpeg"): { path: string } | { error: string } {
	try {
		return { path: findTool(name) };
	} catch (error) {
		return { error: error instanceof Error ? error.message : `${name} unavailable` };
	}
}

async function runTool(toolPath: string, args: string[], deadline: number, cap = 30): Promise<{ ok: true; status: number; stdout: string; stderr: string } | { ok: false; reason: string }> {
	const timeout = remainingSeconds(deadline, cap);
	if (timeout <= 0) return { ok: false, reason: "verification deadline exceeded" };
	try {
		const res = await run(toolPath, args, { timeout });
		return { ok: true, status: res.status, stdout: res.stdout, stderr: res.stderr };
	} catch (error) {
		return { ok: false, reason: error instanceof Error ? error.message : "verification tool failed to run" };
	}
}

export async function verifyExport(file: string, expect: VerifyExpect = {}): Promise<VerifyResult> {
	const problems: Issue[] = [];
	const discrepancies: VerifyDiscrepancy[] = [];
	const addProblem = (issue: Issue, discrepancy?: VerifyDiscrepancy) => {
		problems.push(issue);
		if (discrepancy) discrepancies.push(discrepancy);
	};

	let bytes = 0;
	try {
		const stat = fs.statSync(file);
		if (!stat.isFile()) {
			return { ok: false, status: "invalid", problems: [{ text: "the file isn't there" }], seconds: null, streams: { video: false, audio: false }, bytes: 0 };
		}
		bytes = stat.size;
	} catch {
		return { ok: false, status: "invalid", problems: [{ text: "the file isn't there" }], seconds: null, streams: { video: false, audio: false }, bytes: 0 };
	}
	if (bytes === 0) {
		return { ok: false, status: "invalid", problems: [{ text: "the file is empty (0 bytes)" }], seconds: null, streams: { video: false, audio: false }, bytes };
	}

	const deadline = Date.now() + (expect.deadlineMs ?? DEFAULT_DEADLINE_MS);
	const isGif = expect.kind === "gif" || expect.format?.toLowerCase() === "gif" || GIF_EXT.test(file);
	const isStill = !isGif && (expect.kind === "still" || STILL_IMAGE.test(file));

	// GIF structure check runs first so invalid/truncated GIF bytes are rejected immediately.
	let gifInfo: GifParseResult | null = null;
	if (isGif) {
		gifInfo = inspectGifFile(file);
		if (!gifInfo.valid) {
			addProblem(
				{ text: "the GIF file is invalid or truncated ({reason})", vars: { reason: gifInfo.reason ?? "unreadable" } },
				{ field: "gif", expected: "valid GIF", actual: gifInfo.reason ?? "invalid", message: gifInfo.reason ?? "invalid GIF" },
			);
			return {
				ok: false,
				status: "invalid",
				problems,
				discrepancies,
				seconds: null,
				streams: { video: false, audio: false },
				bytes,
			};
		}
	}

	const ffprobeLookup = tryFindTool("ffprobe");
	if ("error" in ffprobeLookup) {
		return {
			ok: false,
			status: "inconclusive",
			reason: ffprobeLookup.error,
			problems: [{ text: "verification tool is unavailable" }],
			seconds: gifInfo ? gifInfo.delayCentiseconds / 100 : null,
			streams: { video: false, audio: false },
			bytes,
		};
	}
	const ffprobe = ffprobeLookup.path;

	const probeArgs = [
		"-v",
		"error",
		...(isGif || isStill ? ["-count_frames"] : []),
		"-show_entries",
		"format=format_name,duration:stream=index,codec_type,codec_name,width,height,sample_aspect_ratio,pix_fmt,avg_frame_rate,r_frame_rate,time_base,duration,nb_frames,nb_read_frames,sample_rate,channels:stream_disposition=attached_pic:stream_tags=rotate:stream_side_data=rotation",
		"-of",
		"json",
		file,
	];
	const probe = await runTool(ffprobe, probeArgs, deadline, 45);
	if (!probe.ok) {
		return {
			ok: false,
			status: "inconclusive",
			reason: probe.reason,
			problems: [{ text: "verification timed out or could not complete" }],
			seconds: null,
			streams: { video: false, audio: false },
			bytes,
		};
	}

	let info: ProbeInfo = {};
	try {
		info = JSON.parse(probe.stdout || "{}");
	} catch {}

	// Exclude attached cover art images from timed video streams.
	const video = info.streams?.find((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
	const audio = info.streams?.find((s) => s.codec_type === "audio");
	const streams = {
		video: !!video,
		audio: !!audio,
		...(expect.alpha && { alpha: ALPHA_PIXEL_FORMAT.test(video?.pix_fmt ?? "") }),
	};

	const formatDuration = Number.parseFloat(info.format?.duration ?? "") || null;
	const videoDuration = Number.parseFloat(video?.duration ?? "") || null;
	const audioDuration = Number.parseFloat(audio?.duration ?? "") || null;
	// For GIFs, trust parsed Graphic Control Extension centisecond delays directly (even when 0)
	// rather than falling back to ffprobe's synthesized 10 cs default for zero-delay frames.
	const gifSeconds = gifInfo ? gifInfo.delayCentiseconds / 100 : null;
	const seconds = isGif ? (gifSeconds ?? formatDuration ?? videoDuration) : (videoDuration ?? formatDuration ?? audioDuration);

	const dims = video ? displayDimensions(video) : null;
	const actualRate = video ? (parseRational(video.avg_frame_rate) ?? parseRational(video.r_frame_rate)) : null;
	const videoTimeBase = video ? parseRational(video.time_base) : null;
	const readFrames = Number.parseInt(video?.nb_read_frames ?? video?.nb_frames ?? "", 10);
	const frameCount = isGif && gifInfo ? gifInfo.frames : (Number.isFinite(readFrames) && readFrames > 0 ? readFrames : undefined);

	const actual: VerifyActual = {
		format: info.format?.format_name,
		videoCodec: video?.codec_name,
		audioCodec: audio?.codec_name,
		width: dims?.width ?? gifInfo?.width,
		height: dims?.height ?? gifInfo?.height,
		fps: actualRate?.value,
		fpsRational: actualRate?.text,
		frames: frameCount,
		sampleRate: audio?.sample_rate ? Number(audio.sample_rate) || undefined : undefined,
		channels: audio?.channels,
	};

	if (probe.status !== 0 || (!streams.video && !streams.audio)) {
		addProblem(
			{ text: "the file can't be read as a video or sound file" },
			{ field: "container", expected: expect.format ?? "readable media", actual: "unreadable", message: "ffprobe could not read media streams" },
		);
		return { ok: false, status: "invalid", problems, discrepancies, seconds, streams, actual, bytes };
	}

	// Stream presence contract (require / forbid / unspecified)
	const videoMode = resolveStreamMode(expect.video, expect.kind === "audio" ? "forbid" : "require");
	const audioMode = resolveStreamMode(expect.audio, "unspecified");
	if (videoMode === "require" && !streams.video) {
		addProblem(
			{ text: "it has no picture" },
			{ field: "video", expected: true, actual: false, message: "missing timed video stream" },
		);
	} else if (videoMode === "forbid" && streams.video) {
		addProblem(
			{ text: "it has an unexpected video stream" },
			{ field: "video", expected: false, actual: true, message: "unexpected timed video stream present" },
		);
	}
	if (expect.alpha && !streams.alpha) {
		addProblem(
			{ text: "the video has no alpha channel" },
			{ field: "alpha", expected: true, actual: video?.pix_fmt ?? "none", message: "video pixel format carries no alpha channel" },
		);
	}
	if (audioMode === "require" && !streams.audio) {
		addProblem(
			{ text: "it has no sound, but the timeline has sound" },
			{ field: "audio", expected: true, actual: false, message: "missing required audio stream" },
		);
	} else if (audioMode === "forbid" && streams.audio) {
		addProblem(
			{ text: "it has unexpected sound" },
			{ field: "audio", expected: false, actual: true, message: "unexpected audio stream present" },
		);
	}

	// Container & codec contract checks
	if (expect.format && !matchesContainer(info.format?.format_name, expect.format)) {
		addProblem(
			{ text: "its format is {got} instead of {want}", vars: { got: info.format?.format_name ?? "unknown", want: expect.format } },
			{ field: "format", expected: expect.format, actual: info.format?.format_name ?? null, message: "container format mismatch" },
		);
	}
	if (expect.codec) {
		const primaryCodec = videoMode === "forbid" || expect.kind === "audio" ? audio?.codec_name : video?.codec_name;
		if (!matchesCodec(primaryCodec, expect.codec)) {
			addProblem(
				{ text: "its codec is {got} instead of {want}", vars: { got: primaryCodec ?? "unknown", want: expect.codec } },
				{ field: "codec", expected: expect.codec, actual: primaryCodec ?? null, message: "codec mismatch" },
			);
		}
	}

	// Dimensions check
	if (streams.video && (expect.width || expect.height)) {
		const gotW = actual.width ?? 0;
		const gotH = actual.height ?? 0;
		const wantW = expect.width ?? gotW;
		const wantH = expect.height ?? gotH;
		if (gotW !== wantW || gotH !== wantH) {
			addProblem(
				{ text: "its size is {got} instead of {want}", vars: { got: `${gotW}×${gotH}`, want: `${wantW}×${wantH}` } },
				{ field: "dimensions", expected: { width: wantW, height: wantH }, actual: { width: gotW, height: gotH }, message: "video dimensions mismatch" },
			);
		}
	}

	// Frame rate & CFR PTS cadence check (video only, excluding stills and GIFs where per-frame delays govern timing)
	const expectedFps = expect.fpsNum && expect.fpsDen && expect.fpsNum > 0 && expect.fpsDen > 0
		? expect.fpsNum / expect.fpsDen
		: (expect.fps && expect.fps > 0 ? expect.fps : null);
	if (streams.video && !isStill && !isGif && expectedFps) {
		const rateDuration = videoDuration ?? formatDuration ?? (expect.seconds && expect.seconds > 0 ? expect.seconds : null);
		const fpsMatched = Boolean(actualRate && matchesFps(actualRate, expect, videoTimeBase, rateDuration));
		if (!fpsMatched) {
			addProblem(
				{
					text: "its frame rate is {got} fps instead of {want} fps",
					vars: { got: actualRate ? actualRate.value.toFixed(3) : "unknown", want: expectedFps.toFixed(3) },
				},
				{
					field: "fps",
					expected: expect.fpsNum && expect.fpsDen ? `${expect.fpsNum}/${expect.fpsDen}` : expectedFps,
					actual: actualRate?.text ?? null,
					message: "video frame rate mismatch",
				},
			);
		}
		// Verify packet PTS cadence for CFR expectations so VFR streams with a matching average frame rate are caught
		// while legitimate container timescale quantization (e.g., 1/1000 WebM or 1/90000 MP4) is accepted.
		const targetPeriod = canonicalFramePeriodSeconds(expect);
		if (expect.cfr !== false && targetPeriod) {
			const cfrLen = rateDuration ?? 0;
			const ptsArgs = [
				"-v",
				"error",
				"-select_streams",
				"v:0",
				...(cfrLen > FULL_DECODE_MAX_SECONDS && expect.fullDecode !== true ? ["-read_intervals", "0%+5"] : []),
				"-show_entries",
				"packet=pts_time",
				"-of",
				"csv=p=0",
				file,
			];
			const ptsProbe = await runTool(ffprobe, ptsArgs, deadline, 30);
			if (ptsProbe.ok && ptsProbe.status === 0) {
				const pts = ptsProbe.stdout
					.split(/\r?\n/)
					.map((line) => Number.parseFloat(line.trim()))
					.filter((v) => Number.isFinite(v))
					.sort((a, b) => a - b);
				if (pts.length >= 2) {
					const dt = videoTimeBase ? videoTimeBase.num / videoTimeBase.den : 0;
					const deltaTol = Math.max(dt * 1.5 + 2e-4, 0.001);
					const gridTol = Math.max(dt * 1.5 + 2e-4, 0.0005);
					let minDelta = Number.POSITIVE_INFINITY;
					let maxDelta = Number.NEGATIVE_INFINITY;
					let maxDeltaError = 0;
					let maxGridError = 0;
					const origin = pts[0];
					for (let i = 1; i < pts.length; i++) {
						const delta = pts[i] - pts[i - 1];
						if (delta < minDelta) minDelta = delta;
						if (delta > maxDelta) maxDelta = delta;
						const deltaErr = Math.abs(delta - targetPeriod);
						if (deltaErr > maxDeltaError) maxDeltaError = deltaErr;
						const gridErr = Math.abs(pts[i] - (origin + i * targetPeriod));
						if (gridErr > maxGridError) maxGridError = gridErr;
					}
					const spread = maxDelta - minDelta;
					const variableSpacing = spread > Math.max(dt * 2 + 4e-4, 0.002);
					if (variableSpacing || (fpsMatched && (maxDeltaError > deltaTol || maxGridError > gridTol))) {
						addProblem(
							{ text: "its frame timing is variable instead of constant frame rate" },
							{
								field: "fps_cfr",
								expected: {
									fps: expect.fpsNum && expect.fpsDen ? `${expect.fpsNum}/${expect.fpsDen}` : expectedFps,
									periodSeconds: Number(targetPeriod.toFixed(6)),
									deltaTolSeconds: Number(deltaTol.toFixed(6)),
									gridTolSeconds: Number(gridTol.toFixed(6)),
								},
								actual: {
									framesChecked: pts.length,
									minDeltaSeconds: Number(minDelta.toFixed(6)),
									maxDeltaSeconds: Number(maxDelta.toFixed(6)),
									maxDeltaErrorSeconds: Number(maxDeltaError.toFixed(6)),
									maxGridErrorSeconds: Number(maxGridError.toFixed(6)),
									rFrameRate: video?.r_frame_rate ?? null,
									avgFrameRate: video?.avg_frame_rate ?? null,
								},
								message: "video packet timestamps deviate from constant frame rate cadence",
							},
						);
					}
				}
			}
		}
	}

	// Audio properties check
	if (streams.audio && expect.sampleRate && expect.sampleRate > 0) {
		if (actual.sampleRate !== expect.sampleRate) {
			addProblem(
				{ text: "its sample rate is {got} Hz instead of {want} Hz", vars: { got: actual.sampleRate ?? 0, want: expect.sampleRate } },
				{ field: "sampleRate", expected: expect.sampleRate, actual: actual.sampleRate ?? null, message: "audio sample rate mismatch" },
			);
		}
	}
	if (streams.audio && expect.channels && expect.channels > 0) {
		if (actual.channels !== expect.channels) {
			addProblem(
				{ text: "its audio channels are {got} instead of {want}", vars: { got: actual.channels ?? 0, want: expect.channels } },
				{ field: "channels", expected: expect.channels, actual: actual.channels ?? null, message: "audio channel count mismatch" },
			);
		}
	}

	// Still image validation (decoded frame count >= 1 and valid dimensions)
	if (isStill) {
		const decodedFrames = Number.parseInt(video?.nb_read_frames ?? "", 10);
		if (!dims || !(decodedFrames >= 1)) {
			addProblem(
				{ text: "the image file can't be decoded" },
				{ field: "still", expected: "decodable image frame", actual: { dims, decodedFrames }, message: "still image failed to decode" },
			);
		}
		return {
			ok: problems.length === 0,
			status: problems.length === 0 ? "verified" : "invalid",
			problems,
			...(discrepancies.length ? { discrepancies } : {}),
			seconds: null,
			streams,
			actual,
			bytes,
		};
	}

	// Animated GIF frame coverage and timing validation
	if (isGif && gifInfo) {
		const probeFrames = Number.parseInt(video?.nb_read_frames ?? "", 10);
		if (video?.codec_name !== "gif" || !(probeFrames > 0) || probeFrames !== gifInfo.frames) {
			addProblem(
				{ text: "the GIF frames couldn't all be decoded" },
				{ field: "frames", expected: gifInfo.frames, actual: Number.isFinite(probeFrames) ? probeFrames : 0, message: "GIF decoded frame count mismatch" },
			);
		}
		if (expect.expectedFrames && expect.expectedFrames > 0 && gifInfo.frames !== expect.expectedFrames) {
			addProblem(
				{ text: "it has {got} frames instead of {want}", vars: { got: gifInfo.frames, want: expect.expectedFrames } },
				{ field: "frames", expected: expect.expectedFrames, actual: gifInfo.frames, message: "GIF frame count mismatch" },
			);
		} else if (expect.animated && expect.expectedFrames !== 1 && gifInfo.frames < 2 && !(expect.seconds && expect.seconds <= 1 / Math.max(1, expectedFps ?? 15) + 0.01)) {
			addProblem(
				{ text: "the animated GIF contains only one frame" },
				{ field: "frames", expected: ">= 2", actual: gifInfo.frames, message: "animated GIF has only one frame" },
			);
		}
		// Zero-delay frames in multi-frame animated GIFs have ambiguous playback across decoders/browsers
		// (browsers/ffprobe clamp 0 cs delays to 100 ms), breaking timeline duration fidelity.
		// Explicit 1-frame static GIFs without a timed duration remain valid even with a 0 cs delay.
		const requirePositiveDelays = gifInfo.frames > 1 || Boolean(expect.seconds && expect.seconds > 0 && expect.expectedFrames !== 1);
		if (requirePositiveDelays && gifInfo.zeroDelayFrames > 0) {
			addProblem(
				{ text: "the GIF contains frames with zero delay" },
				{
					field: "delay",
					expected: "positive centisecond delay per frame",
					actual: { zeroDelayFrames: gifInfo.zeroDelayFrames, frames: gifInfo.frames, delayCentiseconds: gifInfo.delayCentiseconds },
					message: "GIF contains zero-delay frames",
				},
			);
		}
		if (expect.seconds && expect.seconds > 0) {
			if (seconds === null) {
				return {
					ok: false,
					status: "inconclusive",
					reason: "GIF duration could not be determined",
					problems: [{ text: "the GIF duration couldn't be determined" }],
					discrepancies,
					seconds: null,
					streams,
					actual,
					bytes,
				};
			}
			// GIF delays are quantized to 10 ms centisecond ticks (no arbitrary full-frame slack).
			// When expectedFrames and expectedFps are both known and agree with expect.seconds within
			// one frame period (e.g., fractional durations or rational rates like 12000/1001), compare
			// cumulative delays against the exact frame-quantized span within one 10 ms centisecond tick.
			const GIF_CENTISECOND_SLACK = 0.01 + 1e-6;
			let targetSeconds = expect.seconds;
			if (expect.expectedFrames && expect.expectedFrames > 0 && expectedFps && expectedFps > 0) {
				const frameSpan = expect.fpsNum && expect.fpsDen && expect.fpsNum > 0 && expect.fpsDen > 0
					? (expect.expectedFrames * expect.fpsDen) / expect.fpsNum
					: expect.expectedFrames / expectedFps;
				if (Math.abs(frameSpan - expect.seconds) < 1 / expectedFps) {
					targetSeconds = frameSpan;
				}
			}
			const diff = seconds - targetSeconds;
			if (Math.abs(diff) > GIF_CENTISECOND_SLACK) {
				addProblem(
					{
						text: diff < 0
							? "it is {diff} s shorter than the timeline ({got} s instead of {want} s)"
							: "it is {diff} s longer than the timeline ({got} s instead of {want} s)",
						vars: { diff: Math.abs(diff).toFixed(2), got: seconds.toFixed(2), want: targetSeconds.toFixed(2) },
					},
					{ field: "duration", expected: targetSeconds, actual: seconds, message: "GIF cumulative duration mismatch" },
				);
			}
		}
		return {
			ok: problems.length === 0,
			status: problems.length === 0 ? "verified" : "invalid",
			problems,
			...(discrepancies.length ? { discrepancies } : {}),
			seconds,
			streams,
			actual,
			bytes,
		};
	}

	// Duration check for video / audio
	if (expect.seconds && expect.seconds > 0) {
		if (seconds === null) {
			return {
				ok: false,
				status: "inconclusive",
				reason: "media duration is unknown",
				problems: [{ text: "its duration couldn't be determined" }],
				...(discrepancies.length ? { discrepancies } : {}),
				seconds: null,
				streams,
				actual,
				bytes,
			};
		}
		const rateForSlack = expectedFps ?? actualRate?.value ?? 30;
		const frame = 1 / Math.max(1, rateForSlack);
		// Negative tolerance is strictly < 1 frame for video so one-frame truncation is caught.
		const negSlack = streams.video ? Math.max(0.005, frame * 0.5) : 0.025;
		const posSlack = streams.audio ? frame + 0.05 : Math.max(0.015, frame + 0.01);
		const diff = seconds - expect.seconds;
		if (diff < -negSlack || diff > posSlack) {
			addProblem(
				{
					text: diff < 0
						? "it is {diff} s shorter than the timeline ({got} s instead of {want} s)"
						: "it is {diff} s longer than the timeline ({got} s instead of {want} s)",
					vars: { diff: Math.abs(diff).toFixed(2), got: seconds.toFixed(2), want: expect.seconds.toFixed(2) },
				},
				{ field: "duration", expected: expect.seconds, actual: seconds, message: "stream duration mismatch" },
			);
		}
	}

	if (expect.expectedFrames && expect.expectedFrames > 0 && frameCount !== undefined && frameCount !== expect.expectedFrames) {
		addProblem(
			{ text: "it has {got} frames instead of {want}", vars: { got: frameCount, want: expect.expectedFrames } },
			{ field: "frames", expected: expect.expectedFrames, actual: frameCount, message: "frame count mismatch" },
		);
	}

	// Boundary decode checks for BOTH required streams (video and audio).
	const len = seconds ?? expect.seconds ?? 0;
	const streamsToCheck: Array<{ spec: string; kind: "video" | "audio" }> = [];
	if (streams.video && videoMode !== "forbid") streamsToCheck.push({ spec: "v:0", kind: "video" });
	if (streams.audio && (audioMode === "require" || videoMode === "forbid")) streamsToCheck.push({ spec: "a:0", kind: "audio" });
	if (streamsToCheck.length === 0) {
		if (streams.video) streamsToCheck.push({ spec: "v:0", kind: "video" });
		else if (streams.audio) streamsToCheck.push({ spec: "a:0", kind: "audio" });
	}

	let inconclusiveReason: string | null = null;
	for (const target of streamsToCheck) {
		const streamLen = target.kind === "audio" ? (audioDuration ?? len) : (videoDuration ?? len);
		const windows: Array<readonly ["first" | "last", number]> = streamLen <= 1
			? [["first", 0]]
			: [["first", 0], ["last", Math.max(0, streamLen - 1)]];
		for (const [label, at] of windows) {
			const r = await runTool(
				ffprobe,
				["-v", "error", "-select_streams", target.spec, "-read_intervals", `${at.toFixed(3)}%+1`, "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", file],
				deadline,
				30,
			);
			if (!r.ok) {
				inconclusiveReason = r.reason;
				break;
			}
			const frames = Number.parseInt((r.stdout ?? "").trim().split("\n")[0] ?? "", 10);
			if (r.status !== 0 || !(frames > 0)) {
				const msg = target.kind === "audio"
					? (label === "first" ? "its first second of sound doesn't decode" : "its last second of sound doesn't decode")
					: (label === "first" ? "its first second doesn't decode" : "its last second doesn't decode");
				addProblem(
					{ text: msg },
					{ field: `${target.kind}_${label}`, expected: "> 0 decoded frames", actual: Number.isFinite(frames) ? frames : 0, message: msg },
				);
			}
		}
		if (inconclusiveReason) break;
	}

	if (inconclusiveReason && problems.length === 0) {
		return {
			ok: false,
			status: "inconclusive",
			reason: inconclusiveReason,
			problems: [{ text: "verification timed out or could not complete" }],
			seconds,
			streams,
			actual,
			bytes,
		};
	}

	// Full packet/stream decode check catches interior video/audio corruption (e.g. corrupt middle packets or audio tail).
	const shouldFullDecode = expect.fullDecode === true || (expect.fullDecode !== false && len <= FULL_DECODE_MAX_SECONDS);
	if (shouldFullDecode && problems.length === 0) {
		const ffmpegLookup = tryFindTool("ffmpeg");
		if ("path" in ffmpegLookup) {
			const decode = await runTool(
				ffmpegLookup.path,
				["-hide_banner", "-v", "error", "-xerror", "-i", file, "-f", "null", "-"],
				deadline,
				45,
			);
			if (!decode.ok) {
				return {
					ok: false,
					status: "inconclusive",
					reason: decode.reason,
					problems: [{ text: "verification timed out or could not complete" }],
					seconds,
					streams,
					actual,
					bytes,
				};
			}
			if (decode.status !== 0 || decode.stderr.trim().length > 0) {
				addProblem(
					{ text: "the file contains corrupt or undecodable stream data" },
					{ field: "integrity", expected: "clean full decode", actual: decode.stderr.trim().slice(0, 240) || `exit ${decode.status}`, message: "stream decode reported errors" },
				);
			}
		} else if (expect.fullDecode === true) {
			return {
				ok: false,
				status: "inconclusive",
				reason: ffmpegLookup.error,
				problems: [{ text: "verification tool is unavailable" }],
				seconds,
				streams,
				actual,
				bytes,
			};
		}
	}

	const status: VerifyStatus = problems.length === 0 ? "verified" : "invalid";
	return {
		ok: status === "verified",
		status,
		problems,
		...(discrepancies.length ? { discrepancies } : {}),
		seconds,
		streams,
		actual,
		bytes,
	};
}
