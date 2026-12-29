import { expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { GraphicElement, EffectElement, SceneTracks } from "@/timeline";
import type { MediaTime } from "@/wasm";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
await installOpenCutWasm();
const { EditorCore }=await import("@/core");
const { buildDefaultScene }=await import("@/timeline/scenes");
const { buildEffectElement }=await import("@/timeline/element-utils");
const { registerDefaultEffects, effectsRegistry }=await import("@/effects");
const { buildEffectParamPath, resolveEffectParamsAtTime, getKeyframeAtTime }=await import("@/animation");
const { buildScene }=await import("@/services/renderer/scene-builder");
const { resolveRenderTree }=await import("@/services/renderer/resolve");
const { GraphicNode }=await import("@/services/renderer/nodes/graphic-node");
const { EffectLayerNode }=await import("@/services/renderer/nodes/effect-layer-node");
const { ClipEffectsTab, StandaloneEffectTab, discardEffectPreview }=await import("@/effects/components/effects-tab");
const { addableLanes }=await import("@/timeline/keyframes/labels");
const { useKeyframedParamProperty }=await import("@/components/editor/panels/properties/hooks/use-keyframed-param-property");
const { storageService }=await import("@/services/storage/service");
(storageService as unknown as Record<string,unknown>).saveProject=async()=>{};
registerDefaultEffects();
const tick=(s:number)=>Math.round(s*120000) as MediaTime;
const canvas={width:320,height:180},renderer={...canvas,fps:{numerator:30,denominator:1}} as CanvasRenderer;
const builtin="#1f0d59";
const projectSetup=()=>{
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 const scene=buildDefaultScene({name:"RGBA FX",isMain:true});
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"RGBA FX",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[scene],currentSceneId:scene.id,settings:{fps:{numerator:30,denominator:1},canvasSize:canvas,background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
 const shape:GraphicElement={id:"shape",type:"graphic",definitionId:"rectangle",name:"Synthetic",startTime:tick(0),duration:tick(4),trimStart:tick(0),trimEnd:tick(0),params:{fill:"#808080"}};
 editor.timeline.insertElement({element:shape,placement:{mode:"auto",trackType:"graphic",newTrack:true}});
 const track=editor.scenes.getActiveScene().tracks.overlay.find(t=>t.type==="graphic")!;return {editor,trackId:track.id,elementId:track.elements[0].id};
};
const input=(html:string,label:string)=>html.match(new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`))?.[0]?.match(/value="([^"]*)"/)?.[1];
const row=(html:string,name:string)=>{const start=html.indexOf(`data-inspector-row="${name}"`);expect(start).toBeGreaterThanOrEqual(0);const end=html.indexOf("data-inspector-row=",start+1);return html.slice(start,end<0?undefined:end)};
for(const kind of ["clip","layer"] as const)test(`production ${kind} effect RGBA row shows and edits actual keyed color, not hidden base`,async()=>{
 const {editor,trackId,elementId}=projectSetup();let ref={trackId,elementId},effectId:string;
 if(kind==="layer"){
  const layer=buildEffectElement({effectType:"kadr.effect.duotone",startTime:tick(0)});editor.timeline.insertElement({element:{...layer,duration:tick(4)},placement:{mode:"auto",trackType:"effect",newTrack:true}});
  const track=editor.scenes.getActiveScene().tracks.overlay.find(t=>t.type==="effect")!;ref={trackId:track.id,elementId:track.elements[0].id};effectId=ref.elementId;
 }else effectId=editor.timeline.addClipEffect({...ref,effectType:"kadr.effect.duotone"})!;
 const read=()=>editor.timeline.getElementsWithTracks({elements:[ref]})[0].element as GraphicElement|EffectElement;
 const params=()=>{const e=read();return e.type==="effect"?e.params:e.effects!.find(f=>f.id===effectId)!.params};
 const path=buildEffectParamPath({effectId,paramKey:"shadows"}),definition=effectsRegistry.get("kadr.effect.duotone"),param=definition.params.find(p=>p.key==="shadows")!;
 const source=()=>resolveEffectParamsAtTime({effectId,params:params(),animations:read().animations,localTime:tick(1),paramDefinitions:definition.params}).shadows;
 editor.timeline.upsertKeyframes({keyframes:[{...ref,propertyPath:path,time:tick(0),value:"#ff0000"},{...ref,propertyPath:path,time:tick(2),value:"#0000ff"}]});
 expect(params().shadows).toBe(builtin);const initial=JSON.stringify(read());const depth=editor.command.depth();editor.playback.seek({time:tick(1)});
 const html=()=>renderToStaticMarkup(React.createElement(TooltipProvider,null,kind==="layer"?React.createElement(StandaloneEffectTab,{element:read() as EffectElement,trackId:ref.trackId}):React.createElement(ClipEffectsTab,{element:read() as GraphicElement,trackId:ref.trackId})));
 const renderUniforms=async(tracks:SceneTracks,isPreview:boolean)=>{
  const root=buildScene({tracks,mediaAssets:[],duration:tick(4),canvasSize:canvas,background:{type:"color",color:"#000000"},isPreview});
  const result=await resolveRenderTree({node:root,renderer,time:tick(1),strict:!isPreview});expect(result.issues).toEqual([]);
  const pass=kind==="layer"?(root.children.find(n=>n instanceof EffectLayerNode&&n.params.effectId===effectId) as InstanceType<typeof EffectLayerNode>).resolved?.passes.find(p=>p.shader==="kadr.effect.duotone"):(root.children.find(n=>n instanceof GraphicNode&&n.params.elementId===ref.elementId) as InstanceType<typeof GraphicNode>).resolved?.effectPasses.flat().find(p=>p.shader==="kadr.effect.duotone");
  return (pass!.uniforms.u_params as number[]).slice(0,3);
 };
 const initialRender=await renderUniforms(editor.scenes.getActiveScene().tracks,true);expect(await renderUniforms(editor.scenes.getActiveScene().tracks,false)).toEqual(initialRender);
 const expected=String(source()).replace(/^#/,"").toUpperCase(),loaded=html(),actual=input(loaded,"Shadows"),lanes=addableLanes(read(),new Set()).flatMap(g=>g.items),actualRow=row(loaded,"shadows");
 console.log("RGBA ROW",JSON.stringify({kind,base:params().shadows,resolved:source(),input:actual,render:initialRender,keyToggle:actualRow.includes("data-keyframe-toggle"),lane:lanes.some(l=>l.path===path)}));
 expect(actual).toBe(expected);expect(actualRow).toContain("data-keyframe-toggle");expect(actualRow).toContain('data-keyframe-step="prev"');expect(actualRow).toContain('data-keyframe-step="next"');expect(lanes).toContainEqual({path,label:"Shadows"});
 const hook=()=>{
  let captured:ReturnType<typeof useKeyframedParamProperty>|undefined;
  function Capture(){captured=useKeyframedParamProperty({param,...ref,animations:read().animations,propertyPath:path,localTime:tick(1),isPlayheadWithinElementRange:true,resolvedValue:source(),buildBaseUpdates:({value})=>{const e=read();return e.type==="effect"?{params:{...e.params,shadows:value}}:{effects:e.effects!.map(f=>f.id===effectId?{...f,params:{...f.params,shadows:value}}:f)}}});return null}
  renderToStaticMarkup(React.createElement(Capture));return captured!;
 };
 // The actual generic keyframe preview/commit handler used by this row
 // inserts into the composite channel without rewriting the saved base.
 hook().onPreview("#00ff00");expect(editor.timeline.isPreviewActive()).toBe(true);
 expect(input(html(),"Shadows")).toBe("00FF00");
 expect(await renderUniforms(editor.timeline.getPreviewTracks()!,true)).toEqual([0,1,0]);
 discardEffectPreview();expect(JSON.stringify(read())).toBe(initial);expect(editor.command.depth()).toBe(depth);
 const edit=hook();edit.onPreview("#00ff00");edit.onCommit();const committed=JSON.stringify(read());
 expect(params().shadows).toBe(builtin);expect(input(html(),"Shadows")).toBe("00FF00");expect(getKeyframeAtTime({animations:read().animations,propertyPath:path,time:tick(1)})).not.toBeNull();
 expect(await renderUniforms(editor.scenes.getActiveScene().tracks,true)).toEqual([0,1,0]);expect(await renderUniforms(editor.scenes.getActiveScene().tracks,false)).toEqual([0,1,0]);
 expect(editor.command.depth()).toBe(depth+1);
 hook().toggleKeyframe();expect(getKeyframeAtTime({animations:read().animations,propertyPath:path,time:tick(1)})).toBeNull();editor.command.undo();expect(JSON.stringify(read())).toBe(committed);
 hook().resetParam();expect(read().animations?.[path]).toBeUndefined();expect(params().shadows).toBe(builtin);editor.command.undo();expect(JSON.stringify(read())).toBe(committed);editor.command.undo();expect(JSON.stringify(read())).toBe(initial);
});
