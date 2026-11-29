// One probe of a media file at import (engine plan E5): what the picture and the sound really are — codec, bit depth,
// chroma, colour tags (ffprobe reads both QuickTime `colr` kinds, nclc and nclx, which mediabunny does not), HDR,
// interlace, timecode, every sound track. The parser is pure (shared by the local server and the page); ffprobe runs on
// the server (studio/server/media.ts probeMedia), the page asks it with probeMedia(file) below.

import { engineImportOn } from "./import-engine";

/** ffprobe's names (bt709, bt2020, arib-std-b67, smpte2084, bt2020nc, tv / pc …); null when the file says nothing. */
export type ColourName = string | null;

export interface MediaAudioTrack {
	/** The stream's index in the file (ffmpeg's `0:<index>`). */
	index: number;
	codec: string;
	channels: number;
	/** ffprobe's layout name ("stereo", "5.1(side)", "mono" …), null when not given. */
	layout: string | null;
	sampleRate: number;
	/** Bits per sample of uncompressed / lossless sound (24 for pcm_s24le), null for lossy codecs. */
	bitDepth: number | null;
	/** PCM, FLAC, ALAC, WavPack…: a copy must keep it uncompressed. */
	lossless: boolean;
}

export interface MediaProbe {
	/** ffprobe container names ("mov,mp4,m4a,3gp,3g2,mj2", "mxf", "mpegts" …). */
	container: string;
	duration: number;
	hasVideo: boolean;
	hasAudio: boolean;
	/** ffprobe codec name of the first real picture stream (not cover art): h264, hevc, prores, dnxhd, av1 … */
	codec: string | null;
	/** "High", "Main 10", "4444", "DNXHR HQ" … */
	profile: string | null;
	/** Display size (rotation applied). */
	width: number;
	height: number;
	rotation: number;
	frameRate: number | null;
	vfr: boolean;
	bitDepth: number | null;
	chroma: "420" | "422" | "444" | "400" | null;
	alpha: boolean;
	pixelFormat: string | null;
	primaries: ColourName;
	transfer: ColourName;
	matrix: ColourName;
	range: "tv" | "pc" | null;
	/** "dv84": Dolby Vision 8.4 (an HLG base, iPhone); "dv": any other Dolby Vision profile (5 has no standard base). */
	hdr: "hlg" | "pq" | "dv84" | "dv" | null;
	fieldOrder: "progressive" | "tff" | "bff" | null;
	/** "HH:MM:SS:FF" (or ";" for drop frame) of the first frame, from the picture's own tag, a tmcd track or the file. */
	timecodeStart: string | null;
	audioTracks: MediaAudioTrack[];
	/** The camera, from the QuickTime keys (narrows the Log guess, engine-colour §3.3). */
	make: string | null;
	model: string | null;
	/** An MXF that holds one essence only (OP-Atom): its picture and sound are in separate files. */
	opAtom: boolean;
	/** The page's VideoDecoder answer with prefer-hardware (filled in the page; the server leaves it null). */
	hardwareDecode: boolean | null;
}

type Json = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number => {
	const n = Number(v);
	return Number.isFinite(n) ? n : 0;
};
const known = (v: unknown): string | null => {
	const s = str(v);
	return s && s !== "unknown" && s !== "reserved" && s !== "unspecified" ? s : null;
};

