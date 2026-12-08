import { expect, spyOn, test } from "bun:test";
import type { TProject } from "@/project/types";
import { storageService } from "@/services/storage/service";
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
	}
});
