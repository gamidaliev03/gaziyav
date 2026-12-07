// Import copies: files the editor can't decode itself (ProRes, DNxHR, MXF, AVCHD, MKV/AVI, HEIC photos, AIFF, Opus…)
// are made decodable locally with ffmpeg / macOS sips (engine plan E5): a remux when only the container is foreign,
// else HEVC Main 10 (alpha kept, colour tags carried, deinterlaced only when marked interlaced), lossless sound as
// 24-bit PCM, every sound track kept; JPEG for photos.
import fs from "node:fs";
import path from "node:path";
import { StudioError } from "./errors";
import { newFile, removeFile, type StoredFile } from "./files";
import { startJob, type JobState } from "./jobs";
import { findTool, reason, run } from "./tools";
import { IS_MAC } from "@/platform/os";
import { type MediaProbe, isCoverArtStream, isDeep, isInterlaced } from "@/media/probe";
import { probeMedia } from "./media";

/**
 * "repair": a video cut off midway, kept up to where its data ends. "editing": a copy for the preview only (the
 * export renders from the original), lighter than "video", which the export renders from.
 */
export type ConvertKind = "video" | "image" | "audio" | "repair" | "still" | "editing";

/** AI avatar → Photo to avatar: a photo becomes a still clip this long, so the lipsync has a face to move (and room
 * for a long speech: the clip on the timeline keeps the photo's length, "Use more video" takes the rest). */
export const STILL_SECONDS = 15;

export interface ConvertResult {
	fileId: string;
	name: string;
	mime: string;
	/** The source's import probe (one ffprobe call), so the page stores it without asking again. */
	probe?: MediaProbe;
}

/** What the conversion knows of its source: the import probe (media/probe.ts), one ffprobe call. */
type SourceInfo = MediaProbe;

const IMAGE_EXT = new Set([".heic", ".heif", ".avif", ".tif", ".tiff", ".bmp", ".dng", ".cr2", ".nef", ".arw"]);

async function inspect(file: string, signal: AbortSignal): Promise<SourceInfo> {
	return probeMedia(file, signal);
}

/**
 * Cover art inside audio files shows up as a picture "video" stream: marked as an attached picture, or a single
 * JPEG/PNG frame. A camera's Motion-JPEG recording is a real video (it was imported as sound only).
 */
export function isCoverArt(stream: Record<string, unknown>): boolean {
	return isCoverArtStream(stream);
}

function targetFps(info: Pick<SourceInfo, "frameRate">): number {
	const rate = info.frameRate ?? 30;
	const common = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
	const nearest = common.reduce((best, r) => (Math.abs(r - rate) < Math.abs(best - rate) ? r : best), 30);
	return Math.abs(nearest - rate) < 1 ? nearest : Math.min(120, Math.max(1, Math.round(rate)));
}

export async function ffmpegWithProgress(
	args: string[],
	duration: number,
	signal: AbortSignal,
	onProgress: (value: number) => void,
): Promise<{ ok: boolean; why: string }> {
	const r = await run(
		findTool("ffmpeg"),
		["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", ...args],
		{
			// No length limits: allow ~10× real time, never less than 10 minutes.
			timeout: Math.max(600, duration * 10),
			signal,
			onLine: (line) => {
				const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
				if (m && duration > 0) onProgress(Number(m[1]) / 1e6 / duration);
			},
		},
	);
	return { ok: r.status === 0, why: reason(r) };
}

/**
 * Lossless sound stays lossless: a recorder's PCM (ProRes, MXF, camera files), AIFF, ALAC, FLAC become 24-bit PCM in a
 * .mov, which the editor reads as it is — never AAC (a ProRes clip's sound was mixed and exported from a lossy copy,
 * pro-heavy 09.11).
 */
export function keepsPcmSound(info: Pick<SourceInfo, "audioTracks">): boolean {
	return info.audioTracks.some((t) => t.lossless);
}

/**
 * Every sound track and every channel of the source goes into the copy (`-map 0:a?`; it was the first track folded to
 * stereo): lossless → 24-bit PCM, AAC → copied as it is, any other lossy codec → AAC (192 kbit/s for stereo, 64 per
 * channel above). Playback still takes the first track.
 */
