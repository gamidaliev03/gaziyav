import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generationBackend, saveGenerationBackend, selectFirstWaveSpeed } from "../backend-settings";

test("a first WaveSpeed connection on a fresh Mac selects the provider and respects later explicit choices", () => {
	const previous = process.env.LIPSYNC_HOME;
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-first-provider-"));
	process.env.LIPSYNC_HOME = home;
	try {
		expect(generationBackend()).toBe("modal");
		selectFirstWaveSpeed();
		expect(generationBackend()).toBe("wavespeed");
		saveGenerationBackend("modal");
		selectFirstWaveSpeed();
		expect(generationBackend()).toBe("modal");
	} finally {
		if (previous === undefined) delete process.env.LIPSYNC_HOME;
		else process.env.LIPSYNC_HOME = previous;
		fs.rmSync(home, { recursive: true, force: true });
	}
});
