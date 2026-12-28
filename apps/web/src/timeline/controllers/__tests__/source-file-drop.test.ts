import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { TimelineDragSource } from "@/timeline/drag-source";
import type { SceneTracks } from "@/timeline/types";
import type { MediaAsset } from "@/media/types";
import type { Command } from "@/commands/base-command";
import type { TProject } from "@/project/types";
import { mediaTimeFromSeconds } from "@/wasm";

let Controller: typeof import("../drag-drop-controller").DragDropController;
let offset: typeof import("@/timeline/tracks-offset").getTracksTopOffset;
beforeAll(async () => {
	await installOpenCutWasm();
	({ DragDropController: Controller } = await import("../drag-drop-controller"));
	({ getTracksTopOffset: offset } = await import("@/timeline/tracks-offset"));
});

for (const scenario of ["same scene", "switch scene", "switch project", "unmount", "remove track", "moved cut", "two pictures"] as const) {
	test(`a delayed source-file drop: ${scenario}`, async () => {
		const sec = (seconds: number) => mediaTimeFromSeconds({ seconds });
		const initialCut = [{ id: "existing1", startTime: sec(0), duration: sec(2), type: "image" },
			{ id: "existing2", startTime: sec(2), duration: sec(2), type: "image" }];
		const main = { id: "main", type: "video", elements: scenario === "moved cut" ? initialCut : [] };
		const scene = { overlay: [], main, audio: [] } as unknown as SceneTracks;
		const commands: Command[] = [];
		const assets = ["a","b"].map((id) => ({ id, name: id, type: "image", file: new File([], id + ".png", { type: "image/png" }) } as MediaAsset));
		let projectId = "p", sceneId = "s";
		let done!: (asset: MediaAsset | MediaAsset[]) => void;
		const result = new Promise<MediaAsset | MediaAsset[]>((r) => { done = r; });
		const drag = new TimelineDragSource();
		const dataTransfer = { types: [], files: [], setData() {}, getData: () => "" } as unknown as DataTransfer;
		drag.begin({ dataTransfer, dragData: { type: "source-file", id: "tile", mediaType: "image", name: "poster", dur: 3, take: () => result } });
		const scroll = { getBoundingClientRect: () => ({ top: 0, left: 0 }), scrollLeft: 0, scrollTop: 0 } as HTMLDivElement;
		const controller = new Controller({ configRef: { current: {
			zoomLevel: 1, getContainerEl: () => null, getHeaderEl: () => null, getTracksScrollEl: () => scroll,
			getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }), getActiveProjectId: () => projectId,
			getActiveSceneId: () => sceneId, getSceneTracks: () => scene, getCurrentPlayheadTime: () => 0 as never,
			getMediaAssets: () => assets, dragSource: drag, addMediaAsset: async () => null, executeCommand: c => { commands.push(c); },
			insertElement: () => { throw new Error("unexpected clip target"); }, addClipEffect: () => {}, isSnappingEnabled: () => false,
		} } });
		try {
			const e = { dataTransfer, clientX: 100, clientY: offset()+30, preventDefault() {} } as never;
			controller.onDragOver(e);
			expect(controller.dropTarget?.isNewTrack).toBe(false);
			controller.onDrop(e);
			if (scenario === "switch scene") sceneId = "s2";
			if (scenario === "switch project") projectId = "p2";
			if (scenario === "unmount") controller.destroy();
			if (scenario === "remove track") scene.main = { ...scene.main, id: "replacement" };
			if (scenario === "moved cut") {
				expect(initialCut[0].duration).toEqual(sec(2));
				initialCut[0].duration = sec(3);
				initialCut[1].startTime = sec(3);
			}
			done(scenario === "two pictures" ? assets : assets[0]);
			await result;
			await Promise.resolve();
			expect(commands.map((c) => c.constructor.name)).toEqual(
				scenario === "same scene" ? ["InsertElementCommand"] : scenario === "two pictures" ? ["BatchCommand"] : []);
			if (scenario === "two pictures") {
				const { EditorCore } = await import("@/core");
				const { buildDefaultScene } = await import("@/timeline/scenes");
				EditorCore.reset();
				const editor = EditorCore.getInstance();
				editor.save.stop();
				const empty = buildDefaultScene({ name: "Main", isMain: true });
				empty.tracks.main.id = main.id;
				const project = {
					metadata: { id: projectId, name: "test", createdAt: new Date(0), updatedAt: new Date(0) },
					scenes: [empty], currentSceneId: empty.id,
					settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
					version: 1,
				} as unknown as TProject;
				editor.project.setActiveProject({ project });
				editor.scenes.setScenes({ scenes: [empty], activeSceneId: empty.id });
				editor.media.setAssets({ assets });
				const row = () => editor.scenes.getActiveScene().tracks.main.elements;
				const ids = () => row().map((e) => e.type === "image" ? e.mediaId : "unexpected");
				editor.command.execute({ command: commands[0] });
				expect(ids()).toEqual(["a","b"]);
				expect(Number(row()[1].startTime)).toBe(row()[0].startTime + row()[0].duration);
				editor.command.undo();
				expect(ids()).toEqual([]);
				editor.command.redo();
				expect(ids()).toEqual(["a","b"]);
			}
		} finally { drag.end(); controller.destroy(); }
	});
}
