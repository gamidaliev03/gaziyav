import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ExportOptions } from "@/export";
import type { TProject } from "@/project/types";

let core: typeof import("@/core");
let timeline: typeof import("@/timeline/scenes");
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	timeline = await import("@/timeline/scenes");
	wasm = await import("@/wasm");
});

const options: ExportOptions = { format: "mp4", quality: "high" };

function setup() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = timeline.buildDefaultScene({ name: "Original shot", isMain: true });
	const project: TProject = {
		metadata: { id: "first", name: "First", duration: wasm.ZERO_MEDIA_TIME, createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene],
		currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
		version: 1,
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	return { editor, scene, project };
}

test("export prepares and renders the timeline and settings captured at the start", async () => {
	const { editor, scene, project } = setup();
	const render = spyOn(editor.renderer, "exportProject").mockResolvedValue({ success: true, buffer: new ArrayBuffer(2) });
	try {
		const exporting = editor.project.export({ options });
		editor.timeline.updateTracks({ ...scene.tracks, main: { ...scene.tracks.main, name: "Changed track" } });
		editor.project.setActiveProject({ project: { ...project, settings: { ...project.settings, canvasSize: { width: 1920, height: 1080 } } } });
		expect((await exporting).success).toBe(true);
		const [input] = render.mock.calls[0];
		expect(input.base).toBe(scene.tracks);
		expect(input.snapshot.settings.canvasSize).toEqual({ width: 1080, height: 1920 });
		expect(input.snapshot.scenes[0].tracks).toBe(scene.tracks);
		expect(editor.scenes.getActiveScene().tracks.main.name).toBe("Changed track");
	} finally {
		render.mockRestore();
	}
});

test("switching to another project during export preparation cancels the pending render", async () => {
	const { editor, project } = setup();
	const render = spyOn(editor.renderer, "exportProject").mockResolvedValue({ success: true, buffer: new ArrayBuffer(2) });
	try {
		const exporting = editor.project.export({ options });
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "second" } } });
		expect(await exporting).toEqual({ success: false, cancelled: true });
		expect(render).not.toHaveBeenCalled();
		expect(editor.project.getExportState().isExporting).toBe(false);
	} finally {
		render.mockRestore();
	}
});