function parseRate(value: unknown): number | null {
	if (typeof value !== "string") return null;
	const [n, d] = value.split("/").map(Number);
	const rate = d ? n / d : n;
	return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** Cover art inside sound files shows up as a picture stream: an attached picture, or a single JPEG / PNG frame. */
export function isCoverArtStream(stream: Json): boolean {
	const disposition = stream.disposition as Json | undefined;
	if (Number(disposition?.attached_pic) === 1) return true;
	const frames = Number(stream.nb_frames);
	return ["mjpeg", "png", "bmp"].includes(String(stream.codec_name)) && Number.isFinite(frames) && frames <= 1;
}

/** Bits per component of an ffmpeg pixel format (yuv420p10le → 10, p010le → 10, nv12 → 8), null when it can't tell. */
export function pixelBits(pixFmt: string | null): number | null {
	if (!pixFmt) return null;
	const p = /^p(\d{3})(le|be)?$/.exec(pixFmt); // p010 p016 p210 p216 p410 p416
	if (p) return Number(p[1].slice(1));
	const m = /(\d{1,2})(le|be)$/.exec(pixFmt);
	if (m && !/^(rgb|bgr)(4|8|24|32|48|64)/.test(pixFmt)) return Number(m[1]);
	if (/^(rgb48|bgr48|rgba64|bgra64)/.test(pixFmt)) return 16;
	if (/^(yuvj?a?4\d\dp|nv1[26]|nv2[14]|nv42|uyvy422|yuyv422|rgba|bgra|argb|abgr|rgb24|bgr24|rgb0|bgr0|0rgb|0bgr|gray|gbrp|gbrap|ya8)$/.test(pixFmt)) return 8;
	return null;
}

export function pixelChroma(pixFmt: string | null): MediaProbe["chroma"] {
	if (!pixFmt) return null;
	if (/^(yuvj?a?420p|nv12|nv21|p01[02]|p016)/.test(pixFmt)) return "420";
	if (/^(yuvj?a?422p|nv16|nv20|p21[02]|p216|uyvy422|yuyv422|y210|v210)/.test(pixFmt)) return "422";
	if (/^(yuvj?a?444p|nv24|nv42|p41[02]|p416|gbr|rgb|bgr|argb|abgr|0rgb|0bgr|x2rgb|x2bgr|ayuv|vuya|xv3)/.test(pixFmt)) return "444";
	if (/^(gray|ya)/.test(pixFmt)) return "400";
	return null;
}

export function pixelAlpha(pixFmt: string | null): boolean {
	return !!pixFmt && /^(yuva|rgba|bgra|argb|abgr|gbrap|ya\d|ayuv|vuya|rgbaf|rgba64|bgra64)/.test(pixFmt);
}

function fieldOrderOf(v: unknown): MediaProbe["fieldOrder"] {
	switch (v) {
		case "progressive":
			return "progressive";
		case "tt":
		case "tb":
			return "tff";
		case "bb":
		case "bt":
			return "bff";
		default:
			return null;
	}
}

const LOSSLESS_AUDIO = /^(pcm_|flac$|alac$|wavpack$|tta$|mlp$|truehd$|ape$|s302m$)/;
const LAYOUT_CHANNELS: Record<string, number> = { mono: 1, stereo: 2 };

function audioTrack(s: Json): MediaAudioTrack {
	const codec = String(s.codec_name ?? "");
	const lossless = LOSSLESS_AUDIO.test(codec);
	const layout = str(s.channel_layout);
	const pcmBits = /^pcm_[suf](\d+)/.exec(codec);
	return {
		index: num(s.index),
		codec,
		channels: num(s.channels) || (layout ? (LAYOUT_CHANNELS[layout] ?? 0) : 0),
		layout,
		sampleRate: num(s.sample_rate),
		bitDepth: lossless ? num(s.bits_per_raw_sample) || (pcmBits ? Number(pcmBits[1]) : 0) || null : null,
		lossless,
	};
}

function sideData(s: Json | undefined): Json[] {
	const list = s?.side_data_list;
	return Array.isArray(list) ? (list as Json[]) : [];
}

function hdrOf(transfer: string | null, video: Json | undefined): MediaProbe["hdr"] {
	const dovi = sideData(video).find((d) => /dovi|dolby vision/i.test(String(d.side_data_type ?? "")));
	if (dovi) {
		// Profile 8 with compatibility 4 = an HLG base layer (every iPhone since 12); 8.1 has an HDR10 base.
		const profile = num(dovi.dv_profile);
		const compat = num(dovi.dv_bl_signal_compatibility_id);
		if (profile === 8 && compat === 4) return "dv84";
		if (profile === 8 && compat === 1) return "pq";
		if (profile === 8 && compat === 2) return null; // an SDR base
		return "dv";
	}
	if (transfer === "arib-std-b67") return "hlg";
	if (transfer === "smpte2084") return "pq";
	return null;
}

const TIMECODE = /^\d{2}:\d{2}:\d{2}[:;.]\d{2,3}$/;

/** The parsed answer of `ffprobe -show_streams -show_format -of json` (MXF's OP-Atom UL: …0d010201.10…). */
export function parseMediaProbe(json: Json): MediaProbe {
	const streams = (Array.isArray(json.streams) ? json.streams : []) as Json[];
	const format = (json.format ?? {}) as Json;
	const formatTags = (format.tags ?? {}) as Json;
	const video = streams.find((s) => s.codec_type === "video" && !isCoverArtStream(s));
	const audio = streams.filter((s) => s.codec_type === "audio");
	const tags = (video?.tags ?? {}) as Json;
	const pixFmt = str(video?.pix_fmt);
	const raw = num(video?.bits_per_raw_sample);
	const rotationTag = num(tags.rotate);
	const rotationSide = num(sideData(video).find((d) => d.rotation != null)?.rotation);
	const rotation = ((Math.round(Math.abs(rotationTag || rotationSide)) % 360) + 360) % 360;
	let width = num(video?.width);
	let height = num(video?.height);
	if (rotation === 90 || rotation === 270) [width, height] = [height, width];
	const real = parseRate(video?.r_frame_rate);
	const avg = parseRate(video?.avg_frame_rate);
	const transfer = known(video?.color_transfer);
	const range = known(video?.color_range);
	const timecode = [tags.timecode, ...streams.filter((s) => s.codec_type === "data").map((s) => (s.tags as Json | undefined)?.timecode), formatTags.timecode]
		.map((v) => str(v))
		.find((v): v is string => !!v && TIMECODE.test(v));
	const op = str(formatTags.operational_pattern_ul) ?? "";
	return {
		container: String(format.format_name ?? ""),
		duration: num(format.duration) || num(video?.duration) || num(audio[0]?.duration),
		hasVideo: !!video,
		hasAudio: audio.length > 0,
		codec: video ? str(video.codec_name) : null,
		profile: known(video?.profile),
		width,
		height,
		rotation,
		frameRate: avg ?? real,
		vfr: !!(real && avg && Math.abs(real - avg) / real > 0.01),
		bitDepth: pixelBits(pixFmt) ?? (raw > 0 ? raw : null),
		chroma: pixelChroma(pixFmt),
		alpha: pixelAlpha(pixFmt),
		pixelFormat: pixFmt,
		primaries: known(video?.color_primaries),
		transfer,
		matrix: known(video?.color_space),
		range: range === "tv" || range === "pc" ? range : null,
		hdr: video ? hdrOf(transfer, video) : null,
		fieldOrder: video ? fieldOrderOf(video.field_order) : null,
		timecodeStart: timecode ?? null,
		audioTracks: audio.map(audioTrack),
		make: str(formatTags["com.apple.quicktime.make"]) ?? str(formatTags.make),
		model: str(formatTags["com.apple.quicktime.model"]) ?? str(formatTags.model),
		opAtom: /^mxf/.test(String(format.format_name ?? "")) && /^[0-9a-f]{8}\.[0-9a-f]{8}\.0d010201\.10/i.test(op),
		hardwareDecode: null,
	};
}

/** Interlaced by its own mark (never guessed): only such material is deinterlaced. */
export function isInterlaced(p: Pick<MediaProbe, "fieldOrder">): boolean {
	return p.fieldOrder === "tff" || p.fieldOrder === "bff";
}

/** More than 8 bits, or an HDR / wide transfer: a copy must stay 10-bit (an 8-bit copy of HLG bands and lies). */
export function isDeep(p: Pick<MediaProbe, "bitDepth" | "hdr" | "transfer">): boolean {
	return (p.bitDepth ?? 8) > 8 || p.hdr !== null || p.transfer === "arib-std-b67" || p.transfer === "smpte2084";
}

/**
 * The page's probe: the local server runs ffprobe on the file where it is on this Mac (the same check as an upload by
 * place: that path, that size and date). Null in the browser edition, for a file without a place, or when the server
 * can't answer — callers fall back to what mediabunny read.
 */
export async function probeMedia(file: File, options: { hardwareDecode?: boolean | null; signal?: AbortSignal } = {}): Promise<MediaProbe | null> {
	// part of the new import path: with its switch off nothing is probed (as in 1.0.73)
	if (!(await engineImportOn())) return null;
	const place = await placeOf(file);
	if (!place) return null;
	try {
		const res = await fetch("/api/studio/probe-path", {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-Studio": "1" },
			body: JSON.stringify({ path: place, size: file.size, lastModified: file.lastModified }),
			signal: options.signal,
		});
		if (!res.ok) return null;
		const data = (await res.json().catch(() => null)) as { probe?: MediaProbe } | null;
		if (!data?.probe) return null;
		return { ...data.probe, hardwareDecode: options.hardwareDecode ?? data.probe.hardwareDecode ?? null };
	} catch {
		return null;
	}
}

async function placeOf(file: File): Promise<string> {
	try {
		const { pathOnDisk } = await import("@/studio/client/api");
		return pathOnDisk(file);
	} catch {
		return "";
	}
}