export function soundArgs(tracks: SourceInfo["audioTracks"], pcm: boolean): string[] {
	const args: string[] = [];
	tracks.forEach((t, i) => {
		if (t.lossless && pcm) args.push(`-c:a:${i}`, "pcm_s24le");
		else if (t.codec === "aac") args.push(`-c:a:${i}`, "copy");
		else args.push(`-c:a:${i}`, "aac", `-b:a:${i}`, `${t.channels > 2 ? t.channels * 64 : 192}k`);
	});
	return args;
}

/** VideoToolbox's constant quality (0–100) and x264 / x265's CRF: a copy the export renders from is kept closer to the source. */
const VIDEO_QUALITY = { final: { vt: "80", crf: "16" }, editing: { vt: "65", crf: "18" } } as const;

/** A copy is never larger than this on its short side when the source is above 4K (an 8K copy failed in hardware and took 6 s per second in software). */
export const COPY_SHORT_SIDE = 1440;
const UHD_SHORT_SIDE = 2160;

/** ffmpeg output flags that keep the source's colour description (VideoToolbox writes them into the stream). */
function colourFlags(p: SourceInfo): string[] {
	return [
		...(p.primaries ? ["-color_primaries", p.primaries] : []),
		...(p.transfer ? ["-color_trc", p.transfer] : []),
		...(p.matrix ? ["-colorspace", p.matrix] : []),
		...(p.range ? ["-color_range", p.range] : []),
	];
}

/** x265 takes the colour description only through its own parameters. */
function x265Colour(p: SourceInfo): string {
	return [
		p.primaries ? `colorprim=${p.primaries}` : "",
		p.transfer ? `transfer=${p.transfer}` : "",
		p.matrix ? `colormatrix=${p.matrix}` : "",
		p.range ? `range=${p.range === "pc" ? "full" : "limited"}` : "",
	]
		.filter(Boolean)
		.join(":");
}

/**
 * The picture can go into an MP4 by stream copy, no re-encode: an H.264 8-bit 4:2:0 or HEVC 8/10-bit 4:2:0 stream the
 * page decodes, in a container it doesn't open (AVCHD .mts / .m2ts, .mkv, .ts, MXF …). Interlaced material is
 * re-encoded (deinterlaced); Dolby Vision without a standard base layer is too.
 */
export function canRemux(p: SourceInfo): boolean {
	if (!p.hasVideo || isInterlaced(p) || p.alpha || p.hdr === "dv") return false;
	if (/^mov,mp4/.test(p.container)) return false; // already MP4 / MOV: the page refused the stream itself
	if (p.chroma !== "420") return false;
	if (p.codec === "h264") return (p.bitDepth ?? 8) === 8 && !/(4:2:2|4:4:4|Intra|High 10)/i.test(p.profile ?? "");
	if (p.codec === "hevc") return (p.bitDepth ?? 8) <= 10 && /^Main( 10)?$/.test(p.profile ?? "Main");
	return false;
}

export interface VideoCopyPlan {
	ext: ".mp4" | ".mov";
	mime: "video/mp4" | "video/quicktime";
	/** Stream copy into MP4 / MOV (no re-encode). */
	remux: string[] | null;
	/** The encodes, tried in turn (hardware first). Each is the whole ffmpeg argument list but the destination. */
	encodes: string[][];
	/** What the copy is, for the log and the tests. */
	label: string;
}

/**
 * How a video becomes something the editor decodes (engine plan E5): remux when only the container is foreign;
 * otherwise one encode to HEVC Main 10 (VideoToolbox) at a key frame every half second, colour tags carried, alpha kept
 * (HEVC with alpha) for ProRes 4444 / HAP / any source with alpha, deinterlaced (bwdif) only when the file marks itself
 * interlaced, at most 1440 on the short side for sources above 4K, every sound track kept (lossless as PCM).
 */
