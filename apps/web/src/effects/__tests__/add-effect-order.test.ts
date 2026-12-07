import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ParamValues } from "@/params";
import type { VideoElement } from "@/timeline";

let core: typeof import("@/core");
let elements: typeof import("@/timeline/element-utils");
let commands: typeof import("@/commands/timeline");

const S = 120000;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	elements = await import("@/timeline/element-utils");
	commands = await import("@/commands/timeline");
	(await import("@/effects/definitions")).registerDefaultEffects();
});

function setup() {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "effect-order", name: "Effect order", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const trackId = editor.scenes.getActiveScene().tracks.main.id;
	const built = elements.buildElementFromMedia({ mediaId: "source", mediaType: "video", name: "Clip", duration: (4 * S) as never, startTime: 0 as never });
	editor.timeline.insertElement({ element: { ...built, sourceDuration: 4 * S } as never, placement: { mode: "explicit", trackId } as never });
	const inserted = editor.scenes.getActiveScene().tracks.main.elements.find((element) => element.name === "Clip");
	if (!inserted) throw new Error("the test clip was not inserted");
	const elementId = inserted.id;
	const clip = () => {
		const current = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] })[0]?.element;
		if (!current) throw new Error("the test clip disappeared");
		return current as VideoElement;
	};
	const add = (effectType: string, params?: ParamValues) =>
		editor.timeline.addClipEffect({ trackId, elementId, effectType, params });
	const effects = () => clip().effects ?? [];
	return { editor, trackId, elementId, clip, add, effects };
}

describe("the effect an added one lands on", () => {
	test("the colour correction of a clip that has one is updated, not doubled", () => {
		const { add, effects } = setup();
		add("studio.color");
		const first = effects()[0];
		if (!first) throw new Error("no colour effect");
		const id = add("studio.color", { look: "warm" });
		expect(effects().length).toBe(1);
		expect(effects()[0]?.id).toBe(first.id);
		expect(id).toBe(first.id);
		expect(effects()[0]?.params.look).toBe("warm");
	});

	test("a look dropped on a clip with a grade node goes before it", () => {
		const { add, effects } = setup();
		add("studio.grade");
		add("studio.color", { look: "warm" });
		expect(effects().map((effect) => effect.type)).toEqual(["studio.color", "studio.grade"]);
	});

	test("every other effect is its own link: a second one of the same kind never changes the first", () => {
		const { editor, trackId, elementId, add, effects } = setup();
		add("studio.lightLeak");
		const first = effects()[0];
		if (!first) throw new Error("no light leak");
		editor.command.execute({
			command: new commands.UpdateClipEffectParamsCommand({ trackId, elementId, effectId: first.id, params: { color: "#00ff00" } }),
		});
		const id = add("studio.lightLeak", { color: "#ff4f9a" });
		const links = effects();
		expect(links.map((effect) => effect.type)).toEqual(["studio.lightLeak", "studio.lightLeak"]);
		expect(links[0]?.id).not.toBe(links[1]?.id);
		// the id the caller gets is the new link, not the first one
		expect(id).toBe(links[1]?.id);
		expect(links[0]?.params.color).toBe("#00ff00");
		expect(links[1]?.params.color).toBe("#ff4f9a");
	});

	test("one undo takes the added link off, the first one stays", () => {
		const { editor, add, effects } = setup();
		add("studio.lightLeak");
		add("studio.lightLeak", { color: "#ff4f9a" });
		expect(effects().length).toBe(2);
		editor.command.undo();
		expect(effects().length).toBe(1);
		editor.command.redo();
		expect(effects().length).toBe(2);
	});
});
