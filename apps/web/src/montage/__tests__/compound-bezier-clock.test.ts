import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ElementAnimations, ScalarChannel } from "@/animation/types";
import type { GraphicElement, SceneTracks, TScene, TimelineElement } from "@/timeline/types";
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

const duotonePath="effects.duo.params.shadows";
const highlightsPath="effects.duo.params.highlights";
const lookPath="effects.fx.params.look";
const rgba=(r:[number,number],g:[number,number],b:[number,number])=>({r:channel(...r),g:channel(...g),b:channel(...b),a:channel(1,1)});
const compoundFx=(el:GraphicElement):GraphicElement=>({
 ...el,effects:[
  {id:"duo",type:"kadr.effect.duotone",enabled:true,params:{shadows:"#ff0000",highlights:"#00ff00"}},
  {id:"fx",type:"studio.color",enabled:true,params:{exposure:.25}},
 ],animations:{
  [duotonePath]:rgba([1,.05],[0,.8],[.1,1]),
  [highlightsPath]:rgba([.2,.9],[1,.1],[0,.8]),
  [colorPath]:channel(),
  [lookPath]:{keys:[{id:"look",time:tick(1),value:"none"}]},
 },
});
const childWithSharpen=(el:GraphicElement):GraphicElement=>({...el,effects:[{id:"sharp",type:"studio.sharpen",enabled:true,params:{amount:.65}}]});
async function compoundUniformsAt(flat:SceneTracks,current:number,isPreview:boolean){
 const root=buildScene({tracks:flat,canvasSize:canvas,mediaAssets:[],duration:tick(20),background:{type:"color",color:"#000000"},isPreview});
 const result=await resolveRenderTree({node:root,renderer,time:tick(current),strict:!isPreview});expect(result.issues).toEqual([]);
 const node=root.children.find(n=>n instanceof GraphicNode&&n.params.elementId==="shape") as InstanceType<typeof GraphicNode>;
 const passes=node.resolved!.effectPasses.flat();
 const read=(shader:string)=>Array.from(passes.find(p=>p.shader===shader)!.uniforms.u_params as number[]);
 return {duotone:read("kadr.effect.duotone"),scalar:read("studio.color")[0],sharp:read("studio.sharpen")[0],order:passes.map(p=>p.shader)};
}
const referenceShape=()=>{const x=childWithSharpen(graphic("shape",4,{fill:"#777777"})),p=compoundFx(x);return {...p,effects:[...x.effects!,...p.effects!]};};
function delayedCompound(nested:boolean,trim:number){
 const child=childWithSharpen({...graphic("shape",2.75,{fill:"#777777"}),startTime:tick(nested?.5:1.25)});
 const scenes=nested?[childScene("leaf",[child]),childScene("inner",[holder("middle","leaf",1,3.25,.75)])]:[childScene("inner",[child])];
 const outer=compoundFx(holder("outer","inner",1,4-trim,5,trim));
 return {tracks:tracks("main",[outer]),scenes,outer};
}
const sampleTimes=[1.5,2,2.75,3.25];
for(const v of [{nested:false,trim:0},{nested:true,trim:0},{nested:true,trim:.5}]){
 test(`actual delayed compound Duotone RGBA channels follow parent effect clock, nested=${v.nested}, trim=${v.trim}`,async()=>{
  const p=delayedCompound(v.nested,v.trim),authored=JSON.stringify(p),flattened=flattenCompositions({tracks:p.tracks,scenes:p.scenes}).tracks;
  const flatShape=[...flattened.main.elements,...flattened.overlay.flatMap(t=>t.elements as TimelineElement[])].find(e=>e.id==="shape") as GraphicElement;
  expect(flatShape.effects?.map(e=>e.type)).toEqual(["studio.sharpen","kadr.effect.duotone","studio.color"]);
  const reference=tracks("ref",[referenceShape()]);
  const pairs:{parentLocal:number;expected:number[];actual:number[];scalar:number[];isPreview:boolean}[]=[];
  for(const isPreview of [true,false])for(const local of sampleTimes){
   const expected=await compoundUniformsAt(reference,local,isPreview),actual=await compoundUniformsAt(flattened,5+local,isPreview);
   expect(actual.scalar).toBeCloseTo(expected.scalar,5);expect(actual.sharp).toBeCloseTo(.65,5);expect(actual.order).toEqual(expected.order);
   pairs.push({parentLocal:local,expected:expected.duotone,actual:actual.duotone,scalar:[expected.scalar,actual.scalar],isPreview});
  }
  console.log("COMPOSITE DUOTONE",JSON.stringify({nested:v.nested,trim:v.trim,pairs}));
  // Its own original IDs and relative Bezier handles travel unchanged; just
  // put every component key in the new child-local time, as the scalar keys are.
  const appended=flatShape.effects!.find(e=>e.type==="kadr.effect.duotone")!,color=flatShape.effects!.find(e=>e.type==="studio.color")!;
  const shift=p.outer.startTime-flatShape.startTime;
  for(const param of ["shadows","highlights"]){
   const source=p.outer.animations![`effects.duo.params.${param}`] as Record<string,ScalarChannel>,copied=flatShape.animations![`effects.${appended.id}.params.${param}`] as Record<string,ScalarChannel>;
   for(const key of ["r","g","b","a"])expect(copied[key].keys).toEqual(source[key].keys.map(k=>({...k,time:(k.time+shift) as MediaTime})));
  }
  expect(flatShape.animations![`effects.${color.id}.params.look`]).toEqual({keys:[{id:"look",time:(tick(1)+shift) as MediaTime,value:"none"}]});
  for(const pair of pairs)expect(pair.actual).toEqual(pair.expected);
  expect(JSON.stringify(p)).toBe(authored);
 });
}

