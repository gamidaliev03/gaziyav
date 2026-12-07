import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveGenerationBackend } from "@/ai/backend-settings";
import { modelFor } from "@/fal/server";
import { PAID_QWEN_TTS, PAID_SYNC_2, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import { resetProjectScopeForTests, setProjectScope } from "../../project-scope";
import { appPick, jobOptions, projectPick, setDefault, validPicks } from "../defaults";

test("app and project choices follow the generation switch without losing a saved choice from either catalog", () => {
	const base = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-generation-settings-"));
	const previous = process.env.LIPSYNC_HOME;
	process.env.LIPSYNC_HOME = base;
	resetProjectScopeForTests();
	try {
		const modal = appPick("lipsync");
		expect(jobOptions("tts")[0]?.api).toBe("modal");
		expect(() => setDefault("lipsync", PAID_SYNC_3)).toThrow("isn't offered");
		setProjectScope({ projectId: "switch", picks: validPicks({ lipsync: PAID_SYNC_2 }) });
		expect(projectPick("lipsync")).toBeNull();
		expect(modelFor("lipsync").id).toBe(modal);

		saveGenerationBackend("wavespeed");
		expect(jobOptions("tts").map((option) => option.id)).toEqual([PAID_QWEN_TTS]);
		expect(jobOptions("image").length).toBeGreaterThan(1);
		expect(jobOptions("image").every((option) => option.api === "wavespeed")).toBe(true);
		setDefault("lipsync", PAID_SYNC_3);
		expect(appPick("lipsync")).toBe(PAID_SYNC_3);
		expect(projectPick("lipsync")).toBe(PAID_SYNC_2);
		expect(modelFor("lipsync").id).toBe(PAID_SYNC_2);
		setProjectScope({ projectId: "switch", picks: validPicks({ lipsync: modal }) });
		expect(modelFor("lipsync").id).toBe(PAID_SYNC_3);

		saveGenerationBackend("modal");
		expect(projectPick("lipsync")).toBe(modal);
		expect(modelFor("lipsync").id).toBe(modal);
	} finally {
		resetProjectScopeForTests();
		if (previous === undefined) delete process.env.LIPSYNC_HOME;
		else process.env.LIPSYNC_HOME = previous;
		fs.rmSync(base, { recursive: true, force: true });
	}
});
