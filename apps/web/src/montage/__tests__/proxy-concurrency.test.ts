import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const scenarios = [
	"overlapping requests share one encoder and return independent files",
	"cancelling one request leaves the shared encoder running",
	"failed and cancelled encodes remove partial files and permit retry",
] as const;

// The fixture uses a POSIX shell to hold ffmpeg at its output file. Each case owns
// its process, job registry, tool directory and cache, even under bun test --parallel.
for (const scenario of scenarios) {
	test.skipIf(process.platform === "win32")(scenario, () => {
		const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-proxy-"));
		try {
			const child = spawnSync(process.execPath, [path.join(import.meta.dir, "fixtures/proxy-concurrency.ts"), scenario], {
				env: { ...process.env, STUDIO_DATA_DIR: temp, STUDIO_BIN_DIR: temp, MONTAGE_BUNDLE_DIR: temp, LIPSYNC_HOME: temp },
				encoding: "utf8",
				timeout: 12_000,
			});
			if (child.error) throw child.error;
			expect(child.status, child.stderr || child.stdout).toBe(0);
		} finally {
			fs.rmSync(temp, { recursive: true, force: true });
		}
	}, 15_000);
}
