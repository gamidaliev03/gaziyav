import { expect, spyOn, test } from "bun:test";
import type { TProject } from "@/project/types";
import { storageService } from "@/services/storage/service";
import { projectBackups } from "@/services/storage/recovery";
import type { MediaAssetData } from "@/services/storage/types";
import { holdOutOfUseMedia, purgeRemovedMedia } from "../remove-media-asset";

test("deferred removal waits for a readable project before deleting any media", async () => {
	const projectId = crypto.randomUUID();
	holdOutOfUseMedia(projectId, "held-by-saved-edit", true);
	holdOutOfUseMedia(projectId, "unused", true);
	const project = {
		scenes: [{ tracks: { main: { elements: [{ mediaId: "held-by-saved-edit" }] } } }],
	} as TProject;
	const read = spyOn(storageService, "loadProject")
		.mockRejectedValueOnce(new Error("IndexedDB temporarily unavailable"))
		.mockResolvedValueOnce(null)
		.mockResolvedValue({ project });
	const versions = spyOn(projectBackups, "list").mockResolvedValue([]);
	const remove = spyOn(storageService, "deleteMediaAsset").mockResolvedValue();
	try {
		await purgeRemovedMedia(projectId);
		await purgeRemovedMedia(projectId);
		expect(remove).not.toHaveBeenCalled();

		await purgeRemovedMedia(projectId);
		await purgeRemovedMedia(projectId);
		expect(remove).toHaveBeenCalledTimes(1);
		expect(remove).toHaveBeenCalledWith({ projectId, id: "unused" });
	} finally {
		holdOutOfUseMedia(projectId, "held-by-saved-edit", false);
		holdOutOfUseMedia(projectId, "unused", false);
		read.mockRestore();
		remove.mockRestore();
		versions.mockRestore();
	}
});

test("deferred deletion keeps disabled results, their baked parents, and the editing originals", async () => {
	const projectId = crypto.randomUUID();
	const ids = ["untreated", "camera-original", "stable", "unrelated"];
	for (const id of ids) holdOutOfUseMedia(projectId, id, true);
	const project = {
		scenes: [{ tracks: { main: { elements: [{ mediaId: "current", aiOff: "disabled" }] } } }],
	} as TProject;
	const read = spyOn(storageService, "loadProject").mockResolvedValue({ project });
	const meta = spyOn(storageService, "loadMediaMetadata").mockImplementation(async ({ id }) => {
		const rows: Record<string, Partial<MediaAssetData>> = {
			disabled: { neural: { effect: "ai.deflicker", key: "render", label: "Deflicker", params: {}, sourceId: "stable", originalId: "untreated", offset: 0 } },
			stable: { motionProxy: { of: "untreated", a: 0, b: 4, m: 1, fps: 30, v: 0 } },
			"camera-original": { editingOriginalOf: "untreated" },
		};
		return rows[id] ? { ...rows[id], id, name: id, type: "video", size: 1, lastModified: 1 } : null;
	});
	const versions = spyOn(projectBackups, "list").mockResolvedValue([]);
	const remove = spyOn(storageService, "deleteMediaAsset").mockResolvedValue();
	try {
		await purgeRemovedMedia(projectId);
		expect(remove).toHaveBeenCalledTimes(1);
		expect(remove).toHaveBeenCalledWith({ projectId, id: "unrelated" });
	} finally {
		for (const id of ids) holdOutOfUseMedia(projectId, id, false);
		read.mockRestore();
		meta.mockRestore();
		remove.mockRestore();
		versions.mockRestore();
	}
});
