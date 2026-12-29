import { expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { GraphicElement, SceneTracks, TScene } from "@/timeline/types";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import type { AnyBaseNode } from "@/services/renderer/nodes/base-node";
import type { MediaTime } from "@/wasm";

await installOpenCutWasm();
const { TICKS_PER_SECOND: T } = await import("@/wasm");
const { COMPOSITION_DEF, configureTimebase, flattenCompositions } = await import("@/montage/flatten");
const { buildScene } = await import("@/services/renderer/scene-builder");
const { resolveRenderTree } = await import("@/services/renderer/resolve");
const { buildFrameDescriptor } = await import("@/services/renderer/compositor/frame-descriptor");
const { CompoundGroupNode } = await import("@/services/renderer/nodes/compound-group-node");
const { GraphicNode } = await import("@/services/renderer/nodes/graphic-node");
const { GROUP_SHADER } = await import("@/services/renderer/compound-group");
const { registerDefaultMasks, buildDefaultMaskInstance } = await import("@/masks");
registerDefaultMasks();
configureTimebase(T);
const ticks = (seconds: number) => Math.round(seconds * T) as MediaTime;
const canvas = { width: 1280, height: 720 };
const renderer = { ...canvas, fps: { numerator: 30, denominator: 1 } } as CanvasRenderer;
const graphic = (id: string, start: number, length: number, params: GraphicElement["params"]): GraphicElement => ({
	id, name: id, type: "graphic", definitionId: "rectangle", startTime: ticks(start), duration: ticks(length),
	trimStart: ticks(0), trimEnd: ticks(0), params,
});
const tracks = (id: string, elements: GraphicElement[]): SceneTracks => ({
	overlay: [], main: { id, name: id, type: "video", muted: false, hidden: false, elements }, audio: [],
});
const scene = (id: string, elements: GraphicElement[]): TScene => ({
	id, name: id, isMain: false, nested: true, tracks: tracks(id, elements), bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
});
function groups(node: AnyBaseNode): InstanceType<typeof CompoundGroupNode>[] {
	return [...(node instanceof CompoundGroupNode ? [node] : []), ...node.children.flatMap(groups)];
}
function graphicNodes(node: AnyBaseNode): InstanceType<typeof GraphicNode>[] {
	return [...(node instanceof GraphicNode ? [node] : []), ...node.children.flatMap(graphicNodes)];
}

// The raster surface is synthetic; the production scene graph, keyframes, intervals,
// mask and descriptor construction are exercised without a GPU/browser.
for (const { name, speed, trim, length, start, end, middle, position } of [
	{ name: "1× control", speed: 1, trim: 0, length: 6, start: 10.5, end: 14.5, middle: 12.5, position: 200 },
	{ name: "2×", speed: 2, trim: 0, length: 3, start: 10.25, end: 12.25, middle: 11.25, position: 200 },
	{ name: "0.5×", speed: 0.5, trim: 0, length: 12, start: 11, end: 19, middle: 15, position: 200 },
	{ name: "2× trimmed head", speed: 2, trim: 0.5, length: 2.5, start: 10, end: 11.75, middle: 11, position: 250 },
]) {
	test(`nested compound's mask uses the parent render clock: ${name}`, async () => {
		const shape = graphic("red-shape", 0, 4, { fill: "#dd2222", "transform.scaleX": 2, "transform.scaleY": 2 });
		const masked: GraphicElement = {
			...graphic("inner-mask", 0.5, 4, { sceneId: "leaf", compound: true, alpha: true, "transform.positionX": 0 }),
			definitionId: COMPOSITION_DEF,
			masks: [buildDefaultMaskInstance({ maskType: "ellipse", elementSize: canvas })],
			animations: { "transform.positionX": { keys: [
				{ id: "x0", time: ticks(0), value: 0, segmentToNext: "linear", tangentMode: "auto" },
				{ id: "x1", time: ticks(4), value: 400, segmentToNext: "linear", tangentMode: "auto" },
			] } },
		};
		const outer: GraphicElement = {
			...graphic("outer-compound", 10, length, { sceneId: "inner", compound: true, alpha: true, "compound.rate": speed }),
			definitionId: COMPOSITION_DEF, trimStart: ticks(trim), trimEnd: ticks(6 / speed - trim - length),
		};
		const original = { tracks: tracks("main", [outer]), scenes: [scene("inner", [masked]), scene("leaf", [shape])] };
		const before = JSON.stringify(original);
		const flat = flattenCompositions({ ...original, canvas }).tracks;
		const source = spyOn(GraphicNode.prototype, "getSource").mockReturnValue({ width: 512, height: 512 } as OffscreenCanvas);
		try {
			for (const isPreview of [true, false]) {
				const root = buildScene({ tracks: flat, canvasSize: canvas, mediaAssets: [], duration: ticks(10 + length), background: { type: "color", color: "#000000" }, isPreview });
				const [group] = groups(root);
				expect(group).toBeDefined();
				expect(graphicNodes(group)).toHaveLength(1);
				await resolveRenderTree({ node: root, renderer, time: ticks(middle), strict: !isPreview });
				const picture = graphicNodes(group)[0].resolved;
				expect(picture).not.toBeNull();
				const { frame } = await buildFrameDescriptor({ node: root, renderer, strict: !isPreview });
				const groupPass = frame.items.flatMap(item => item.type === "sceneTransition" ? item.effectPassGroups.flat() : []).find(pass => pass.shader === GROUP_SHADER);
				console.log(`${name} preview=${isPreview} at ${middle}s: mask=${!!groupPass}, group start=${group.params.compound.startTime/T}, end=${(group.params.compound.startTime+group.params.compound.duration)/T}, mask center=${group.resolved?.transform.centerX}`);
				expect(groupPass?.uniforms.u_params).toEqual([1, 0, 0, 0]);
				expect(group.resolved?.transform.centerX).toBeCloseTo(canvas.width / 2 + position, 2);
				for (const [time, active] of [[ticks(start)-1, false], [ticks(start), true], [ticks(end)-1, true], [ticks(end), false]] as const) {
					await resolveRenderTree({ node: root, renderer, time, strict: !isPreview });
					expect(Boolean(group.resolved)).toBe(active);
				}
			}
		} finally { source.mockRestore(); }
		expect(JSON.stringify(original)).toBe(before);
	});
}

// The group is the rectangle containing the entire compound. The ellipse has to
// be transformed with that rectangle, not left in the inner timeline's box.
for (const { name, speed, outerParams, outerAnimations, innerParams, innerAnimations, middle, expectedX, expectedY, expectedScale, expectedRotation } of [
	{
		name: "static translated, scaled, rotated parent", speed: 1,
		outerParams: { "transform.positionX": 180, "transform.positionY": -75, "transform.scaleX": 0.75, "transform.scaleY": 0.75, "transform.rotate": 30 },
		innerParams: { "transform.positionX": 120, "transform.positionY": 40, "transform.scaleX": 1.2, "transform.scaleY": 1.2, "transform.rotate": -10 },
		outerAnimations: undefined, innerAnimations: undefined, middle: 12.5,
		expectedX: 180 + 90 * Math.cos(Math.PI / 6) - 30 * Math.sin(Math.PI / 6),
		expectedY: -75 + 90 * Math.sin(Math.PI / 6) + 30 * Math.cos(Math.PI / 6),
		expectedScale: 0.9, expectedRotation: 20,
	},
	...([1, 2] as const).map(speed => ({
		name: `animated parent and child at ${speed}×`, speed,
		outerParams: { "transform.positionX": 0, "transform.scaleX": 1.1, "transform.scaleY": 1.1 },
		innerParams: { "transform.positionX": 0, "transform.positionY": 50 },
		outerAnimations: { "transform.positionX": { keys: [
			{ id: "p0", time: ticks(0), value: 0, segmentToNext: "linear" as const, tangentMode: "auto" as const },
			{ id: "p1", time: ticks(6 / speed), value: 300, segmentToNext: "linear" as const, tangentMode: "auto" as const },
		] } },
		innerAnimations: { "transform.positionX": { keys: [
			{ id: "c0", time: ticks(0), value: 0, segmentToNext: "linear" as const, tangentMode: "auto" as const },
			{ id: "c1", time: ticks(4), value: 200, segmentToNext: "linear" as const, tangentMode: "auto" as const },
		] } },
		middle: 10 + 2.5 / speed, expectedX: 125 + 100 * 1.1, expectedY: 55, expectedScale: 1.1, expectedRotation: 0,
	})),
]) {
	test(`nested compound's mask inherits the parent picture transform: ${name}`, async () => {
		const shape = graphic("red-shape", 0, 4, { fill: "#dd2222" });
		const masked: GraphicElement = {
			...graphic("inner-mask", 0.5, 4, { sceneId: "leaf", compound: true, alpha: true, ...innerParams }),
			definitionId: COMPOSITION_DEF,
			masks: [buildDefaultMaskInstance({ maskType: "ellipse", elementSize: canvas })],
			animations: innerAnimations,
		};
		const outer: GraphicElement = {
			...graphic("outer-compound", 10, 6 / speed, { sceneId: "inner", compound: true, alpha: true, "compound.rate": speed, ...outerParams }),
			definitionId: COMPOSITION_DEF,
			animations: outerAnimations,
		};
		const original = { tracks: tracks("main", [outer]), scenes: [scene("inner", [masked]), scene("leaf", [shape])] };
		const before = JSON.stringify(original);
		const flat = flattenCompositions({ ...original, canvas }).tracks;
		const source = spyOn(GraphicNode.prototype, "getSource").mockReturnValue({ width: 512, height: 512 } as OffscreenCanvas);
		try {
			for (const isPreview of [true, false]) {
				const root = buildScene({ tracks: flat, canvasSize: canvas, mediaAssets: [], duration: ticks(10 + 6 / speed), background: { type: "color", color: "#000000" }, isPreview });
				const [group] = groups(root);
				await resolveRenderTree({ node: root, renderer, time: ticks(middle), strict: !isPreview });
				const { frame } = await buildFrameDescriptor({ node: root, renderer, strict: !isPreview });
				const batch = frame.items.find(item => item.type === "sceneTransition");
				const picture = batch?.type === "sceneTransition" ? batch.from.find(item => item.type === "layer") : undefined;
				const drawn = picture?.type === "layer" ? picture.transform : undefined;
				const mask = group.resolved?.transform;
				console.log(`${name} preview=${isPreview}: picture=${JSON.stringify(drawn)}, mask=${JSON.stringify(mask)}`);
				expect(drawn).toBeDefined(); expect(mask).toBeDefined();
				// The position of the content was already right, and the mask must match it.
				expect(drawn!.centerX).toBeCloseTo(canvas.width / 2 + expectedX, 2);
				expect(drawn!.centerY).toBeCloseTo(canvas.height / 2 + expectedY, 2);
				expect(drawn!.rotationDegrees).toBeCloseTo(expectedRotation, 2);
				expect(mask!.centerX).toBeCloseTo(drawn!.centerX, 2);
				expect(mask!.centerY).toBeCloseTo(drawn!.centerY, 2);
				expect(mask!.rotationDegrees).toBeCloseTo(drawn!.rotationDegrees, 2);
				expect(mask!.width).toBeCloseTo(canvas.width * expectedScale, 2);
				expect(mask!.height).toBeCloseTo(canvas.height * expectedScale, 2);
			}
		} finally { source.mockRestore(); }
		expect(JSON.stringify(original)).toBe(before);
	});
}
