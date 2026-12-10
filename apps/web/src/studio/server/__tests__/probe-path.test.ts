import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The page's probe of a file on this Mac (POST /api/studio/probe-path → probeByPlace, engine plan E5): read where the
// file is, only when its path, size and date are the editor's file; a MOV and an MXF made here by ffmpeg.
const prevDataDir = process.env.STUDIO_DATA_DIR;
const work = fs.mkdtempSync(path.join(os.tmpdir(), "probe-path-"));
const dataDir = path.join(work, "studio-data");
const cameraDir = path.join(work, "camera");
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(cameraDir, { recursive: true });
process.env.STUDIO_DATA_DIR = dataDir;
const { probeByPlace } = await import("../media");
const { findTool } = await import("../tools");

afterAll(() => {
	if (prevDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
	else process.env.STUDIO_DATA_DIR = prevDataDir;
	fs.rmSync(work, { recursive: true, force: true });
});

let ffmpeg: string | null = null;
try {
	ffmpeg = findTool("ffmpeg");
} catch {}

const make = (name: string, args: string[]) => {
	const file = path.join(cameraDir, name);
	execFileSync(ffmpeg as string, ["-y", "-v", "error", ...args, file]);
	return file;
};
const place = (file: string) => {
	const st = fs.statSync(file);
	return { path: file, size: st.size, lastModified: Math.round(st.mtimeMs) };
};

describe.skipIf(!ffmpeg)("probe by place", () => {
	test("a ProRes MOV: its codec, size, frame rate and sound", async () => {
		const mov = make("cam.mov", ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25", "-f", "lavfi", "-i", "sine=f=440:sample_rate=48000", "-t", "1", "-c:v", "prores_ks", "-c:a", "pcm_s16le"]);
		const { probe } = await probeByPlace(place(mov));
		expect(probe.codec).toBe("prores");
		expect([probe.width, probe.height]).toEqual([640, 360]);
		expect(Math.round(probe.frameRate ?? 0)).toBe(25);
		expect(probe.audioTracks.length).toBe(1);
	}, 60_000);

	// (an old ffmpeg — the Homebrew 6 on this Mac — can't read back the MXF it writes; the app's own 9 can: run with
	// STUDIO_BIN_DIR=<app>/Contents/Resources/bin, as convert.test.ts)
	const major = Number(/ffmpeg version n?(\d+)/.exec(ffmpeg ? execFileSync(ffmpeg, ["-version"], { encoding: "utf8" }) : "")?.[1] ?? 0);
	const dnxhr = major >= 7;
	test.skipIf(!dnxhr)("an MXF (DNxHR) is read too", async () => {
		const mxf = make("cam.mxf", ["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25", "-t", "1", "-c:v", "dnxhd", "-profile:v", "dnxhr_sq", "-pix_fmt", "yuv422p"]);
		const { probe } = await probeByPlace(place(mxf));
		expect(probe.codec).toBe("dnxhd");
		expect(probe.container).toContain("mxf");
	}, 60_000);

	test("not the editor's file (another size or date): refused, nothing read", async () => {
		const mov = path.join(cameraDir, "cam.mov");
		const where = place(mov);
		await expect(probeByPlace({ ...where, size: where.size + 1 })).rejects.toThrow("Not the file the editor has");
		await expect(probeByPlace({ ...where, lastModified: where.lastModified - 60_000 })).rejects.toThrow("Not the file the editor has");
		await expect(probeByPlace({ path: "relative.mov", size: 1, lastModified: 1 })).rejects.toThrow("Not the file the editor has");
	}, 60_000);
});
