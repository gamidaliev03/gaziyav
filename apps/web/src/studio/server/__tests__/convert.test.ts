import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The app's own ffmpeg/ffprobe (Resources/bin of the packaged app). The packaged app uses only these (studio/server/tools.ts);
 * on a development machine the PATH may hold a Remotion build without the mxf / aiff demuxers, and then the checks on
 * those containers fail for the environment, not for the code. The app's own tools are used when they can be found —
 * STUDIO_BIN_DIR, or the built app beside the web app; without them the container checks are marked as skipped and the
 * reason is printed, so a run is never a mystery.
 */
const appBin = (): string => {
	if (process.env.STUDIO_BIN_DIR) return process.env.STUDIO_BIN_DIR;
	let dir = import.meta.dir;
	for (let i = 0; i < 8; i++) {
		const candidate = path.join(dir, "GaziyavShell-modal", "dist", "Gaziyav.app", "Contents", "Resources", "bin");
		if (fs.existsSync(path.join(candidate, "ffmpeg")) && fs.existsSync(path.join(candidate, "ffprobe"))) return candidate;
		dir = path.dirname(dir);
	}
	return "";
};
const ownBin = appBin();
const previousBin = process.env.STUDIO_BIN_DIR;
if (ownBin) process.env.STUDIO_BIN_DIR = ownBin;
afterAll(() => {
	if (previousBin === undefined) delete process.env.STUDIO_BIN_DIR;
	else process.env.STUDIO_BIN_DIR = previousBin;
});

// Real ffmpeg round-trips for the import proxy. Skipped when ffmpeg is missing.
const work = fs.mkdtempSync(path.join(os.tmpdir(), "convert-test-"));
process.env.STUDIO_DATA_DIR = work;

const { isCoverArt, startConvert, videoCopyPlan, canRemux, audioCopyPlan } = await import("../convert");
const { parseMediaProbe } = await import("@/media/probe");
const { getJob } = await import("../jobs");
const { newFile, getFile } = await import("../files");
const { findTool } = await import("../tools");

let ffmpeg: string | null = null;
let ffprobe: string | null = null;
try {
	ffmpeg = findTool("ffmpeg");
	ffprobe = findTool("ffprobe");
} catch {}
/** The app's own tools are in use: the checks on the mxf / aiff / prores-alpha containers can be made. */
const ownTools = !!ownBin;
if (!ownTools)
	console.log(
		`NOTE: the app's own ffmpeg/ffprobe were not found (STUDIO_BIN_DIR is unset and no built app beside the web app) — the checks on the mxf, aiff and prores-alpha containers are skipped: the tools on PATH (${ffmpeg}) are not the ones the packaged app uses. Run the suite with STUDIO_BIN_DIR=<the app's Resources/bin> to make them.`,
	);

function make(name: string, args: string[]): string {
	const slot = newFile(name);
	execFileSync(ffmpeg as string, ["-y", "-hide_banner", "-loglevel", "error", ...args, slot.path]);
	return slot.id;
}

async function convert(id: string, kind: "repair" | null = null) {
	const source = getFile(id);
	const started = startConvert(source, kind);
	for (;;) {
		const state = getJob(started.id);
		if (state && state.status !== "running") return state;
		await new Promise((r) => setTimeout(r, 100));
	}
}

function probe(file: string) {
	return JSON.parse(
		execFileSync(ffprobe as string, [
			"-v", "error", "-show_entries",
			"stream=codec_type,codec_name,pix_fmt,r_frame_rate,avg_frame_rate,duration,field_order,channels", "-of", "json", file,
		]).toString(),
	).streams as Array<Record<string, string>>;
}

