import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { VideoElement } from "@/timeline";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let attributes: typeof import("@/actions/attributes-clipboard");
let values: typeof import("@/params/value-clipboard");
let grades: typeof import("@/colour/grade/clipboard");
let mixer: typeof import("@/sound/console/store");
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	[core, scenes, attributes, values, grades, mixer, wasm] = await Promise.all([
		import("@/core"), import("@/timeline/scenes"), import("@/actions/attributes-clipboard"),
		import("@/params/value-clipboard"), import("@/colour/grade/clipboard"), import("@/sound/console/store"), import("@/wasm"),
	]);
});
afterEach(() => {
	core.EditorCore.peekInstance()?.save.stop();
	core.EditorCore.reset();
});

function setup() {
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const clip: VideoElement = {
		id: "clip", name: "Interview A", type: "video", mediaId: "same-id", params: {},
		startTime: wasm.ZERO_MEDIA_TIME, trimStart: wasm.ZERO_MEDIA_TIME, trimEnd: wasm.ZERO_MEDIA_TIME,
		duration: wasm.mediaTimeFromSeconds({ seconds: 3 }),
	};
	scene.tracks.main.elements = [clip];
	const project: TProject = {
		metadata: { id: "A", name: "A", createdAt: new Date(0), updatedAt: new Date(0), duration: clip.duration },
		scenes: [scene], currentSceneId: scene.id, version: 31,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.selection.setSelectedElements({ elements: [{ trackId: scene.tracks.main.id, elementId: clip.id }] });
	expect(editor.clipboard.copy()).toBe(true);
	return { editor, project, clip };
}

test("metadata changes keep copied edits, switching the project clears selections and all internal clipboards", () => {
	const { editor, project, clip } = setup();
	const marker = editor.clipboard.getMarker();
	const revision = editor.clipboard.getRevision();
	attributes.rememberAttributes(clip);
	attributes.useAttributesClipboard.setState({ dialogOpen: true });
	const groups = attributes.useAttributesClipboard.getState().groups;
	values.setCopiedValues({ label: "Label from A", values: { text: "private" } });
	grades.useGradeClipboard.setState({ grade: { nodes: [], color: {} } });
	mixer.useConsole.setState({ clipboard: [], selected: { strip: "old", insert: "a" } });
	editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, name: "Renamed" } } });
	expect(editor.clipboard.matchesMarker(marker)).toBe(true);
	expect(editor.clipboard.getRevision()).toBe(revision);
	editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "B" } } });
	expect(editor.clipboard.getEntry()).toBeNull();
	expect(editor.clipboard.matchesMarker(marker)).toBe(false);
	expect(editor.clipboard.isRecentCopy()).toBe(false);
	expect(editor.clipboard.getRevision()).toBeGreaterThan(revision);
	expect(editor.selection.getSelectedElements()).toEqual([]);
	expect(attributes.useAttributesClipboard.getState()).toMatchObject({ source: null, sourceName: "", dialogOpen: false, groups });
	expect(values.useParamValueClipboard.getState().copied).toBeNull();
	expect(grades.useGradeClipboard.getState().grade).toBeNull();
	expect(mixer.useConsole.getState()).toMatchObject({ clipboard: null, selected: null });
});

test("closing and reopening the same id cannot revive a previous copy", () => {
	const { editor, project } = setup();
	editor.project.closeProject();
	expect(editor.clipboard.hasEntry()).toBe(false);
	editor.project.setActiveProject({ project });
	expect(editor.clipboard.getMarker()).toBeNull();
	expect(editor.clipboard.getCopiedAt()).toBe(0);
});
