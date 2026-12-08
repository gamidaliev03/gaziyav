import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST } from "@/app/api/export/verify/route";
import { findTool } from "@/studio/server/tools";

const bundledTools = Boolean(process.env.STUDIO_BIN_DIR);
function tool(name: "ffmpeg" | "ffprobe"): string | undefined {
	try {
		return findTool(name);
	} catch (error) {
		if (bundledTools) throw error;
	}
}

function codecs(binary: string | undefined, list: "-encoders" | "-decoders"): Set<string> {
	if (!binary) return new Set();
	const result = spawnSync(binary, ["-hide_banner", list], { encoding: "utf8" });
	return new Set(result.stdout?.split("\n").map((line) => line.trim().split(/\s+/, 2)[1] ?? ""));
}

const ffmpeg = tool("ffmpeg");
const ffprobe = tool("ffprobe");
// Development may use a pared-down ffprobe that can read a MOV header but cannot decode every codec inside it.
// An explicitly selected tool directory must verify every fixture, including when a required codec is missing.
const encoders = bundledTools ? null : codecs(ffmpeg, "-encoders");
const decoders = bundledTools ? null : codecs(ffprobe, "-decoders");
const fixtures = [
	{ name: "rle-alpha.mov", encoder: "qtrle", decoder: "qtrle", format: "argb", alpha: true, flags: [] },
	{ name: "rle-opaque.mov", encoder: "qtrle", decoder: "qtrle", format: "rgb24", alpha: false, flags: [] },
	{ name: "prores-alpha.mov", encoder: "prores_ks", decoder: "prores", format: "yuva444p10le", alpha: true, flags: ["-profile:v", "4"] },
	{ name: "prores-opaque.mov", encoder: "prores_ks", decoder: "prores", format: "yuv422p10le", alpha: false, flags: ["-profile:v", "2"] },
];

for (const { name, encoder, decoder, format, alpha, flags } of fixtures) {
	const unsupported = !bundledTools && (!encoders?.has(encoder) || !decoders?.has(decoder));
	test.skipIf(unsupported)(`saved MOV verification checks the alpha channel in ${name}`, async () => {
		const folder = mkdtempSync(path.join(tmpdir(), "gaziyav-verify-alpha-"));
		try {
			const file = path.join(folder, name);
			// The two alpha-bearing containers intentionally contain only opaque pixels.
			const make = spawnSync(ffmpeg!, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=white:s=32x24:r=10:d=0.3,format=${format}`, "-c:v", encoder, ...flags, "-pix_fmt", format, file], { encoding: "utf8" });
			expect(make.stderr).toBe("");
			expect(make.status).toBe(0);

			const check = (expectAlpha: boolean) => POST(new Request("http://localhost/api/export/verify", {
				method: "POST",
				headers: { host: "localhost", "content-type": "application/json", "x-studio": "1" },
				body: JSON.stringify({ file, expect: { seconds: 0.3, fps: 10, video: true, alpha: expectAlpha } }),
			})).then((response) => response.json());
			const result = await check(true);
			expect(result.ok).toBe(alpha);
			expect(result.streams.alpha).toBe(alpha);
			if (!alpha) expect(result.problems).toContainEqual({ text: "the video has no alpha channel" });
			expect((await check(false)).ok).toBe(true);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
}