const { dismissCompoundClips }=await import("@/timeline/compound");
test("actual nested Dismiss preserves parent Duotone RGBA clock, order and exact Undo/Redo",async()=>{
 const p=delayedCompound(true,0),main={...childScene("root",[p.outer]),isMain:true,nested:false},scenes=[main,...p.scenes];
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"Delayed compound Duotone",createdAt:new Date(0),updatedAt:new Date(0)},scenes,currentSceneId:main.id,settings:{fps:{numerator:30,denominator:1},canvasSize:canvas,background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes,activeSceneId:main.id});editor.selection.setSelectedElements({elements:[{trackId:main.tracks.main.id,elementId:p.outer.id}]});editor.command.isRippleEnabled=false;
 const snapshot=()=>JSON.stringify(editor.scenes.getScenes().map(s=>s.tracks));const old=snapshot(),depth=editor.command.depth();
 const actual=()=>flattenCompositions({tracks:editor.scenes.getActiveScene().tracks,scenes:editor.scenes.getScenes()}).tracks,reference=tracks("ref",[referenceShape()]);
 const initial=actual(),before=await Promise.all(sampleTimes.map(t=>compoundUniformsAt(initial,5+t,true)));
 expect(dismissCompoundClips(editor)).toBe("done");const firstDismiss=snapshot();const held=editor.scenes.getActiveScene().tracks.main.elements.find(e=>e.type==="graphic"&&e.id==="middle");expect(held).toBeDefined();
 const material=actual(),after=await Promise.all(sampleTimes.map(t=>compoundUniformsAt(material,5+t,false)));
 const expected=await Promise.all(sampleTimes.map(t=>compoundUniformsAt(reference,t,false)));
 console.log("COMPOSITE DISMISS",JSON.stringify({before:before.map(e=>e.duotone),after:after.map(e=>e.duotone),expected:expected.map(e=>e.duotone)}));
 expect(editor.command.depth()).toBe(depth+1);
 editor.command.undo();expect(snapshot()).toBe(old);editor.command.redo();expect(snapshot()).toBe(firstDismiss);
 expect(after).toEqual(expected);expect(before).toEqual(expected);
});
