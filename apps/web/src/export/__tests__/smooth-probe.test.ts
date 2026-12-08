import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { transcode } from "../server/files";

function isRunning(pid: number): boolean {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
}

test.skipIf(process.platform === "win32")("cancelling Smooth Frames stops the duration probe before interpolation", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smooth-probe-"));
	const previousBin = process.env.STUDIO_BIN_DIR;
	const pidFile = path.join(dir, "probe.pid");
	const inputFile = path.join(dir, "master.mp4");
	const controller = new AbortController();
	let pid = 0;
	try {
		fs.writeFileSync(inputFile, "Synthetic master");
		fs.writeFileSync(path.join(dir, "ffprobe"), '#!/bin/sh\nprintf "%s\\n" "$$" > "${0%/*}/probe.pid"\nexec /bin/sleep 30\n', { mode: 0o700 });
		process.env.STUDIO_BIN_DIR = dir;
		const stages: string[] = [];
		let result: { error: unknown } | { saved: true } | undefined;
		const done = transcode({
			body: null,
			inputFile,
			seconds: 1,
			name: "Smooth.mp4",
			job: {
				target: { container: "mp4", codec: "h264", width: 640, height: 360, fps: 30, bitrate: 1_000_000, color: "sdr", bitDepth: 8, hardware: false },
				smooth: { factor: 2, fps: 30 },
			},
			onProgress: () => {},
			onStage: (stage) => stages.push(stage),
			signal: controller.signal,
		}).then(
			() => { result = { saved: true }; },
			(error: unknown) => { result = { error }; },
		);
		try {
			for (let attempt = 0; attempt < 100 && !pid && !result; attempt++) {
				if (fs.existsSync(pidFile)) pid = Number(fs.readFileSync(pidFile, "utf8"));
				if (!pid) await Bun.sleep(10);
			}
			expect(pid).toBeGreaterThan(1);
			expect(isRunning(pid)).toBe(true);
			controller.abort();
			for (let attempt = 0; attempt < 100 && (!result || isRunning(pid)); attempt++) await Bun.sleep(10);
			expect(isRunning(pid)).toBe(false);
			expect(result).toMatchObject({ error: { name: "AbortError" } });
			expect(stages).toEqual(["Smoothing frames (optical flow)"]);
		} finally {
			controller.abort();
			if (pid > 1 && isRunning(pid)) process.kill(pid, "SIGKILL");
			await done;
		}
	} finally {
		if (previousBin === undefined) delete process.env.STUDIO_BIN_DIR;
		else process.env.STUDIO_BIN_DIR = previousBin;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
