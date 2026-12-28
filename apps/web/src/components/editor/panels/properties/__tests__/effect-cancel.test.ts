import {beforeAll,test,expect} from "bun:test";
import {installOpenCutWasm} from "@/commands/__tests__/wasm-setup";
import { labelScrub } from "@/components/editor/panels/properties/hooks/label-scrub";
import {cancelInteraction} from "@/editor/cancel-interaction";
beforeAll(async()=>{await installOpenCutWasm();});
for (const handle of ["label", "field"] as const) test(`cancelled ${handle} drag must keep the original effect keys`, async()=>{
 const {EditorCore}=await import("@/core");
 const {buildDefaultScene}=await import("@/timeline/scenes");
 const {buildElementFromMedia}=await import("@/timeline/element-utils");
 const {registerDefaultEffects}=await import("@/effects/definitions");
 const {discardEffectPreview}=await import("@/effects/components/effects-tab");
 const {effectsRegistry}=await import("@/effects/registry");
 const {buildEffectParamPath,getKeyframeAtTime,upsertPathKeyframe,resolveAnimationPathValueAtTime}=await import("@/animation");
 const {coerceParamValue,getParamChannelLayout}=await import("@/params");
 const {mediaTime}=await import("@/wasm");
 const sec=(s:number)=>mediaTime({ticks:Math.round(s*120000)});
 registerDefaultEffects();EditorCore.reset();const e=EditorCore.getInstance();e.save.stop();
 const scene=buildDefaultScene({name:"Effect scrub",isMain:true});
 e.project.setActiveProject({project:{metadata:{id:"fx-cancel",name:"QA",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[scene],currentSceneId:scene.id,settings:{fps:{numerator:30,denominator:1},canvasSize:{width:16,height:16},background:{type:"color",color:"#000"}},version:1} as never});
 e.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
 const trackId=scene.tracks.main.id;
 e.timeline.insertElement({element:buildElementFromMedia({mediaId:"qa",mediaType:"video",name:"QA",duration:sec(4),startTime:sec(0)}),placement:{mode:"explicit",trackId}});
 const elementId=e.scenes.getActiveScene().tracks.main.elements[0].id;
 const effectId=e.timeline.addClipEffect({trackId,elementId,effectType:"blur"});
 for(const at of [0,4]) e.timeline.upsertEffectParamKeyframe({trackId,elementId,effectId,paramKey:"intensity",time:sec(at),value:at===0?10:30});
 const clip=()=>e.scenes.getActiveScene().tracks.main.elements[0];
 const before=clip().animations;
 const path=buildEffectParamPath({effectId,paramKey:"intensity"});
 const localTime=sec(2);
 const param=effectsRegistry.get("blur").params[0];
 const value=Number(resolveAnimationPathValueAtTime({animations:before,propertyPath:path,localTime,fallbackValue:param.default}));
 const depth=e.command.depth();
 const scope=new EventTarget();const old=Object.getOwnPropertyDescriptor(globalThis,"document");
 Object.defineProperty(globalThis,"document",{configurable:true,value:scope});
 const onPreview=(next:number)=>e.timeline.previewElements({updates:[{trackId,elementId,updates:{animations:upsertPathKeyframe({animations:before,propertyPath:path,time:localTime,value:next,channelLayout:getParamChannelLayout({param}),coerceValue:({value})=>coerceParamValue({param,value})})}}]});
 try{
  // EffectParamRow's real cancel callback must drop the whole transaction: replaying the original
  // resolved value creates a new key at this playhead even though the interpolated value matches.
  const target = {} as HTMLElement;
  const commit = () => e.timeline.commitPreview();
  if (handle === "label") {
   const handler = labelScrub({value, perPixel:1, onPreview, onCommit:commit, onCancel:discardEffectPreview});
   handler!({button:0,clientX:0,currentTarget:target,preventDefault(){}} as never);
  } else {
   const { beginNumberScrub } = await import("@/components/ui/number-field");
   beginNumberScrub({event:{clientX:0}, startValue:value, target, dragSensitivity:"default", onScrub:onPreview, onScrubEnd:commit, onScrubCancel:discardEffectPreview});
  }
  scope.dispatchEvent(Object.assign(new Event("pointermove"),{movementX:5,clientX:5}));
  expect(e.timeline.isPreviewActive()).toBe(true);
  expect(cancelInteraction()).toBe(true);
  scope.dispatchEvent(new Event("pointerup"));
  e.timeline.commitPreview(); // later blur/commit by another field
  expect(getKeyframeAtTime({animations:clip().animations,propertyPath:path,time:localTime})).toBeNull();
  expect(e.command.depth()).toBe(depth);
 } finally { cancelInteraction(); if(old)Object.defineProperty(globalThis,"document",old);else Reflect.deleteProperty(globalThis,"document");}
});
