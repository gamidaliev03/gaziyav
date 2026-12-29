import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ElementAnimations, ScalarChannel } from "@/animation/types";
import type { GraphicElement, SceneTracks, TScene } from "@/timeline/types";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import type { MediaTime } from "@/wasm";

await installOpenCutWasm();
const { TICKS_PER_SECOND: T } = await import("@/wasm");
const { COMPOSITION_DEF, configureTimebase, flattenCompositions } = await import("@/montage/flatten");
const { toParentTime } = await import("@/montage/compound-speed");
const { resolveAnimationPathValueAtTime } = await import("@/animation/resolve");
const { registerDefaultEffects } = await import("@/effects");
const { buildScene } = await import("@/services/renderer/scene-builder");
const { resolveRenderTree } = await import("@/services/renderer/resolve");
const { GraphicNode } = await import("@/services/renderer/nodes/graphic-node");
registerDefaultEffects();
configureTimebase(T);
const tick = (seconds: number) => Math.round(seconds * T) as MediaTime;
const canvas = { width: 1280, height: 720 };
const renderer = { ...canvas, fps: { numerator: 30, denominator: 1 } } as CanvasRenderer;
const graphic = (id: string, length: number, params: GraphicElement["params"] = {}): GraphicElement => ({
	id, name: id, type: "graphic", definitionId: "rectangle", startTime: tick(0), duration: tick(length),
	trimStart: tick(0), trimEnd: tick(0), params,
});
const holder = (id: string, sceneId: string, speed: number, length: number, start = 0, trim = 0): GraphicElement => ({
	...graphic(id, length, { sceneId, alpha: true, compound: true, "compound.rate": speed }),
	definitionId: COMPOSITION_DEF, startTime: tick(start), trimStart: tick(trim),
});
const tracks = (id: string, elements: GraphicElement[]): SceneTracks => ({
	overlay: [], main: { id, name: id, type: "video", muted: false, hidden: false, elements }, audio: [],
});
const childScene = (id: string, elements: GraphicElement[]): TScene => ({
	id, name: id, isMain: false, nested: true, tracks: tracks(id, elements), bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
});
const channel = (lo = 0.25, hi = 2.25): ScalarChannel => ({
	keys: [
		{ id: "k0", time: tick(0), value: lo, segmentToNext: "bezier", tangentMode: "broken", rightHandle: { dt: tick(1.2), dv: (hi - lo) * .05 } },
		{ id: "k1", time: tick(4), value: hi, segmentToNext: "linear", tangentMode: "broken", leftHandle: { dt: tick(-0.4), dv: (lo - hi) * .4 } },
	],
});
const colorPath = "effects.fx.params.exposure";
const withColor = (el: GraphicElement): GraphicElement => ({ ...el, effects: [{ id: "fx", type: "studio.color", enabled: true, params: { exposure: .25 } }], animations: { [colorPath]: channel() } });
async function exposureAt(flat: SceneTracks, current: number, isPreview: boolean): Promise<number> {
	const root = buildScene({ tracks: flat, canvasSize: canvas, mediaAssets: [], duration: tick(20), background: { type: "color", color: "#000000" }, isPreview });
	const result = await resolveRenderTree({ node: root, renderer, time: tick(current), strict: !isPreview });
	expect(result.issues).toEqual([]);
	const node = root.children.find(n => n instanceof GraphicNode && n.params.elementId === "shape") as InstanceType<typeof GraphicNode>;
	const pass = node.resolved?.effectPasses.flat().find(p => p.shader === "studio.color");
	expect(pass).toBeDefined();
	return (pass!.uniforms.u_params as number[])[0];
}

for (const { speed, clipped, nested } of [
	{ speed: 2, clipped: false, nested: false },
	{ speed: .5, clipped: false, nested: false },
	{ speed: 2, clipped: true, nested: false },
	{ speed: 2, clipped: false, nested: true },
]) {
	test(`actual compound Color Bezier curve retains source-frame shape at ${speed}× trim=${clipped} nested=${nested}`, async () => {
		const shape = graphic("shape", 4, { fill: "#777777" });
		const scenes = nested
			? [childScene("leaf", [shape]), childScene("inner", [withColor(holder("inner-c", "leaf", 1, 4))])]
			: [childScene("inner", [withColor(shape)])];
		const trim = clipped ? .5 : 0;
		const project = { tracks: tracks("main", [holder("outer", "inner", speed, (4 - trim) / speed, 5, trim / speed)]), scenes };
		const reference = { tracks: tracks("main", [holder("reference", "inner", 1, 4)]), scenes };
		const before = JSON.stringify(project);
		const flat = flattenCompositions(project).tracks;
		const normal = flattenCompositions(reference).tracks;
		for (const isPreview of [true, false]) {
			const pairs: number[][] = [];
			for (const sourceTime of [.75, 1.5, 2.5, 3.25]) {
				const expected = await exposureAt(normal, sourceTime, isPreview);
				const actual = await exposureAt(flat, 5 + (sourceTime - trim) / speed, isPreview);
				pairs.push([expected, actual]);
			}
			console.log(`${speed}× trim=${clipped} nested=${nested} preview=${isPreview}: ${JSON.stringify(pairs)}`);
			for (const [expected, actual] of pairs) expect(actual).toBeCloseTo(expected, 4);
		}
		expect(JSON.stringify(project)).toBe(before);
	});
}