export function videoCopyPlan(
	input: string,
	p: SourceInfo,
	use: keyof typeof VIDEO_QUALITY,
	mac: boolean,
	/** The destination must be a plain MP4 (a repaired download): sound as AAC, no alpha. */
	{ mp4 = false }: { mp4?: boolean } = {},
): VideoCopyPlan {
	const quality = VIDEO_QUALITY[use];
	const pcm = !mp4 && keepsPcmSound(p);
	const alpha = !mp4 && p.alpha && mac;
	const mov = pcm || alpha;
	const ext = mov ? ".mov" : ".mp4";
	const mime = mov ? "video/quicktime" : "video/mp4";
	const sound = ["-map", "0:a?", ...soundArgs(p.audioTracks, pcm)];
	const remux =
		use === "final" && canRemux(p)
			? ["-fflags", "+genpts", "-i", input, "-map", "0:v:0", ...sound, "-c:v", "copy", "-tag:v", p.codec === "hevc" ? "hvc1" : "avc1", "-movflags", "+faststart"]
			: null;
	const fps = targetFps(p);
	const gop = String(Math.max(1, Math.round(fps / 2)));
	const short = Math.min(p.width, p.height);
	const scale = short > UHD_SHORT_SIDE;
	const filters = [
		isInterlaced(p) ? `bwdif=mode=send_frame:parity=${p.fieldOrder === "bff" ? "bff" : "tff"}:deint=all` : "",
		scale ? `scale='if(gte(iw,ih),-2,${COPY_SHORT_SIDE})':'if(gte(iw,ih),${COPY_SHORT_SIDE},-2)':flags=lanczos` : "",
	].filter(Boolean);
	const common = (hw: boolean) => [
		// An 8K source decoded by the graphics chip (software decode of 8K HEVC is the slow half of the copy).
		...(hw ? ["-hwaccel", "videotoolbox"] : []),
		"-i", input,
		"-map", "0:v:0", ...sound,
		...(filters.length ? ["-vf", filters.join(",")] : []),
		// Constant frame rate: VFR phone footage otherwise drifts against audio on the timeline.
		"-fps_mode", "cfr", "-r", String(fps),
		// A key frame every half second: a seek decodes at most 15 frames (sources with one every 8 s lagged when
		// scrubbed; with one a second, a 4K HEVC copy sought in 75 ms (p50), with two 46 ms, for 2 % more file).
		"-g", gop,
		...colourFlags(p),
		"-movflags", "+faststart",
	];
	const encodes: string[][] = [];
	if (mac) {
		const hw = scale && !p.alpha;
		encodes.push(
			alpha
				? [...common(false), "-c:v", "hevc_videotoolbox", "-alpha_quality", "0.9", "-pix_fmt", "bgra", "-q:v", quality.vt, "-tag:v", "hvc1"]
				: [...common(hw), "-c:v", "hevc_videotoolbox", "-profile:v", "main10", "-pix_fmt", "p010le", "-q:v", quality.vt, "-allow_sw", "1", "-tag:v", "hvc1"],
		);
	}
	// Software: HEVC 10-bit when the source is deeper than 8 bits or HDR (an 8-bit copy of HLG bands); H.264 otherwise.
	if (isDeep(p) || !mac) {
		const colour = x265Colour(p);
		encodes.push([...common(false), "-c:v", "libx265", "-preset", "veryfast", "-crf", quality.crf, "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1", "-x265-params", `log-level=error${colour ? `:${colour}` : ""}`]);
	}
	if (!isDeep(p) || !mac) encodes.push([...common(false), "-c:v", "libx264", "-preset", "veryfast", "-crf", quality.crf, "-pix_fmt", "yuv420p"]);
	const label = remux ? "remux" : alpha ? "hevc+alpha" : "hevc main10";
	return { ext, mime, remux, encodes, label };
}

function wrote(dest: string): boolean {
	return fs.existsSync(dest) && fs.statSync(dest).size > 0;
}

/** A stream copy is kept only when it is the whole film: same picture codec, its length within two frames (or 0.25 s). */
async function remuxHolds(dest: string, source: SourceInfo, signal: AbortSignal): Promise<boolean> {
	if (!wrote(dest)) return false;
	try {
		const out = await probeMedia(dest, signal);
		const frame = 1 / (source.frameRate ?? 25);
		return out.codec === source.codec && out.audioTracks.length === source.audioTracks.length && Math.abs(out.duration - source.duration) <= Math.max(0.25, 2 * frame);
	} catch {
		return false;
	}
}

