import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST } from "@/app/api/export/verify/route";
import { findTool } from "@/studio/server/tools";

let ffmpeg: string | undefined;
try {
	findTool("ffprobe");
	ffmpeg = findTool("ffmpeg");
} catch {}

test.skipIf(!ffmpeg)("saved transparent MOV verification checks the channel rather than the visible pixels", async () => {
	const folder = mkdtempSync(path.join(tmpdir(), "gaziyav-verify-alpha-"));
	const fixtures = [
		{ name: "rle-alpha.mov", codec: "qtrle", format: "argb", alpha: true, flags: [] },
		{ name: "prores-alpha.mov", codec: "prores_ks", format: "yuva444p10le", alpha: true, flags: ["-profile:v", "4"] },
		{ name: "rle-opaque.mov", codec: "qtrle", format: "rgb24", alpha: false, flags: [] },
	];
	try {
		for (const { name, codec, format, alpha, flags } of fixtures) {
			const file = path.join(folder, name);
			// The two alpha-bearing containers intentionally contain only opaque pixels.
			const make = spawnSync(ffmpeg!, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=white:s=32x24:r=10:d=0.3,format=${format}`, "-c:v", codec, ...flags, "-pix_fmt", format, file], { encoding: "utf8" });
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
		}
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});
