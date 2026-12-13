import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { GraphicElement, SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline/types";
import type { TimelineTransition } from "@/transitions/types";

let coreMod: typeof import("@/core");
let wasmMod: typeof import("@/wasm");
let editsMod: typeof import("@/actions/timeline-edits");
let attrClipMod: typeof import("@/actions/attributes-clipboard");
let pipelineMod: typeof import("@/timeline/update-pipeline");
let compMod: typeof import("@/montage/compositions");
let orphanMod: typeof import("@/timeline/orphan-transitions");
let elemUtilsMod: typeof import("@/timeline/element-utils");
let scenesMod: typeof import("@/timeline/scenes");

beforeAll(async () => {
	await installOpenCutWasm();
	coreMod = await import("@/core");
	wasmMod = await import("@/wasm");
	editsMod = await import("@/actions/timeline-edits");
	attrClipMod = await import("@/actions/attributes-clipboard");
	pipelineMod = await import("@/timeline/update-pipeline");
	compMod = await import("@/montage/compositions");
	orphanMod = await import("@/timeline/orphan-transitions");
	elemUtilsMod = await import("@/timeline/element-utils");
	scenesMod = await import("@/timeline/scenes");
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});

const T = 120_000;
const sec = (s: number) => wasmMod.mediaTime({ ticks: Math.round(s * T) });

function setupProjectWithScenes(scenes: TScene[], mainId: string) {
	coreMod.EditorCore.reset();
	const editor = coreMod.EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "comp-test", name: "Comp Test", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: mainId,
			settings: {
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1920, height: 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: mainId });
	editor.command.isRippleEnabled = false;
	return editor;
}

function makeTitleScene(id: string, name: string, titleText: string): TScene {
	const scene = scenesMod.buildDefaultScene({ name, isMain: false });
	scene.id = id;
	scene.nested = true;
	const title = elemUtilsMod.buildTextElement({
		raw: {
			name: `Card-${titleText}`,
			duration: sec(2),
			params: { content: titleText },
		},
		startTime: sec(0),
	});
	if (title.type !== "text") {
		throw new Error("Expected text element");
	}
	scene.tracks.overlay = [
		{
			id: `${id}-text-track`,
			name: "Text",
			type: "text",
			hidden: false,
			elements: [{ ...title, id: `${id}-title` }],
		},
	];
	return scene;
}

function makeCompositionElement({
	id,
	name,
	sceneId,
	startTime,
	compound = true,
	extraParams = {},
}: {
	id: string;
	name: string;
	sceneId: string;
	startTime: import("@/wasm").MediaTime;
	compound?: boolean;
	extraParams?: Record<string, unknown>;
}): GraphicElement {
	return {
		id,
		type: "graphic",
		name,
		definitionId: compMod.COMPOSITION_DEF,
		startTime,
		duration: sec(2),
		trimStart: sec(0),
		trimEnd: sec(0),
		params: {
			sceneId,
			...(compound ? { compound: true } : {}),
			alpha: true,
			opacity: 1,
			"transform.positionX": 0,
			"transform.positionY": 0,
			"transform.scaleX": 1,
			"transform.scaleY": 1,
			"transform.rotate": 0,
			"shadow.enabled": false,
			"shadow.color": "#000000",
			"shadow.opacity": 60,
			"shadow.blur": 6,
			"shadow.distance": 4,
			"shadow.angle": 45,
			"shadow.spread": 0,
			...extraParams,
		} as GraphicElement["params"],
	};
}

