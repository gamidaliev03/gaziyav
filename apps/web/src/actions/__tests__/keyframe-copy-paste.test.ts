import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

// K3: copy keyframes and paste them at the playhead with the same intervals, through the shared clipboard. The paste
// used the playhead as clip time: on a clip further along the timeline every key landed on its last frame.
let core: typeof import("@/core");
let elements: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let query: typeof import("@/animation/keyframe-query");
let scope: typeof import("@/actions/keyframe-scope");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	elements = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	query = await import("@/animation/keyframe-query");
	scope = await import("@/actions/keyframe-scope");
});

const T = () => wasm.TICKS_PER_SECOND;
const sec = (s: number) => wasm.mediaTime({ ticks: Math.round(s * T()) });

/** A 4 s clip starting at 2 s on the timeline: opacity keys at 0.5 / 1.5 s, a rotation key at 1 s (clip time). */
function setup() {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "k3", name: "K3", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const mainId = editor.scenes.getActiveScene().tracks.main.id;
	// A 0–2 s, then B 2–6 s on the main track: B is the clip further along the timeline.
	for (const [name, start, length] of [["A", 0, 2], ["B", 2, 4]] as const) {
		const built = elements.buildElementFromMedia({ mediaId: `m-${name}`, mediaType: "video", name, duration: sec(length), startTime: sec(start) });
		editor.timeline.insertElement({ element: { ...built, sourceDuration: sec(10), trimEnd: sec(10 - length) } as never, placement: { mode: "explicit", trackId: mainId } as never });
	}
	const located = () => {
		const element = editor.scenes.getActiveScene().tracks.main.elements.find((e) => e.name === "B");
		if (!element) throw new Error("no clip");
		return { trackId: mainId, element };
	};
	const { trackId, element } = located();
	expect(element.startTime).toBe(sec(2));
	editor.timeline.upsertKeyframes({
		keyframes: [
			{ trackId, elementId: element.id, propertyPath: "opacity", time: sec(0.5), value: 1 },
			{ trackId, elementId: element.id, propertyPath: "opacity", time: sec(1.5), value: 0.2 },
			{ trackId, elementId: element.id, propertyPath: "transform.rotate", time: sec(1), value: 45 },
		],
	});
	const keys = (path: string) =>
		query
			.getElementKeyframes({ animations: located().element.animations })
			.filter((k) => k.propertyPath === path)
			.map((k) => [Math.round((k.time / T()) * 100) / 100, Math.round(Number(k.value) * 100) / 100]);
	const selectAllKeys = () => {
		const { element: el } = located();
		editor.selection.setSelectedElements({ elements: [{ trackId, elementId: el.id }] });
		editor.selection.setSelectedKeyframes({
			keyframes: query.getElementKeyframes({ animations: el.animations }).map((k) => ({ trackId, elementId: el.id, propertyPath: k.propertyPath, keyframeId: k.id })),
		});
	};
	return { editor, keys, selectAllKeys };
}

describe("copy / paste keyframes", () => {
	test("pasted at the playhead on a clip further along the timeline, with the copied intervals and values; one ⌘Z", () => {
		const { editor, keys, selectAllKeys } = setup();
		selectAllKeys();
		expect(editor.clipboard.copy()).toBe(true);
		editor.playback.seek({ time: sec(4) });
		expect(editor.clipboard.paste()).toBe(true);
		// Playhead 4 s = clip time 2 s: the first key (0.5 s) lands there, the others keep their distance.
		expect(keys("opacity")).toEqual([[0.5, 1], [1.5, 0.2], [2, 1], [3, 0.2]]);
		expect(keys("transform.rotate")).toEqual([[1, 45], [2.5, 45]]);
		editor.command.undo();
		expect(keys("opacity")).toEqual([[0.5, 1], [1.5, 0.2]]);
	});

	test("keys that would fall past the clip's end are left out instead of piling up on its last frame", () => {
		const { editor, keys, selectAllKeys } = setup();
		selectAllKeys();
		editor.clipboard.copy();
		editor.playback.seek({ time: sec(5.5) });
		editor.clipboard.paste();
		expect(keys("opacity")).toEqual([[0.5, 1], [1.5, 0.2], [3.5, 1]]);
		expect(keys("transform.rotate")).toEqual([[1, 45], [4, 45]]);
	});

	test("with no clip selected the keys go back into the clip they came from", () => {
		const { editor, keys, selectAllKeys } = setup();
		selectAllKeys();
		editor.clipboard.copy();
		editor.selection.clearSelection?.();
		editor.selection.setSelectedElements({ elements: [] });
		editor.playback.seek({ time: sec(5) });
		expect(editor.clipboard.paste()).toBe(true);
		expect(keys("opacity")).toEqual([[0.5, 1], [1.5, 0.2], [3, 1], [4, 0.2]]);
	});

	test("⌘X with keys selected cuts the keys, not the clip", () => {
		const { editor, keys, selectAllKeys } = setup();
		selectAllKeys();
		expect(scope.cutSelectedKeyframes(editor)).toBe(true);
		expect(keys("opacity")).toEqual([]);
		expect(editor.scenes.getActiveScene().tracks.main.elements.map((e) => e.name)).toEqual(["A", "B"]);
		// Pasted back at 2.5 s (clip time 0.5 s, the first key's place) the keys are where they were.
		editor.playback.seek({ time: sec(2.5) });
		editor.clipboard.paste();
		expect(keys("opacity")).toEqual([[0.5, 1], [1.5, 0.2]]);
	});
});

