import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findTool } from "@/studio/server/tools";
import type { KeptFile } from "../deliver";
import { placeReady, readyFile, transcode } from "../server/files";

let hasEncoder = true;
try { findTool("ffmpeg"); } catch { hasEncoder = false; }

test.skipIf(!hasEncoder)("losing the destination after encoding retains the movie and its fallback warning for a placement retry", async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "retained-movie-"));
	const destination = path.join(tmp, "destination");
	fs.mkdirSync(destination);
	const originalTest = process.env.STUDIO_TEST;
	process.env.STUDIO_TEST = "1";
	let kept: KeptFile | undefined;
	try {
		// Removing the folder on the first read models disconnection after the initial destination check.
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				fs.rmdirSync(destination);
				controller.enqueue(Buffer.concat([Buffer.from("P6\n16 16\n255\n"), Buffer.alloc(16 * 16 * 3, 120)]));
				controller.close();
			},
		}, { highWaterMark: 0 });
		try {
			await transcode({
				body, folder: destination, name: "Movie.mp4", seconds: 1 / 25, onProgress: () => {},
				job: {
					target: { container: "mp4", codec: "h264", width: 16, height: 16, fps: 25, bitrate: 100000, color: "sdr", bitDepth: 8, hardware: true },
					force: ["hardware"],
				},
			});
		} catch (error) {
			kept = (error as { kept?: KeptFile }).kept;
			if (!kept) throw error;
		}
		if (!kept) throw new Error("Expected the completed export to remain available");
		expect(kept.fallbacks).toEqual([{ step: "hardware", reason: "hardware encoder off" }]);
		expect(readyFile(kept.id)).toBe(kept.path);
		const film = fs.readFileSync(kept.path);
		expect(kept.bytes).toBeGreaterThan(0);
		expect(film.length).toBe(kept.bytes);
		const saved = await placeReady(kept.id, tmp);
		expect(fs.readFileSync(saved)).toEqual(film);
		expect(readyFile(kept.id)).toBeNull();
	} finally {
		if (originalTest === undefined) delete process.env.STUDIO_TEST;
		else process.env.STUDIO_TEST = originalTest;
		try {
			if (kept && readyFile(kept.id)) await placeReady(kept.id, tmp);
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	}
});