test("time-scaled composite channels preserve Bezier handles and value offsets, discrete keys remain discrete", () => {
	const original: ElementAnimations = {
		"params.fill": { r: channel(0.1, .9), g: channel(0.0, .5), b: channel(.1,.2), a: channel(.6,1) },
		"params.switch": { keys: [{ id: "switch", time: tick(2), value: true }] },
	};
	const shape = { ...graphic("shape", 4, { fill: "#aaaaaa" }), animations: original };
	const snapshot = JSON.stringify(shape);
	for (const speed of [2, .5]) {
		const mapped = toParentTime(shape, holder("outer", "inner", speed, 4 / speed, 5), speed);
		const color = mapped.animations!["params.fill"] as Record<string, ScalarChannel>;
		const source = original["params.fill"] as Record<string, ScalarChannel>;
		for (const c of ["r", "g", "b", "a"]) {
			expect(color[c].keys[0].rightHandle).toEqual({ dt: tick(1.2 / speed), dv: source[c].keys[0].rightHandle!.dv });
			expect(color[c].keys[1].leftHandle).toEqual({ dt: tick(-0.4 / speed), dv: source[c].keys[1].leftHandle!.dv });
		}
		for (const sample of [.75, 1.5, 2.5, 3.25]) {
			const at = (animations: ElementAnimations, time: number) => resolveAnimationPathValueAtTime({ animations, propertyPath: "params.fill", localTime: tick(time), fallbackValue: "#aaaaaa" });
			expect(at(mapped.animations!, sample / speed)).toBe(at(original, sample));
		}
		expect(mapped.animations!["params.switch"]).toEqual({ keys: [{ id: "switch", time: tick(2 / speed), value: true }] });
	}
	expect(JSON.stringify(shape)).toBe(snapshot);
});

const { EditorCore } = await import("@/core");
const { setCompoundSpeed } = await import("@/timeline/compound");
const { storageService } = await import("@/services/storage/service");
(storageService as unknown as Record<string, unknown>).saveProject = async () => {};

for (const { speed, trimmed } of [{ speed: 2, trimmed: false }, { speed: .5, trimmed: false }, { speed: 2, trimmed: true }]) {
	test(`actual Speed command retains the compound's OWN Color keyframes and easing: ${speed}× trimmed=${trimmed}`, async () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const child = childScene("inner", [graphic("shape", trimmed ? 5 : 4, { fill: "#777777" })]);
		const compound = withColor(holder("outer", "inner", 1, 4, 0, trimmed ? 1 : 0));
		const main = { ...childScene("main", [compound]), isMain: true, nested: false };
		const scenes = [main, child];
		editor.project.setActiveProject({ project: {
			metadata: { id: "test-project", name: "Compound speed keys", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: main.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: canvas, background: { type: "color", color: "#000000" } },
			version: 1,
		} as unknown as import("@/project/types").TProject });
		editor.scenes.setScenes({ scenes, activeSceneId: main.id });
		editor.command.isRippleEnabled = false;
		const read = () => editor.scenes.getActiveScene().tracks.main.elements[0] as GraphicElement;
		const snapshot = () => JSON.stringify(editor.scenes.getScenes().map(scene => scene.tracks));
		const currentFlat = () => flattenCompositions({ tracks: editor.scenes.getActiveScene().tracks, scenes: editor.scenes.getScenes() }).tracks;
		const authored = snapshot(), beforeDepth = editor.command.depth();
		const normal = currentFlat();
		expect(setCompoundSpeed(editor, main.tracks.main.id, compound.id, speed)).toBe(true);
		const fast = currentFlat();
		expect(read().duration).toBe(tick(4 / speed));
		expect(read().trimStart).toBe(tick((trimmed ? 1 : 0) / speed));
		const mappedKeys = (read().animations![colorPath] as ScalarChannel).keys;
		const originalKeys = channel().keys;
		console.log(`own keys at ${speed}× trimmed=${trimmed}: ${JSON.stringify(mappedKeys)}`);
		expect(mappedKeys.map(k => [k.id, k.time, k.value])).toEqual(originalKeys.map(k => [k.id, Math.round(k.time / speed), k.value]));
		expect(mappedKeys[0].rightHandle).toEqual({ dt: tick(1.2 / speed), dv: originalKeys[0].rightHandle!.dv });
		expect(mappedKeys[1].leftHandle).toEqual({ dt: tick(-0.4 / speed), dv: originalKeys[1].leftHandle!.dv });
		for (const isPreview of [true, false]) {
			for (const s of [.75, 1.5, 2.5, 3.25]) expect(await exposureAt(fast, s / speed, isPreview)).toBeCloseTo(await exposureAt(normal, s, isPreview), 4);
		}
		const retimed = snapshot();
		expect(editor.command.depth()).toBe(beforeDepth + 1);
		editor.command.undo(); expect(snapshot()).toBe(authored);
		editor.command.redo(); expect(snapshot()).toBe(retimed);
		expect(setCompoundSpeed(editor, main.tracks.main.id, compound.id, 1)).toBe(true);
		expect((read().animations![colorPath] as ScalarChannel).keys).toEqual(originalKeys);
	});
}
