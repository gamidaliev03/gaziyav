import { beforeAll, expect, spyOn, test } from "bun:test";
import type { TProject } from "@/project/types";
import { DEFAULT_FPS } from "@/fps/defaults";
import { mediaTimeFromSeconds } from "@/wasm";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

beforeAll(installOpenCutWasm);

test.each(["audio", "video"] as const)("large %s node result belongs to its original project after switching", async (kind) => {
	const { EditorCore } = await import("@/core");
	const downloads = await import("@/media/download-file");
	const processing = await import("@/media/processing");
	const { voiceResult } = await import("../run/voice");
	const { lipsyncResult } = await import("../run/lipsync");
	const ed = EditorCore.getInstance();
	const name = kind === "audio" ? "voice.wav" : "Lipsync.mp4";
	const type = kind === "audio" ? "audio/wav" : "video/mp4";
	const file = new File([new Uint8Array(16 * 1024 * 1024)], name, { type });
	const processed = { type: kind, name, file };
	const operations: string[] = [];
	const original: TProject = {
		metadata: { id: "original-project", name: "First", createdAt: new Date(), updatedAt: new Date(), duration: mediaTimeFromSeconds({ seconds: 0 }) },
		settings: { fps: DEFAULT_FPS, canvasSize: { width: 720, height: 480 }, background: { type: "color", color: "#000000" } },
		scenes: [], currentSceneId: "", version: 1,
	};
	let current = original;
	const active = spyOn(ed.project, "getActiveOrNull").mockImplementation(() => current);
	const get = spyOn(downloads, "downloadMediaFile").mockImplementation(async () => {
		current = { ...original, metadata: { ...original.metadata, id: "second-project" } };
		operations.push("download");
		return { file, release: async () => { operations.push("release"); } };
	});
	const process = spyOn(processing, "processMediaAssets").mockResolvedValue([processed]);
	const save = spyOn(ed.media, "addMediaAsset").mockImplementation(async ({ asset, projectId, useStoredFile }) => {
		expect(current.metadata.id).toBe("second-project");
		expect(projectId).toBe("original-project");
		expect(useStoredFile).toBe(true);
		expect(asset.file.size).toBe(16 * 1024 * 1024);
		operations.push("save");
		return { ...processed, id: "stored-media" };
	});
	try {
		const result = { fileId: "local-receipt", name, duration: 12 };
		const output = kind === "audio" ? await voiceResult(result, 0.08, "original-project")
			: await lipsyncResult(result, 0.08, "original-project", "Lipsync");
		expect(output).toMatchObject({ type: kind, mediaId: "stored-media", seconds: 12, costUsd: 0.08 });
		expect(get).toHaveBeenCalledWith({ url: "/api/studio/file/local-receipt", name, type });
		expect(operations).toEqual(["download", "save", "release"]);
	} finally {
		save.mockRestore();
		process.mockRestore();
		get.mockRestore();
		active.mockRestore();
	}
});