describe("EDIT-03: protect composition identity and structural fields during Paste Attributes", () => {
	test("pasting Style-only or All-groups from Composition A onto Composition B preserves B's sceneId, descendants and media bindings across Undo/Redo", () => {
		for (const groups of [["style"] as const, [...editsMod.ALL_ATTRIBUTE_GROUPS]]) {
			const mainScene = scenesMod.buildDefaultScene({ name: "Main", isMain: true });
			const sceneA = makeTitleScene("scene-A", "Compound clip 1", "TITLE ALPHA");
			const sceneB = makeTitleScene("scene-B", "Compound clip 2", "TITLE BETA");

			const compA = makeCompositionElement({
				id: "comp-A",
				name: "Compound A",
				sceneId: "scene-A",
				startTime: sec(0),
				extraParams: {
					"shadow.enabled": true,
					"shadow.color": "#ff0055",
					"transform.positionX": 120,
					versions: '[{"n":1}]',
					version: 1,
					chat: '[{"role":"user","text":"secret"}]',
					lastPrompt: "secret prompt",
					provider: "fal",
					unknownRogueKey: "hijack",
				},
			});
			const compB = makeCompositionElement({
				id: "comp-B",
				name: "Compound B",
				sceneId: "scene-B",
				startTime: sec(3),
				extraParams: {
					"shadow.enabled": false,
					"shadow.color": "#000000",
					"transform.positionX": -40,
				},
			});

			mainScene.tracks.overlay = [
				{
					id: "comp-track",
					name: "Compositions",
					type: "graphic",
					hidden: false,
					elements: [compA, compB],
				},
			];

			const editor = setupProjectWithScenes([mainScene, sceneA, sceneB], mainScene.id);
			attrClipMod.rememberAttributes(compA);
			editor.selection.setSelectedElements({
				elements: [{ trackId: "comp-track", elementId: "comp-B" }],
			});

			const depthBefore = editor.command.depth();
			const changed = attrClipMod.pasteAttributes(editor, groups);
			expect(changed).toBe(1);
			expect(editor.command.depth()).toBe(depthBefore + 1);

			const getCompB = () =>
				(editor.scenes.getActiveScene().tracks.overlay[0].elements as GraphicElement[]).find(
					(e) => e.id === "comp-B",
				)!;

			const updatedB = getCompB();
			expect(updatedB.params.sceneId).toBe("scene-B");
			expect(updatedB.params.compound).toBe(true);
			expect(updatedB.params["shadow.enabled"]).toBe(true);
			expect(updatedB.params["shadow.color"]).toBe("#ff0055");
			expect(updatedB.params.versions).toBeUndefined();
			expect(updatedB.params.chat).toBeUndefined();
			expect(updatedB.params.lastPrompt).toBeUndefined();
			expect(updatedB.params.provider).toBeUndefined();
			expect(updatedB.params.unknownRogueKey).toBeUndefined();

			if (groups.length === 1) {
				// Style-only did not alter transform
				expect(updatedB.params["transform.positionX"]).toBe(-40);
			} else {
				expect(updatedB.params["transform.positionX"]).toBe(120);
			}

			// Flatten verifies two distinct scene graphs remain intact (ALPHA + BETA)
			const flatTexts = () =>
				compMod
					.flattenCompositions({
						tracks: editor.scenes.getActiveScene().tracks,
						scenes: editor.scenes.getScenes(),
					})
					.tracks.overlay.flatMap((t) =>
						(t.elements as TimelineElement[])
							.filter((e) => e.type === "text")
							.map((e) => e.params.content),
					)
					.sort();
			expect(flatTexts()).toEqual(["TITLE ALPHA", "TITLE BETA"]);

			// Undo & Redo preserve two independent scene graphs
			editor.command.undo();
			expect(getCompB().params.sceneId).toBe("scene-B");
			expect(getCompB().params["shadow.enabled"]).toBe(false);
			expect(flatTexts()).toEqual(["TITLE ALPHA", "TITLE BETA"]);

			editor.command.redo();
			expect(getCompB().params.sceneId).toBe("scene-B");
			expect(getCompB().params["shadow.enabled"]).toBe(true);
			expect(flatTexts()).toEqual(["TITLE ALPHA", "TITLE BETA"]);
		}
	});

	test("rejects gap flags, fitting flags, caption bindings and unsupported pairs with zero history entries; update-pipeline defends sceneId", () => {
		const mainScene = scenesMod.buildDefaultScene({ name: "Main", isMain: true });
		const textEl = elemUtilsMod.buildTextElement({
			raw: {
				name: "Caption",
				duration: sec(2),
				params: {
					content: "Hello world",
					"caption.words": "0 0.5",
					"caption.source": "speech-1",
					"design.sub": "Sub line",
					color: "#ffaa00",
					gap: true,
					fitFilm: true,
				},
			},
			startTime: sec(0),
		});
		const audioEl = elemUtilsMod.buildElementFromMedia({
			mediaId: "audio-1",
			mediaType: "audio",
			name: "Voice",
			duration: sec(2),
			startTime: sec(0),
		});
		if (textEl.type !== "text" || audioEl.type !== "audio") {
			throw new Error("Expected text and audio elements");
		}
		mainScene.tracks.overlay = [
			{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [{ ...textEl, id: "txt-1" }] },
		];
		mainScene.tracks.audio = [
			{ id: "t-aud", name: "Audio", type: "audio", muted: false, elements: [{ ...audioEl, id: "aud-1" }] },
		];

		const editor = setupProjectWithScenes([mainScene], mainScene.id);
		attrClipMod.rememberAttributes(mainScene.tracks.overlay[0].elements[0]);
		editor.selection.setSelectedElements({
			elements: [{ trackId: "t-aud", elementId: "aud-1" }],
		});

		const depth0 = editor.command.depth();
		// Text -> Audio with Style selected is an unsupported pair: zero mutations, zero history entries
		const report = attrClipMod.pasteAttributesWithReport(editor, ["style"]);
		expect(report).toEqual({ changedCount: 0, compatibleCount: 0, reason: "unsupported" });
		expect(editor.command.depth()).toBe(depth0);

		// Defense-in-depth in applyElementUpdate: direct rogue patch cannot overwrite composition sceneId
		const compB = makeCompositionElement({
			id: "comp-B",
			name: "B",
			sceneId: "scene-B",
			startTime: sec(0),
		});
		const defended = pipelineMod.applyElementUpdate({
			element: compB,
			patch: { params: { sceneId: "rogue-scene", compound: false, opacity: 0.5 } } as never,
			context: { tracks: mainScene.tracks, trackId: "t-text" },
		});
		expect(defended.params.sceneId).toBe("scene-B");
		expect(defended.params.compound).toBe(true);
		expect(defended.params.opacity).toBe(0.5);
	});
});