describe("keyframe Cut preserves the previous clipboard until its removal commits",()=>{
	function beforeCut({locked=false}={}) {
		const f=setup(), {editor,selectAllKeys}=f;
		const main=editor.scenes.getActiveScene().tracks.main;
		editor.selection.setSelectedElements({elements:[{trackId:main.id,elementId:main.elements[0].id}]});
		expect(editor.clipboard.copy()).toBe(true);
		const old={entry:editor.clipboard.getEntry(),revision:editor.clipboard.getRevision(),marker:editor.clipboard.getMarker(),time:editor.clipboard.getCopiedAt()};
		if(locked) {
			const {toggleTrackLock}=require("@/timeline/track-lock") as typeof import("@/timeline/track-lock");
			toggleTrackLock(editor,main.id);
		}
		selectAllKeys();
		const state=()=>JSON.parse(JSON.stringify({tracks:editor.scenes.getActiveScene().tracks,selection:editor.selection.getSnapshot()}));
		return {...f, old,state,before:state(),depth:editor.command.depth(),revision:editor.command.getRevision()};
	}
	function expectClipboard(f:ReturnType<typeof beforeCut>){
		expect(f.editor.clipboard.getEntry()).toBe(f.old.entry);
		expect(f.editor.clipboard.getRevision()).toBe(f.old.revision);
		expect(f.editor.clipboard.getMarker()).toBe(f.old.marker);
		expect(f.editor.clipboard.getCopiedAt()).toBe(f.old.time);
	}
	test("locked stale keyframe selection: refused Cut leaves actual keys, selection, history and clipboard unchanged",()=>{
		const f=beforeCut({locked:true});
		try {
			expect(scope.cutSelectedKeyframes(f.editor)).toBe(true); // owns the keyframe gesture, not a clip cut
			expect(f.editor.command.getLastCommitStatus()).toBe("rejected");
			expectClipboard(f);
			expect(f.state()).toEqual(f.before);
			expect(f.editor.command.depth()).toBe(f.depth);
			expect(f.editor.command.getRevision()).toBe(f.revision);
		} finally {core.EditorCore.reset()}
	});
	test("real RemoveKeyframes post-edit reactor failure rolls back keys and keeps existing clipboard/selection",()=>{
		const f=beforeCut();
		try {
			let fail=true;
			f.editor.command.registerReactor(()=>{if(fail){fail=false;throw new Error("Injected keyframe Cut post-edit failure")}});
			expect(()=>scope.cutSelectedKeyframes(f.editor)).toThrow("Injected keyframe Cut post-edit failure");
			expect(f.editor.command.getLastCommitStatus()).toBe("rejected");
			expectClipboard(f);
			expect(f.state()).toEqual(f.before);
			expect(f.editor.command.depth()).toBe(f.depth);
			expect(f.editor.command.getRevision()).toBe(f.revision);
		} finally {core.EditorCore.reset()}
	});
	test("successful Cut publishes once, keeps clip, and Paste/Undo restores exact selected keys",()=>{
		const f=beforeCut();
		try {
			expect(scope.cutSelectedKeyframes(f.editor)).toBe(true);
			expect(f.editor.command.getLastCommitStatus()).toBe("committed");
			expect(f.editor.clipboard.getRevision()).toBe(f.old.revision+1);
			const copied=f.editor.clipboard.getEntry();expect(copied?.type).toBe("keyframes");
			expect(copied?.type==="keyframes"&&copied.items.length).toBe(3);
			expect(f.keys("opacity")).toEqual([]); expect(f.keys("transform.rotate")).toEqual([]);
			expect(f.editor.command.depth()).toBe(f.depth+1);
			const cut=f.state();
			f.editor.playback.seek({time:sec(2.5)});
			expect(f.editor.clipboard.paste()).toBe(true);
			expect(f.keys("opacity")).toEqual([[0.5,1],[1.5,0.2]]);
			expect(f.keys("transform.rotate")).toEqual([[1,45]]);
			f.editor.command.undo();expect(f.state()).toEqual(cut);
			f.editor.command.undo();expect(f.state()).toEqual(f.before);
			expect(f.editor.clipboard.getEntry()).toBe(copied);
		} finally {core.EditorCore.reset()}
	});
});

