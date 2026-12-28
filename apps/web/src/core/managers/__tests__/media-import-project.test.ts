import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";

let MediaManager: typeof import("../media-manager").MediaManager;
let storage: typeof import("@/services/storage/service").storageService;

beforeAll(async () => {
	await installOpenCutWasm();
	({ MediaManager } = await import("../media-manager"));
	({ storageService: storage } = await import("@/services/storage/service"));
});

const video = { name: "source.mp4", type: "video", file: new File(["source"], "source.mp4"), width: 1920, height: 1080 } as const;

function setup(projectId: string) {
	let active = projectId;
	let fpsUpdates = 0;
	const manager = new MediaManager({
		project: {
			getActiveOrNull: () => ({ metadata: { id: active } }),
			ratchetFpsForImportedMedia: () => fpsUpdates++,
		},
	} as unknown as EditorCore);
	return { manager, useProject: (id: string) => { active = id; }, fpsUpdates: () => fpsUpdates };
}

test("a late import is stored in the originating project without entering active Media or changing FPS", async () => {
	const { manager, fpsUpdates } = setup("active");
	const writes: { projectId: string; mediaAsset: MediaAsset }[] = [];
	const save = spyOn(storage, "saveMediaAsset").mockImplementation(async (args) => {
		writes.push(args);
		return { inPlace: false };
	});
	try {
		const result = await manager.addMediaAsset({ projectId: "origin", asset: { ...video, editingOriginal: video.file } });
		expect(result?.name).toBe(video.name);
		expect(writes.map((entry) => entry.projectId)).toEqual(["origin", "origin"]);
		expect(writes[1].mediaAsset.editingOriginalOf).toBe(result?.id);
		expect(manager.getAssets()).toEqual([]);
		expect(manager.getEditingOriginal(result?.id ?? "")).toBeUndefined();
		expect(fpsUpdates()).toBe(0);
	} finally {
		save.mockRestore();
	}
});

test("an import started in the active project does not apply late side effects to a newly opened project", async () => {
	const { manager, useProject, fpsUpdates } = setup("origin");
	const first = Promise.withResolvers<{ inPlace: boolean }>();
	const save = spyOn(storage, "saveMediaAsset")
		.mockImplementationOnce(() => first.promise)
		.mockResolvedValue({ inPlace: false });
	try {
		const importing = manager.addMediaAsset({ projectId: "origin", asset: { ...video, editingOriginal: video.file } });
		expect(manager.getAssets()).toHaveLength(1);
		useProject("active");
		manager.setAssets({ assets: [] });
		first.resolve({ inPlace: false });
		const result = await importing;
		expect(save.mock.calls.map(([request]) => request.projectId)).toEqual(["origin", "origin"]);
		expect(manager.getAssets()).toEqual([]);
		expect(manager.getEditingOriginal(result?.id ?? "")).toBeUndefined();
		expect(fpsUpdates()).toBe(0);
	} finally {
		save.mockRestore();
	}
});

test("reopening the SAME project while a late import finishes does not replace the reopened original or change its FPS", async () => {
	const { manager, fpsUpdates } = setup("origin");
	const pending = Promise.withResolvers<{ inPlace: boolean }>();
	const save = spyOn(storage, "saveMediaAsset")
		.mockImplementationOnce(() => pending.promise)
		.mockResolvedValue({ inPlace: false });
	const sameId = "durable-clip";
	try {
		const importing = manager.addMediaAsset({ projectId: "origin", asset: { ...video, id: sameId, editingOriginal: video.file } });
		manager.beginSession();
		const reopened = { ...video, id: sameId, file: new File(["new source"], "take.mp4") };
		manager.setAssets({ assets: [reopened] });
		const original = manager.rememberEditingOriginal({ of: reopened, file: reopened.file });
		pending.resolve({ inPlace: false });
		const result = await importing;
		expect(result?.id).toBe(sameId);
		expect(save.mock.calls.map(([request]) => request.projectId)).toEqual(["origin"]);
		expect(manager.getEditingOriginal(sameId)).toBe(original);
		expect(manager.getAssets()).toEqual([reopened]);
		expect(fpsUpdates()).toBe(0);
	} finally { save.mockRestore(); }
});