describe("EDIT-04: remap transition endpoints inside copied compositions", () => {
	function buildCompoundWithDissolve() {
		const mainScene = scenesMod.buildDefaultScene({ name: "Main", isMain: true });
		const childScene = makeTitleScene("nested-child", "Composition 2", "Nested Title");

		const innerScene = scenesMod.buildDefaultScene({ name: "Compound clip 1", isMain: false });
		innerScene.id = "inner-1";
		innerScene.nested = true;

		const shotA = {
			...elemUtilsMod.buildElementFromMedia({
				mediaId: "shot-A-media",
				mediaType: "video",
				name: "Shot A",
				duration: sec(1),
				startTime: sec(0),
			}),
			id: "shot-A",
			sourceDuration: sec(3),
			trimStart: sec(0),
			trimEnd: sec(2),
		};
		const shotB = {
			...elemUtilsMod.buildElementFromMedia({
				mediaId: "shot-B-media",
				mediaType: "video",
				name: "Shot B",
				duration: sec(1),
				startTime: sec(1),
			}),
			id: "shot-B",
			sourceDuration: sec(3),
			trimStart: sec(1),
			trimEnd: sec(1),
		};
		const dissolve: TimelineTransition = {
			id: "trans-orig",
			type: "gl.transition.fade",
			fromElementId: "shot-A",
			toElementId: "shot-B",
			duration: 36_000,
			params: { strength: 0.5 },
		};
		innerScene.tracks.main = {
			...innerScene.tracks.main,
			elements: [shotA as never, shotB as never],
			transitions: [dissolve],
		} as typeof innerScene.tracks.main;

		const nestedComp = makeCompositionElement({
			id: "nested-comp-el",
			name: "AI Composition 2",
			sceneId: "nested-child",
			startTime: sec(0),
			compound: false,
		});
		innerScene.tracks.overlay = [
			{
				id: "inner-overlay",
				name: "Overlay",
				type: "graphic",
				hidden: false,
				elements: [nestedComp],
			},
		];

		const parentComp = makeCompositionElement({
			id: "parent-comp",
			name: "Compound clip 1",
			sceneId: "inner-1",
			startTime: sec(0),
		});
		mainScene.tracks.overlay = [
			{
				id: "parent-overlay",
				name: "Overlay",
				type: "graphic",
				hidden: false,
				elements: [parentComp],
			},
		];

		const editor = setupProjectWithScenes([mainScene, innerScene, childScene], mainScene.id);
		return { editor, mainScene, innerScene, childScene };
	}

	const getTrackTransitions = (track: TimelineTrack): TimelineTransition[] =>
		(track as TimelineTrack & { transitions?: TimelineTransition[] }).transitions ?? [];

	test("clipboard copy & paste remaps transition endpoints, nested compositions and transition params independently; survives dropOrphanTransitions, undo and redo", () => {
		const { editor } = buildCompoundWithDissolve();
		const originalInnerSnapshot = JSON.stringify(
			editor.scenes.getScenes().find((s) => s.id === "inner-1"),
		);

		editor.selection.setSelectedElements({
			elements: [{ trackId: "parent-overlay", elementId: "parent-comp" }],
		});
		expect(editor.clipboard.copy()).toBe(true);
		expect(editor.clipboard.paste({ time: sec(3), mode: "insert" })).toBe(true);

		const mainOverlayClips = editor.scenes
			.getActiveScene()
			.tracks.overlay.flatMap((t) => t.elements as GraphicElement[])
			.filter((e) => compMod.isComposition(e));
		expect(mainOverlayClips).toHaveLength(2);

		const copyComp = mainOverlayClips.find((e) => e.id !== "parent-comp")!;
		const copySceneId = String(copyComp.params.sceneId);
		expect(copySceneId).not.toBe("inner-1");

		const copyScene = editor.scenes.getScenes().find((s) => s.id === copySceneId)!;
		expect(copyScene).toBeDefined();

		// Run dropOrphanTransitions explicitly on the cloned scene's tracks: 36,000-tick dissolve MUST survive!
		const cleanedCopyTracks = orphanMod.dropOrphanTransitions(copyScene.tracks);
		const copyTransitions = getTrackTransitions(cleanedCopyTracks.main);
		expect(copyTransitions).toHaveLength(1);
		expect(copyTransitions[0].duration).toBe(36_000);
		expect(copyTransitions[0].id).not.toBe("trans-orig");

		const [copyShotA, copyShotB] = cleanedCopyTracks.main.elements;
		expect(copyShotA.id).not.toBe("shot-A");
		expect(copyShotB.id).not.toBe("shot-B");
		expect(copyTransitions[0].fromElementId).toBe(copyShotA.id);
		expect(copyTransitions[0].toElementId).toBe(copyShotB.id);

		// Nested child composition inside the cloned compound ALSO points to its own cloned child scene
		const copyNestedComp = cleanedCopyTracks.overlay[0].elements[0] as GraphicElement;
		expect(copyNestedComp.params.sceneId).not.toBe("nested-child");
		expect(
			editor.scenes.getScenes().some((s) => s.id === String(copyNestedComp.params.sceneId)),
		).toBe(true);

		// Mutating transition params & trimming on the copy leaves the source byte-equivalent
		copyTransitions[0].params.strength = 0.95;
		expect(JSON.stringify(editor.scenes.getScenes().find((s) => s.id === "inner-1"))).toBe(
			originalInnerSnapshot,
		);

		// Undo removes only the clone; Redo restores stable IDs
		const pastedCompId = copyComp.id;
		editor.command.undo();
		expect(editor.scenes.getScenes().map((s) => s.id).sort()).toEqual(
			["inner-1", "nested-child", editor.scenes.getActiveScene().id].sort(),
		);

		editor.command.redo();
		const redoneClips = editor.scenes
			.getActiveScene()
			.tracks.overlay.flatMap((t) => t.elements as GraphicElement[])
			.filter((e) => compMod.isComposition(e));
		const redoneCopy = redoneClips.find((e) => e.id !== "parent-comp")!;
		expect(redoneCopy.id).toBe(pastedCompId);
		expect(String(redoneCopy.params.sceneId)).toBe(copySceneId);
	});

	test("option-drag / duplicate + edit-on-first-open (openComposition / withOwnScene) remaps transition endpoints identically", async () => {
		const { editor } = buildCompoundWithDissolve();

		// Duplicate the compound clip (creates a second sharer pointing at "inner-1")
		const duplicated = editor.timeline.duplicateElements({
			elements: [{ trackId: "parent-overlay", elementId: "parent-comp" }],
		});
		expect(duplicated).toHaveLength(1);

		const dupComp = editor.timeline.getElementsWithTracks({ elements: duplicated })[0]
			.element as GraphicElement;
		expect(dupComp.params.sceneId).toBe("inner-1");

		// Open the duplicated compound (triggers ensureOwnScene -> withOwnScene)
		await compMod.openComposition(dupComp, editor);
		const openedScene = editor.scenes.getActiveScene();
		expect(openedScene.id).not.toBe("inner-1");

		const cleaned = orphanMod.dropOrphanTransitions(openedScene.tracks);
		const transitions = getTrackTransitions(cleaned.main);
		expect(transitions).toHaveLength(1);
		expect(transitions[0].duration).toBe(36_000);
		expect(transitions[0].fromElementId).toBe(cleaned.main.elements[0].id);
		expect(transitions[0].toElementId).toBe(cleaned.main.elements[1].id);
		expect(transitions[0].fromElementId).not.toBe("shot-A");
	});
});