function colour(file: string) {
	return JSON.parse(
		execFileSync(ffprobe as string, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt,color_primaries,color_transfer,color_space", "-of", "json", file]).toString(),
	).streams[0] as Record<string, string>;
}

/** Decoded picture frames (exact, -count_frames). */
function frames(file: string): number {
	return Number(execFileSync(ffprobe as string, ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", file]).toString().trim());
}

/** The picture's packet sizes: equal lists = a stream copy. */
function packets(file: string): number[] {
	return execFileSync(ffprobe as string, ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=size", "-of", "csv=p=0", file])
		.toString()
		.trim()
		.split("\n")
		.map(Number)
		.sort((a, b) => a - b);
}

/** HEVC with alpha: the alpha is a second layer (nuh_layer_id 1), which ffprobe's pixel format doesn't show. */
function alphaLayer(file: string): boolean {
	const r = spawnSync(ffmpeg as string, ["-hide_banner", "-i", file, "-map", "0:v:0", "-c", "copy", "-frames:v", "1", "-bsf:v", "trace_headers", "-f", "null", "-"]);
	return /nuh_layer_id\s+\d+\s+=\s+1/.test(r.stderr.toString());
}

describe("cover art", () => {
	test("attached pictures and single JPEG/PNG frames are cover art; a Motion-JPEG recording is not", () => {
		expect(isCoverArt({ codec_name: "mjpeg", disposition: { attached_pic: 1 } })).toBe(true);
		expect(isCoverArt({ codec_name: "png", nb_frames: "1" })).toBe(true);
		expect(isCoverArt({ codec_name: "mjpeg", nb_frames: "240", disposition: { attached_pic: 0 } })).toBe(false);
		expect(isCoverArt({ codec_name: "mjpeg", nb_frames: "N/A" })).toBe(false);
		expect(isCoverArt({ codec_name: "h264", nb_frames: "1" })).toBe(false);
	});
});

describe("copy plan (E5)", () => {
	const video = (v: Record<string, unknown>, format = "mov,mp4,m4a,3gp,3g2,mj2", audio: Array<Record<string, unknown>> = []) =>
		parseMediaProbe({ streams: [{ index: 0, codec_type: "video", r_frame_rate: "25/1", avg_frame_rate: "25/1", field_order: "progressive", ...v }, ...audio.map((a, i) => ({ index: i + 1, codec_type: "audio", channels: 2, ...a }))], format: { format_name: format, duration: "10" } });
	test("8K HEVC 10-bit: never an 8K copy — 1440 on the short side, decoded by the graphics chip, Main 10", () => {
		const p = video({ codec_name: "hevc", profile: "Main 10", width: 7680, height: 4320, pix_fmt: "yuv420p10le" });
		const plan = videoCopyPlan("in.mov", p, "final", true);
		const first = plan.encodes[0].join(" ");
		expect(plan.remux).toBeNull();
		expect(first).toContain("-hwaccel videotoolbox");
		expect(first).toContain(",1440,-2)':flags=lanczos");
		expect(first).toContain("hevc_videotoolbox -profile:v main10 -pix_fmt p010le");
		// a vertical 8K: the width is the short side
		expect(videoCopyPlan("in.mov", video({ codec_name: "hevc", profile: "Main 10", width: 4320, height: 7680, pix_fmt: "yuv420p10le" }), "final", true).encodes[0].join(" ")).toContain("'if(gte(iw,ih),-2,1440)'");
		// 4K keeps its size
		expect(videoCopyPlan("in.mov", video({ codec_name: "prores", profile: "HQ", width: 3840, height: 2160, pix_fmt: "yuv422p10le" }), "final", true).encodes[0].join(" ")).not.toContain("scale=");
	});
	test("remux only a foreign container around a stream the page decodes", () => {
		expect(canRemux(video({ codec_name: "h264", profile: "High", width: 1920, height: 1080, pix_fmt: "yuv420p" }, "matroska,webm"))).toBe(true);
		expect(canRemux(video({ codec_name: "h264", profile: "100", width: 1920, height: 1080, pix_fmt: "yuv420p" }, "matroska,webm"))).toBe(true);
		expect(canRemux(video({ codec_name: "hevc", profile: "Main 10", width: 3840, height: 2160, pix_fmt: "yuv420p10le" }, "mxf"))).toBe(true);
		expect(canRemux(video({ codec_name: "h264", profile: "High", width: 1920, height: 1080, pix_fmt: "yuv420p" }))).toBe(false); // MOV: the page refused the stream
		expect(canRemux(video({ codec_name: "h264", profile: "High", width: 1920, height: 1080, pix_fmt: "yuv420p", field_order: "tt" }, "mpegts"))).toBe(false);
		expect(canRemux(video({ codec_name: "h264", profile: "High 4:2:2", width: 1920, height: 1080, pix_fmt: "yuv422p10le" }, "mxf"))).toBe(false);
		expect(videoCopyPlan("in.mkv", video({ codec_name: "h264", profile: "High", width: 1920, height: 1080, pix_fmt: "yuv420p" }, "matroska,webm"), "editing", true).remux).toBeNull(); // an editing copy is for seeks: re-encoded
	});
	test("sound: lossless → 24-bit PCM in a .mov, AAC copied, other lossy → AAC; every track", () => {
		const p = video({ codec_name: "dnxhd", width: 1920, height: 1080, pix_fmt: "yuv422p" }, "mxf", [{ codec_name: "pcm_s24le" }, { codec_name: "aac" }, { codec_name: "ac3", channels: 6 }]);
		const plan = videoCopyPlan("in.mxf", p, "final", true);
		expect(plan.ext).toBe(".mov");
		const a = plan.encodes[0].join(" ");
		expect(a).toContain("-map 0:a? -c:a:0 pcm_s24le -c:a:1 copy -c:a:2 aac -b:a:2 384k");
		expect(a).not.toContain("-ac 2");
		expect(videoCopyPlan("in.mxf", p, "final", true, { mp4: true }).ext).toBe(".mp4");
		expect(audioCopyPlan("x.aiff", { audioTracks: [{ index: 0, codec: "pcm_s24be", channels: 2, layout: "stereo", sampleRate: 48000, bitDepth: 24, lossless: true }] }).ext).toBe(".wav");
	});
	test("colour tags travel with the copy; deinterlace only what is marked", () => {
		const hlg = video({ codec_name: "hevc", profile: "Main 10", width: 1920, height: 1080, pix_fmt: "yuv420p10le", color_primaries: "bt2020", color_transfer: "arib-std-b67", color_space: "bt2020nc", color_range: "tv" });
		const a = videoCopyPlan("in.mov", hlg, "final", true).encodes.map((e) => e.join(" "));
		expect(a[0]).toContain("-color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc -color_range tv");
		expect(a[1]).toContain("libx265"); // the software fallback of a deep source stays 10-bit
		expect(a.some((e) => e.includes("libx264"))).toBe(false);
		expect(a[0]).not.toContain("bwdif");
		const bff = video({ codec_name: "dvvideo", width: 720, height: 576, pix_fmt: "yuv420p", field_order: "bb" }, "dv");
		expect(videoCopyPlan("in.dv", bff, "final", true).encodes[0].join(" ")).toContain("bwdif=mode=send_frame:parity=bff:deint=all");
	});
});

describe.skipIf(!ffmpeg)("import proxy (ffmpeg)", () => {
	const lavfi = (spec: string) => ["-f", "lavfi", "-i", spec];
	// Engine plan E5: a copy is HEVC Main 10 (VideoToolbox on a Mac); software builds make H.264 from 8-bit sources.
	const mac = process.platform === "darwin";
	const cases: Array<[string, string, string[], { codec: string; pix?: string; sound?: string; mime: string }]> = [
		["iPhone HEVC 10-bit", "iphone.mov", [...lavfi("testsrc2=size=1080x1920:rate=30"), ...lavfi("sine=f=440"), "-t", "2", "-c:v", "libx265", "-x265-params", "log-level=0", "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1", "-c:a", "aac"], { codec: "hevc", pix: "yuv420p10le", sound: "aac", mime: "video/mp4" }],
		["ProRes 422", "prores.mov", [...lavfi("testsrc2=size=1280x720:rate=25"), ...lavfi("sine=f=330"), "-t", "2", "-c:v", "prores_ks", "-profile:v", "2", "-c:a", "pcm_s16le"], { codec: "hevc", pix: "yuv420p10le", sound: "pcm_s24le", mime: "video/quicktime" }],
		["VFR phone clip", "vfr.mp4", [...lavfi("testsrc2=size=640x360:rate=30"), "-t", "3", "-vf", "setpts='if(lt(N,30),PTS,PTS*1.7)'", "-fps_mode", "vfr", "-c:v", "libx264"], { codec: mac ? "hevc" : "h264", mime: "video/mp4" }],
	];

	for (const [label, name, args, want] of cases) {
		test(`${label} → ${want.codec} ${want.mime}, constant frame rate`, async () => {
			const state = await convert(make(name, args));
			expect(state.error).toBeUndefined();
			expect(state.status).toBe("done");
			const result = state.result as { fileId: string; mime: string; probe?: { codec: string } };
			expect(result.mime).toBe(want.mime);
			expect(result.probe?.codec).toBeTruthy();
			const streams = probe(getFile(result.fileId).path);
			const sound = streams.find((s) => s.codec_type === "audio");
			if (want.sound) expect(sound?.codec_name).toBe(want.sound);
			const video = streams.find((s) => s.codec_type === "video");
			expect(video?.codec_name).toBe(want.codec);
			if (want.pix && mac) expect(video?.pix_fmt).toBe(want.pix);
			const [rn, rd] = String(video?.r_frame_rate).split("/").map(Number);
			const [an, ad] = String(video?.avg_frame_rate).split("/").map(Number);
			expect(Math.abs(rn / rd - an / ad)).toBeLessThan(0.05);
		}, 120_000);
	}

	test("MKV with H.264 + Opus → remuxed (the picture is not re-encoded), Opus → AAC", async () => {
		const id = make("clip.mkv", [...lavfi("testsrc2=size=640x360:rate=24"), ...lavfi("sine=f=550"), "-t", "2", "-c:v", "libx264", "-c:a", "libopus"]);
		const before = packets(getFile(id).path);
		const state = await convert(id);
		expect(state.status).toBe("done");
		const result = state.result as { fileId: string; mime: string };
		expect(result.mime).toBe("video/mp4");
		const out = getFile(result.fileId).path;
		const streams = probe(out);
		expect(streams.find((s) => s.codec_type === "video")?.codec_name).toBe("h264");
		expect(streams.find((s) => s.codec_type === "audio")?.codec_name).toBe("aac");
		// a stream copy: the same packets, byte for byte in size
		expect(packets(out)).toEqual(before);
	}, 60_000);

	test("AVCHD progressive (.mts, H.264 + AC-3) → remuxed, every frame kept", async () => {
		const state = await convert(make("prog.mts", [...lavfi("testsrc2=size=1280x720:rate=25"), ...lavfi("sine=f=440:sample_rate=48000"), "-t", "2", "-c:v", "libx264", "-c:a", "ac3", "-f", "mpegts"]));
		expect(state.status).toBe("done");
		const out = getFile((state.result as { fileId: string }).fileId).path;
		const video = probe(out).find((s) => s.codec_type === "video");
		expect(video?.codec_name).toBe("h264");
		expect(frames(out)).toBe(50);
	}, 60_000);

	test("AVCHD interlaced (1080i, top field first) → deinterlaced copy, progressive, same frame count", async () => {
		const state = await convert(make("int.mts", [...lavfi("testsrc2=size=1920x1080:rate=50"), ...lavfi("sine=f=440:sample_rate=48000"), "-t", "2", "-vf", "interlace", "-c:v", "libx264", "-flags", "+ildct+ilme", "-x264opts", "tff=1", "-c:a", "ac3", "-f", "mpegts"]));
		expect(state.status).toBe("done");
		const out = getFile((state.result as { fileId: string }).fileId).path;
		const video = probe(out).find((s) => s.codec_type === "video");
		expect(video?.field_order).toBe("progressive");
		expect(video?.codec_name).toBe(mac ? "hevc" : "h264");
		expect(frames(out)).toBe(50);
	}, 120_000);

	test.skipIf(!ownTools)("DNxHR in MXF with two 24-bit tracks → 10-bit copy, both tracks kept as 24-bit PCM", async () => {
		const state = await convert(
			make("cam.mxf", [...lavfi("testsrc2=size=1280x720:rate=25"), ...lavfi("sine=f=440:sample_rate=48000"), ...lavfi("sine=f=880:sample_rate=48000"), "-t", "2", "-map", "0", "-map", "1", "-map", "2", "-c:v", "dnxhd", "-profile:v", "dnxhr_hq", "-pix_fmt", "yuv422p", "-c:a", "pcm_s24le"]),
		);
		expect(state.error).toBeUndefined();
		const result = state.result as { fileId: string; mime: string };
		expect(result.mime).toBe("video/quicktime");
		const streams = probe(getFile(result.fileId).path);
		const sound = streams.filter((s) => s.codec_type === "audio");
		expect(sound.map((s) => s.codec_name)).toEqual(["pcm_s24le", "pcm_s24le"]);
		if (mac) expect(streams.find((s) => s.codec_type === "video")?.pix_fmt).toBe("yuv420p10le");
	}, 120_000);

	test.skipIf(!ownTools)("an OP-Atom MXF (picture only, sound in other files) is refused with words", async () => {
		const state = await convert(make("atom.mxf", [...lavfi("testsrc2=size=1280x720:rate=25"), "-t", "1", "-c:v", "dnxhd", "-profile:v", "dnxhr_hq", "-pix_fmt", "yuv422p", "-f", "mxf_opatom"]));
		expect(state.status).toBe("failed");
		expect(state.error).toContain("OP-Atom");
	}, 60_000);

	test.skipIf(!mac || !ownTools)("ProRes 4444 with alpha → HEVC with its alpha layer, timecode carried", async () => {
		const state = await convert(make("alpha.mov", [...lavfi("testsrc2=size=1280x720:rate=25"), ...lavfi("sine=f=440"), "-t", "2", "-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le", "-timecode", "01:00:00:00", "-c:a", "pcm_s24le"]));
		expect(state.error).toBeUndefined();
		const result = state.result as { fileId: string; mime: string; probe: { alpha: boolean; timecodeStart: string } };
		expect(result.probe.alpha).toBe(true);
		expect(result.probe.timecodeStart).toBe("01:00:00:00");
		const out = getFile(result.fileId).path;
		expect(probe(out).find((s) => s.codec_type === "video")?.codec_name).toBe("hevc");
		expect(alphaLayer(out)).toBe(true);
		expect(execFileSync(ffprobe as string, ["-v", "error", "-show_entries", "stream_tags=timecode", "-of", "csv=p=0", out]).toString()).toContain("01:00:00:00");
	}, 120_000);

	test("HLG HEVC 10-bit → the copy is 10-bit and keeps BT.2020 / HLG tags (no 8-bit HLG)", async () => {
		const state = await convert(
			make("hlg.mov", [...lavfi("testsrc2=size=1280x720:rate=30"), "-t", "1", "-c:v", "libx265", "-pix_fmt", "yuv420p10le", "-x265-params", "log-level=0:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc", "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc", "-tag:v", "hvc1"]),
		);
		expect(state.error).toBeUndefined();
		const out = getFile((state.result as { fileId: string }).fileId).path;
		const v = colour(out);
		expect(v.codec_name).toBe("hevc");
		expect(v.pix_fmt).toBe("yuv420p10le");
		expect(v.color_primaries).toBe("bt2020");
		expect(v.color_transfer).toBe("arib-std-b67");
		expect(v.color_space).toBe("bt2020nc");
	}, 120_000);

	test("MKV with 5.1 FLAC → remuxed picture, 6-channel 24-bit PCM in a .mov", async () => {
		const state = await convert(make("surround.mkv", [...lavfi("testsrc2=size=640x360:rate=25"), ...lavfi("sine=f=440:sample_rate=48000"), "-t", "2", "-c:v", "libx264", "-af", "pan=5.1|c0=c0|c1=c0|c2=c0|c3=c0|c4=c0|c5=c0", "-c:a", "flac", "-sample_fmt", "s32"]));
		expect(state.error).toBeUndefined();
		const result = state.result as { fileId: string; mime: string };
		expect(result.mime).toBe("video/quicktime");
		const streams = probe(getFile(result.fileId).path);
		expect(streams.find((s) => s.codec_type === "video")?.codec_name).toBe("h264");
		const sound = streams.find((s) => s.codec_type === "audio");
		expect(sound?.codec_name).toBe("pcm_s24le");
		expect(Number(sound?.channels)).toBe(6);
	}, 60_000);

	test.skipIf(!ownTools)("AIFF 24-bit → 24-bit WAV, never AAC", async () => {
		const state = await convert(make("take.aiff", [...lavfi("sine=f=440:sample_rate=48000"), "-t", "2", "-c:a", "pcm_s24be"]));
		expect(state.error).toBeUndefined();
		const result = state.result as { fileId: string; mime: string };
		expect(result.mime).toBe("audio/wav");
		expect(probe(getFile(result.fileId).path)[0]?.codec_name).toBe("pcm_s24le");
	}, 60_000);

	test("camera Motion-JPEG .mov stays a video (was taken for cover art and imported as sound)", async () => {
		const state = await convert(make("camera.mov", [...lavfi("testsrc2=size=640x360:rate=30"), ...lavfi("sine=f=440"), "-t", "2", "-c:v", "mjpeg", "-c:a", "pcm_s16le"]));
		expect(state.status).toBe("done");
		const result = state.result as { fileId: string; mime: string };
		expect(result.mime).toBe("video/quicktime");
		expect(probe(getFile(result.fileId).path).find((s) => s.codec_type === "video")?.codec_name).toBe(process.platform === "darwin" ? "hevc" : "h264");
		expect(probe(getFile(result.fileId).path).find((s) => s.codec_type === "audio")?.codec_name).toBe("pcm_s24le");
	}, 60_000);

	test("cover art in an MP3 is still not a video", async () => {
		const cover = make("cover.png", [...lavfi("testsrc2=size=300x300"), "-frames:v", "1"]);
		const mp3 = make("song.mp3", [...lavfi("sine=f=440"), "-i", getFile(cover).path, "-t", "2", "-map", "0:a", "-map", "1:v", "-c:a", "libmp3lame", "-c:v", "png", "-disposition:v", "attached_pic"]);
		const state = await convert(mp3);
		expect(state.status).toBe("done");
		expect((state.result as { mime: string }).mime).toBe("audio/mp4");
	}, 60_000);

	test("repair: a web MP4 cut off midway is copied up to where its data ends, no re-encode", async () => {
		const whole = make("whole.mp4", [...lavfi("testsrc2=size=640x360:rate=30"), ...lavfi("sine=f=440"), "-t", "4", "-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart"]);
		const bytes = fs.readFileSync(getFile(whole).path);
		const cut = newFile("cut.mp4");
		fs.writeFileSync(cut.path, bytes.subarray(0, Math.floor(bytes.length * 0.5)));
		const state = await convert(cut.id, "repair");
		expect(state.status).toBe("done");
		const result = state.result as { fileId: string; mime: string };
		const video = probe(getFile(result.fileId).path).find((s) => s.codec_type === "video");
		expect(video?.codec_name).toBe("h264");
		expect(Number(video?.duration)).toBeGreaterThan(0.5);
		expect(Number(video?.duration)).toBeLessThan(3.5);
	}, 60_000);

	test("Opus voice → AAC M4A", async () => {
		const state = await convert(make("voice.opus", [...lavfi("sine=f=660"), "-t", "2", "-c:a", "libopus"]));
		expect(state.status).toBe("done");
		const result = state.result as { fileId: string; mime: string };
		expect(result.mime).toBe("audio/mp4");
		expect(probe(getFile(result.fileId).path)[0]?.codec_name).toBe("aac");
	}, 60_000);

	test.skipIf(!fs.existsSync("/usr/bin/sips"))("HEIC photo → JPEG", async () => {
		const png = make("frame.png", [...lavfi("testsrc2=size=800x600"), "-frames:v", "1"]);
		const heic = newFile("photo.heic");
		execFileSync("/usr/bin/sips", ["-s", "format", "heic", getFile(png).path, "--out", heic.path]);
		const state = await convert(heic.id);
		expect(state.status).toBe("done");
		const result = state.result as { fileId: string; mime: string };
		expect(result.mime).toBe("image/jpeg");
		expect(probe(getFile(result.fileId).path)[0]?.codec_name).toBe("mjpeg");
	}, 60_000);

	test("garbage file → clear error, no crash", async () => {
		const slot = newFile("broken.mov");
		fs.writeFileSync(slot.path, "not a video");
		const state = await convert(slot.id);
		expect(state.status).toBe("failed");
		expect(state.error).toContain("can't be read");
	}, 60_000);
});