async function convertVideo(
	input: string,
	info: SourceInfo,
	dest: string,
	signal: AbortSignal,
	onProgress: (v: number) => void,
	use: keyof typeof VIDEO_QUALITY = "final",
	plan: VideoCopyPlan = videoCopyPlan(input, info, use, IS_MAC),
) {
	if (plan.remux) {
		const copied = await ffmpegWithProgress([...plan.remux, dest], info.duration, signal, onProgress);
		if (copied.ok && (await remuxHolds(dest, info, signal))) return;
		fs.rmSync(dest, { force: true });
	}
	let why = "";
	for (const args of plan.encodes) {
		const r = await ffmpegWithProgress([...args, dest], info.duration, signal, onProgress);
		if (r.ok && wrote(dest)) return;
		why = r.why;
		if (signal.aborted) break;
	}
	throw new StudioError(`Couldn't convert the video: ${why}`);
}

/** Video packets ffmpeg can read from the file (a cut-off file: up to and including the partial last one). */
async function readableVideoPackets(file: string, signal: AbortSignal): Promise<number> {
	const r = await run(
		findTool("ffprobe"),
		["-v", "quiet", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file],
		{ timeout: 120, signal },
	);
	return Number.parseInt(r.stdout.trim(), 10) || 0;
}

/**
 * A download or copy cut off midway: the picture is copied as it is (no re-encode, no quality loss) up to where the
 * data ends, minus the last packet, which the cut leaves partial (the Apple decoder fails on it and the frames before
 * it in display order came out black). Earlier packets never reference later ones, so dropping it is safe. Codecs MP4
 * can't hold are converted instead.
 */
async function repairVideo(input: string, info: SourceInfo, dest: string, signal: AbortSignal, onProgress: (v: number) => void) {
	const packets = await readableVideoPackets(input, signal);
	if (packets > 1 && info.codec && ["h264", "hevc", "av1"].includes(info.codec)) {
		const copied = await ffmpegWithProgress(
			[
				"-i", input,
				"-map", "0:v:0", "-map", "0:a:0?",
				"-c:v", "copy", "-frames:v", String(packets - 1), ...(info.codec === "hevc" ? ["-tag:v", "hvc1"] : []),
				"-c:a", "aac", "-b:a", "192k",
				"-movflags", "+faststart", dest,
			],
			info.duration,
			signal,
			onProgress,
		);
		if (copied.ok && fs.existsSync(dest) && fs.statSync(dest).size > 0) return;
	}
	await convertVideo(input, info, dest, signal, onProgress, "final", videoCopyPlan(input, info, "final", IS_MAC, { mp4: true }));
}

