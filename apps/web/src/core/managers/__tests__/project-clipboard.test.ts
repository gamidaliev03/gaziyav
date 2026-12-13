import { afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { TScene, VideoElement } from "@/timeline";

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

function clipTypes({ tracks }: TScene) {
	return [tracks.main, ...tracks.overlay, ...tracks.audio]
		.flatMap((track) => track.elements.map((element) => element.type))
		.sort();
}

async function copyMixedClips() {
	const { COMPOSITION_DEF } = await import("@/montage/flatten");
	const { editor, clip } = setup();
	const source = structuredClone(editor.scenes.getActiveScene());
	const inner = scenes.buildDefaultScene({ name: "Insert A", isMain: false, nested: true });
	const empty = scenes.buildDefaultScene({ name: "Empty", isMain: false });
	const { startTime, duration, trimStart, trimEnd } = clip;
	const span = { startTime, duration, trimStart, trimEnd };
	inner.tracks.main.elements.push({
		...span, id: "photo", type: "image", name: "Photo A", mediaId: "photo-A", params: {},
	});
	source.tracks.overlay = [
		{
			id: "titles", type: "text", name: "Titles", hidden: false,
			elements: [{ ...span, id: "title", type: "text", name: "Title A", params: { text: "Interview A" } }],
		},
		{
			id: "graphics", type: "graphic", name: "Graphics", hidden: false,
			elements: [{
				...span, id: "compound", type: "graphic", name: "Insert A",
				definitionId: COMPOSITION_DEF, params: { sceneId: inner.id, compound: true },
			}],
		},
	];
	source.tracks.audio = [{
		id: "voice", type: "audio", name: "Voice", muted: false,
		elements: [{
			...span, id: "audio", type: "audio", name: "Voice A", sourceType: "upload", mediaId: "voice-A", params: {},
		}],
	}];
	editor.scenes.setScenes({ scenes: [source, inner, empty], activeSceneId: source.id });
	const { main, overlay, audio } = source.tracks;
	editor.selection.setSelectedElements({
		elements: [main, ...overlay, ...audio].flatMap((track) =>
			track.elements.map((element) => ({ trackId: track.id, elementId: element.id })),
		),
	});
	expect(editor.clipboard.copy()).toBe(true);
	return { editor, source, empty };
}

test("leaving and returning to a scene cannot confirm a previous overwrite", async () => {
	const { editor, source, empty } = await copyMixedClips();
	const before = structuredClone(editor.scenes.getScenes());
	const time = wasm.mediaTimeFromSeconds({ seconds: 1 });
	expect(editor.clipboard.previewOverwrite({ time })).toHaveLength(4);
	await editor.scenes.switchToScene({ sceneId: empty.id });
	expect(editor.scenes.getScenes()).toEqual(before);
	await editor.scenes.switchToScene({ sceneId: source.id });
	expect(editor.clipboard.commitActiveOverwritePreview()).toBe("unchanged");
	expect(editor.scenes.getScenes()).toEqual(before);
	expect(editor.command.canUndo()).toBe(false);
});

test("switching scenes keeps the copy, but only an explicit paste adds clips and an inner scene", async () => {
	const { editor, source, empty } = await copyMixedClips();
	const marker = editor.clipboard.getMarker();
	const before = structuredClone(source);
	await editor.scenes.switchToScene({ sceneId: empty.id });
	expect(editor.clipboard.matchesMarker(marker)).toBe(true);
	expect(editor.selection.getSelectedElements()).toEqual([]);
	expect(clipTypes(editor.scenes.getActiveScene())).toEqual([]);
	expect(editor.scenes.getScenes()).toHaveLength(3);
	expect(editor.clipboard.pasteWithStatus({ mode: "insert" })).toBe("committed");
	expect(clipTypes(editor.scenes.getActiveScene())).toEqual(["audio", "graphic", "text", "video"]);
	expect(editor.scenes.getScenes()).toHaveLength(4);
	expect(clipTypes(editor.scenes.getScenes()[3])).toEqual(["image"]);
	editor.command.undo();
	expect(clipTypes(editor.scenes.getActiveScene())).toEqual([]);
	expect(editor.scenes.getScenes()).toHaveLength(3);
	expect(editor.scenes.getScenes()[0]).toEqual(before);
});

test("a new blank project cannot paste or redo clips and nested scenes from the previous project", async () => {
	const { storageService } = await import("@/services/storage/service");
	const { getActivePasteOverwritePreview } = await import("@/commands/timeline/clipboard/paste");
	const { editor, empty } = await copyMixedClips();
	const marker = editor.clipboard.getMarker();
	await editor.scenes.switchToScene({ sceneId: empty.id });
	expect(editor.clipboard.paste({ mode: "insert" })).toBe(true);
	editor.command.undo();
	expect(editor.command.canRedo()).toBe(true);
	expect(editor.clipboard.previewOverwrite({ replaceRange: true })).toHaveLength(4);

	const save = spyOn(storageService, "saveProject").mockResolvedValue(undefined);
	try {
		await editor.project.createNewProject({ name: "B" });
		const blank = structuredClone(editor.scenes.getScenes());
		expect(blank).toHaveLength(1);
		expect(clipTypes(blank[0])).toEqual([]);
		expect(save.mock.calls[0][0].project.scenes).toEqual(blank);
		expect(editor.clipboard.matchesMarker(marker)).toBe(false);
		expect(editor.clipboard.hasEntry()).toBe(false);
		expect(getActivePasteOverwritePreview()).toBeNull();
		expect(editor.clipboard.commitActiveOverwritePreview()).toBe("unchanged");
		for (const mode of ["insert", "over", "replace-range"] as const) {
			expect(editor.clipboard.pasteWithStatus({ mode })).toBe("unchanged");
		}
		editor.command.redo();
		expect(editor.command.canUndo()).toBe(false);
		expect(editor.scenes.getScenes()).toEqual(blank);
	} finally {
		save.mockRestore();
	}
});