// Keyframe clipboard survives scene/project changes, but the implicit source fallback is owner-local.
// A copied project deliberately preserves its saved scene, track, clip and animation IDs.
describe("keyframe Paste implicit-source ownership", () => {
	function copied() {
		const f = setup();
		f.selectAllKeys();
		expect(f.editor.clipboard.copy()).toBe(true);
		const entry = f.editor.clipboard.getEntry(), revision = f.editor.clipboard.getRevision(), marker = f.editor.clipboard.getMarker();
		const clipboard = () => ({ entry: f.editor.clipboard.getEntry(), revision: f.editor.clipboard.getRevision(), marker: f.editor.clipboard.getMarker() });
		return { ...f, clipboard, oldClipboard: { entry, revision, marker } };
	}
	function refuseWithoutChanging(f: ReturnType<typeof copied>) {
		const { editor } = f;
		const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth(), revision = editor.command.getRevision(), selection = editor.selection.getSnapshot();
		const status = editor.clipboard.pasteWithStatus();
		// A copied project used to overwrite animation on the foreign but same-ID clip.
		// A missing source also manufactured a history step despite doing nothing.
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.command.getRevision()).toBe(revision);
		expect(editor.selection.getSnapshot()).toEqual(selection);
		expect(f.clipboard()).toEqual(f.oldClipboard);
		expect(status).not.toBe("committed");
	}
	type Scope = "sibling" | "copied-project" | "reopened";
	test.each(["sibling", "copied-project", "reopened"] as Scope[])("no-selection Paste cannot silently retarget matching IDs across %s; explicit pick still works", async (kind) => {
		const f = copied(), { editor, keys } = f;
		const original = editor.project.getActive()!;
		const scene = structuredClone(editor.scenes.getActiveScene());
		if (kind === "sibling") {
			const sibling = { ...structuredClone(scene), id: "new-sibling", isMain: false };
			editor.scenes.setScenes({ scenes: [scene, sibling], activeSceneId: scene.id });
			await editor.scenes.switchToScene({ sceneId: sibling.id });
		} else {
			const destination = { ...structuredClone(original), metadata: { ...original.metadata, id: kind === "copied-project" ? "copy-project" : original.metadata.id }, scenes: [scene], currentSceneId: scene.id };
			if (kind === "reopened") {
				const revision = editor.project.getSessionRevision();
				editor.project.closeProject();
				expect(editor.project.getSessionRevision()).toBeGreaterThan(revision);
			}
			editor.project.setActiveProject({ project: destination });
			editor.scenes.setScenes({ scenes: destination.scenes, activeSceneId: destination.currentSceneId });
		}
		editor.selection.clearSelection();
		editor.playback.seek({ time: sec(5) });
		refuseWithoutChanging(f);
		const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
		editor.selection.setSelectedElements({ elements: [{ trackId: before.main.id, elementId: before.main.elements[1].id }] });
		expect(editor.clipboard.paste()).toBe(true);
		expect(keys("opacity")).toEqual([[.5, 1], [1.5, .2], [3, 1], [4, .2]]);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(f.clipboard()).toEqual(f.oldClipboard);
	});
	test("deleted implicit source: Paste leaves the remaining timeline and Undo history intact", () => {
		const f = copied(), { editor } = f;
		const main = editor.scenes.getActiveScene().tracks.main;
		editor.timeline.deleteElements({ elements: [{ trackId: main.id, elementId: main.elements[1].id }] });
		editor.selection.clearSelection();
		editor.playback.seek({ time: sec(1) });
		refuseWithoutChanging(f);
	});
	test("explicit target exists but every copied key lies past its end: no empty Undo step", () => {
		const f = copied(), { editor } = f;
		const main = editor.scenes.getActiveScene().tracks.main;
		editor.selection.setSelectedElements({ elements: [{ trackId: main.id, elementId: main.elements[0].id }] });
		editor.playback.seek({ time: sec(5) });
		refuseWithoutChanging(f);
	});
});