async function convertImage(input: string, dest: string, signal: AbortSignal) {
	// macOS sips reads HEIC/HEIF/RAW natively, ffmpeg is the fallback (e.g. AVIF on older systems).
	if (fs.existsSync("/usr/bin/sips")) {
		const r = await run("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "92", input, "--out", dest], { timeout: 120, signal });
		if (r.status === 0 && fs.existsSync(dest) && fs.statSync(dest).size > 0) return;
	}
	const r = await run(findTool("ffmpeg"), ["-y", "-hide_banner", "-loglevel", "error", "-i", input, "-frames:v", "1", "-q:v", "2", dest], {
		timeout: 120,
		signal,
	});
	if (r.status !== 0) throw new StudioError(`Couldn't convert the photo: ${reason(r)}`);
}

/** A sound file the page can't read: lossless (AIFF, ALAC, CAF PCM…) → 24-bit WAV, lossy → AAC; every channel kept. */
export function audioCopyPlan(input: string, p: Pick<SourceInfo, "audioTracks">): { ext: ".wav" | ".m4a"; mime: "audio/wav" | "audio/mp4"; args: string[] } {
	const first = p.audioTracks[0];
	if (first?.lossless) return { ext: ".wav", mime: "audio/wav", args: ["-i", input, "-map", "0:a:0", "-vn", "-c:a", "pcm_s24le"] };
	const rate = first && first.channels > 2 ? `${first.channels * 64}k` : "192k";
	return { ext: ".m4a", mime: "audio/mp4", args: ["-i", input, "-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", rate, "-movflags", "+faststart"] };
}

async function convertAudio(input: string, info: SourceInfo, dest: string, signal: AbortSignal, onProgress: (v: number) => void) {
	const r = await ffmpegWithProgress([...audioCopyPlan(input, info).args, dest], info.duration, signal, onProgress);
	if (!r.ok) throw new StudioError(`Couldn't convert the audio: ${r.why}`);
}

/** An MXF holding one essence (OP-Atom, Avid / P2 cameras): its picture and sound sit in separate files. */
export const OP_ATOM_REFUSAL =
	"This MXF holds only part of a camera clip (OP-Atom): its picture and sound are in separate files. Rewrap the clip as one MXF (OP1a) or MOV in the camera's software, then import it.";

function baseName(name: string): string {
	const ext = path.extname(name);
	return (ext ? name.slice(0, -ext.length) : name) || "media";
}

/** Converts an uploaded file in a background job; the source slot is removed when the job ends. */
export function startConvert(source: StoredFile, requested: ConvertKind | null): JobState {
	return startJob(
		"convert",
		[{ id: "convert", title: "Preparing the file for editing", timeout: 6 * 3600 }],
		async (job) => {
			try {
				return await job.step("convert", async (signal): Promise<ConvertResult> => {
					const ext = path.extname(source.name).toLowerCase();
					const stem = baseName(source.name);
					if (requested === "still") {
						const out = newFile(`${stem}.mp4`);
						// Even sides (H.264), at most 1080 px wide, 30 fps; no sound (the voice comes with the lipsync).
						const r = await ffmpegWithProgress(
							["-loop", "1", "-framerate", "30", "-i", source.path, "-t", String(STILL_SECONDS), "-vf", "scale='trunc(min(1080,iw)/2)*2':-2,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage", "-movflags", "+faststart", out.path],
							STILL_SECONDS,
							signal,
							(v) => job.progress("convert", v),
						);
						if (!r.ok) {
							removeFile(out.id);
							throw new StudioError(`That photo can't be made into a clip: ${r.why}`);
						}
						return { fileId: out.id, name: out.name, mime: "video/mp4" };
					}
					if (requested === "image" || IMAGE_EXT.has(ext)) {
						const out = newFile(`${stem}.jpg`);
						try {
							await convertImage(source.path, out.path, signal);
						} catch (error) {
							removeFile(out.id);
							throw error;
						}
						return { fileId: out.id, name: out.name, mime: "image/jpeg" };
					}
					const info = await inspect(source.path, signal);
					if (info.opAtom) throw new StudioError(OP_ATOM_REFUSAL);
					const progress = (value: number) => job.progress("convert", value);
					if (info.hasVideo && requested !== "audio") {
						const repair = requested === "repair";
						const plan = videoCopyPlan(source.path, info, requested === "editing" ? "editing" : "final", IS_MAC, { mp4: repair });
						const out = newFile(`${stem}${plan.ext}`);
						try {
							if (repair) await repairVideo(source.path, info, out.path, signal, progress);
							else await convertVideo(source.path, info, out.path, signal, progress, requested === "editing" ? "editing" : "final", plan);
						} catch (error) {
							removeFile(out.id);
							throw error;
						}
						return { fileId: out.id, name: out.name, mime: plan.mime, probe: info };
					}
					if (info.hasAudio) {
						const plan = audioCopyPlan(source.path, info);
						const out = newFile(`${stem}${plan.ext}`);
						try {
							await convertAudio(source.path, info, out.path, signal, progress);
						} catch (error) {
							removeFile(out.id);
							throw error;
						}
						return { fileId: out.id, name: out.name, mime: plan.mime, probe: info };
					}
					throw new StudioError("This file has no picture or sound the editor can use.");
				});
			} finally {
				removeFile(source.id);
			}
		},
	);
}

export function parseConvertKind(value: string | null): ConvertKind | null {
	return value === "video" || value === "image" || value === "audio" || value === "repair" || value === "still" || value === "editing" ? value : null;
}
