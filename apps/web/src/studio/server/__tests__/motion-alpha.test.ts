import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { IS_MAC } from "@/platform/os";
import { getFile, newFile } from "../files";
import { getJob } from "../jobs";
import { startMotionRender, type MotionRenderResult } from "../motion";
import { findTool } from "../tools";

const previousDataDir = process.env.STUDIO_DATA_DIR;
const scratch = mkdtempSync(path.join(os.tmpdir(), "gaziyav-motion-alpha-"));
let ffmpeg: string | undefined;
let ffprobe: string | undefined;
try {
	ffmpeg = findTool("ffmpeg");
	ffprobe = findTool("ffprobe");
} catch {}
const filters = ffmpeg ? spawnSync(ffmpeg, ["-hide_banner", "-filters"], { encoding: "utf8" }).stdout : "";
const encoders = ffmpeg ? spawnSync(ffmpeg, ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout : "";
const hevcDecoder = ffmpeg && IS_MAC ? spawnSync(ffmpeg, ["-hide_banner", "-h", "decoder=hevc"], { encoding: "utf8" }).stdout : "";
const hasTools = !!ffmpeg && !!ffprobe && /\bvidstabtransform\b/.test(filters)
	&& /\bprores_ks\b/.test(encoders) && (IS_MAC ? /\bhevc_videotoolbox\b/.test(encoders) && /\bview_ids\b/.test(hevcDecoder) : /\blibvpx-vp9\b/.test(encoders));

beforeAll(() => { process.env.STUDIO_DATA_DIR = scratch; });
afterAll(() => {
	if (previousDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
	else process.env.STUDIO_DATA_DIR = previousDataDir;
	rmSync(scratch, { force: true, recursive: true });
});

const ff = (args: string[]) => execFileSync(ffmpeg!, ["-y", "-hide_banner", "-v", "error", ...args], { maxBuffer: 8 * 1024 * 1024 });
const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

async function render(fileId: string, op: "reverse" | "stabilize", start = 0, end = 2) {
	const job = startMotionRender({ fileId, op, start, end });
	while (getJob(job.id)?.status === "running") await Bun.sleep(30);
	const done = getJob(job.id);
	if (done?.status !== "done") throw new Error(done?.error ?? "Motion render did not complete.");
	const result = done.result as MotionRenderResult;
	return { id: result.fileId, path: getFile(result.fileId).path, mime: result.mime };
}

function alphaFrames(file: string, mime: string) {
	const rgba = ff([...(mime === "video/webm" ? ["-c:v", "libvpx-vp9"] : []), "-i", file, "-an", "-vf", "alphaextract,format=gray", "-f", "rawvideo", "-"]);
	const pixels = 160 * 120;
	const frames: number[] = [];
	for (let offset = 0; offset + pixels <= rgba.length; offset += pixels) {
		let sum = 0;
		for (let i = 0; i < pixels; i++) sum += rgba[offset + i];
		frames.push(sum / pixels);
	}
	return frames;
}

function soundStreams(file: string) {
	return execFileSync(ffprobe!, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type", "-of", "csv=p=0", file]).toString().trim();
}

test.skipIf(!hasTools)("real Stabilize and Reverse preserve alpha pixels, clip length, sound and original bytes", async () => {
	const original = newFile("cutout.mov");
	ff(["-f", "lavfi", "-i", "testsrc2=size=160x120:rate=12:duration=2", "-f", "lavfi", "-i", "sine=frequency=400:duration=2",
		"-vf", "format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(X,40+3*N),0,255)'",
		"-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le", "-c:a", "aac", original.path]);
	const source = IS_MAC ? newFile("remove-background.mov") : original;
	if (IS_MAC) {
		// The format made by Remove Background. ffprobe advertises yuv420p even though the second HEVC layer carries alpha.
		ff(["-i", original.path, "-c:v", "hevc_videotoolbox", "-alpha_quality", "1", "-pix_fmt", "bgra", "-q:v", "80", "-tag:v", "hvc1", "-c:a", "copy", source.path]);
	}
	const before = hash(source.path);
	const sourceAlpha = alphaFrames(source.path, "video/quicktime");
	expect(sourceAlpha.length).toBe(24);
	expect(sourceAlpha[0]).toBeGreaterThan(sourceAlpha.at(-1)! + 80);

	const stable = await render(source.id, "stabilize");
	const reversed = await render(source.id, "reverse", 0.25, 1.75);
	const mime = IS_MAC ? "video/quicktime" : "video/webm";
	expect(stable.mime).toBe(mime);
	expect(reversed.mime).toBe(mime);
	expect(soundStreams(stable.path)).toBe("audio");
	expect(soundStreams(reversed.path)).toBe("audio");

	const stableAlpha = alphaFrames(stable.path, mime);
	expect(stableAlpha.length).toBe(sourceAlpha.length);
	expect(stableAlpha.every((mean) => mean > 15 && mean < 245)).toBe(true);
	expect(stableAlpha[0]).toBeGreaterThan(stableAlpha.at(-1)! + 55);
	const cropped = await render(source.id, "stabilize", 0.25, 1.75);
	const croppedAlpha = alphaFrames(cropped.path, mime);
	expect(croppedAlpha.length).toBe(18);
	expect(croppedAlpha.every((mean) => mean > 15 && mean < 245)).toBe(true);

	const reverseAlpha = alphaFrames(reversed.path, mime);
	const expected = sourceAlpha.slice(3, 21).reverse();
	expect(reverseAlpha.length).toBe(expected.length);
	expect(Math.max(...reverseAlpha.map((mean, index) => Math.abs(mean - expected[index])))).toBeLessThan(4);
	expect(hash(source.path)).toBe(before);

	// A new motion render can consume its own transparent output, including a VP9 alpha plane on non-Mac systems.
	const reprocessed = await render(stable.id, "reverse");
	expect(alphaFrames(reprocessed.path, mime).every((mean) => mean > 15 && mean < 245)).toBe(true);
	if (/\blibvpx-vp9\b/.test(encoders)) {
		const webm = newFile("web-cutout.webm");
		ff(["-i", original.path, "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "20", "-c:a", "libopus", webm.path]);
		const webOutput = await render(webm.id, "stabilize");
		expect(alphaFrames(webOutput.path, mime).every((mean) => mean > 15 && mean < 245)).toBe(true);
	}
}, 120_000);

test.skipIf(!hasTools)("opaque inputs still use the MP4 path with their sound", async () => {
	const source = newFile("opaque.mp4");
	ff(["-f", "lavfi", "-i", "testsrc2=size=160x120:rate=12:duration=2", "-f", "lavfi", "-i", "sine=frequency=400:duration=2",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", source.path]);
	for (const op of ["stabilize", "reverse"] as const) {
		const out = await render(source.id, op);
		expect(out.mime).toBe("video/mp4");
		expect(soundStreams(out.path)).toBe("audio");
	}
}, 120_000);
