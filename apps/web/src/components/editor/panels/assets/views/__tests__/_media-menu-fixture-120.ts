import { execFileSync } from "node:child_process";
import path from "node:path";
import { responsiveContextFixture120 } from "@/editor/__tests__/_responsive-context-fixture-120";

const WEB = path.resolve(import.meta.dir, "../../../../../../..");
const src = (file: string) => JSON.stringify(path.join(WEB, "src", file));
const originalHandover = src("generate/handover.ts");
const originalCanvas = src("nodes/components/open-canvas.ts");

/** Real MediaView, selection, draggable tiles, Radix menus, stores and EditorCore.
 * Only external action endpoints, media decode and unused dialogs are bounded.
 * Counts are work counts, deliberately not a claim about native input latency. */
export const mediaMenuFixture120 = {
	width: 1280,
	height: 720,
	sourceOverrides: process.env.MEDIA_MENU120_PHASE === "before" ? {
		[path.join(WEB, "src/components/editor/panels/assets/views/assets.tsx")]: execFileSync("git", ["show", "e669b301b8957844cfff78d2c13354fda16e6ce9:apps/web/src/components/editor/panels/assets/views/assets.tsx"], { cwd: WEB, encoding: "utf8" }),
	} : {},
	bodyHtml: responsiveContextFixture120.bodyHtml,
	stubs: {
		...responsiveContextFixture120.stubs,
		"@/generate/handover":
			"export * from " + originalHandover + ";import {handOptions as actual} from " + originalHandover + ";" +
			"export function handOptions(items){window.__metrics.handOptions++;window.__metrics.handItems+=items.length;return actual(items)}" +
			"export async function handOver(action,items){window.__actions.push({kind:'handover',action,ids:items.map(a=>a.id)})}",
		"@/nodes/components/open-canvas":
			"export * from " + originalCanvas + ";import {canvasChoicesFor as actual} from " + originalCanvas + ";" +
			"export function canvasChoicesFor(items){window.__metrics.canvasChoices++;return actual(items)}" +
			"export function openCanvasWith(items,chain){window.__actions.push({kind:'canvas',chain,ids:items.map(a=>a.mediaId)});return true}",
		"@/subtitles/media-captions": "export const watch=()=>{};export const subtitlesFromMediaFile=async()=>({placed:0});",
		"@/services/waveform-cache/service": "export const waveformCache={getSourceSummary:async()=>({amplitudes:new Float32Array([0,.5,1,.5]),sampleRate:48000,totalSamples:4,bucketSize:128}),clearAll(){},clearSource(){}};",
		"../source/source-monitor": "export function insertMediaIntoRow({assets}){window.__actions.push({kind:'insert',ids:assets.map(a=>a.id)})}",
		"@/generate/components/my-voices": "import React from 'react';export function AddVoiceDialog({open,file,onOpenChange}){return open?React.createElement('section',{'data-voice-dialog':file.name},React.createElement('button',{onClick:()=>onOpenChange(false)},'Close fixture voice dialog')):null}",
		"@/generate/components/media-clip-tools": "import React from 'react';export function MediaClipToolDialog({asset,kind,onClose}){return React.createElement('section',{'data-media-tool-dialog':kind,'data-asset-id':asset.id},React.createElement('button',{onClick:onClose},'Close fixture media tool'))}",
		"next/image": "import React from 'react';export default function Image({fill,unoptimized,...props}){return React.createElement('img',props)}",
	},
	entrySource: `
import React from "react";
import {createRoot} from "react-dom/client";
import {MediaView} from "@/components/editor/panels/assets/views/assets";
import {EditorCore} from "@/core";
import {buildDefaultScene} from "@/timeline/scenes";
import {mediaTime} from "@/wasm";
import {useAssetsPanelStore} from "@/components/editor/panels/assets/assets-panel-store";
import {useMediaGroupStore} from "@/components/editor/panels/assets/views/media-group-store";
import {useImportedSelection} from "@/components/editor/panels/assets/views/auto-place";
import {TooltipProvider} from "@/components/ui/tooltip";
import {setLanguage} from "@/i18n";
window.__errors=[];window.__requests=[];window.__actions=[];
const blank=()=>({getAssets:0,findCalls:0,findComparisons:0,handOptions:0,handItems:0,canvasChoices:0});
window.__metrics=blank();
addEventListener("error",e=>window.__errors.push(e.message));
addEventListener("unhandledrejection",e=>window.__errors.push(String(e.reason)));
window.fetch=(input)=>{window.__requests.push(typeof input==="string"?input:input.url);return Promise.reject(new Error("Unexpected fixture request"))};
document.documentElement.classList.add("dark");
document.documentElement.dataset.gzTheme="minimal";
document.documentElement.dataset.gzMaterial="minimal";
document.documentElement.dataset.gzMotion="reduced";
setLanguage("en");
const editor=EditorCore.getInstance();editor.save.stop();
const zero=mediaTime({ticks:0});
const scene=buildDefaultScene({name:"Media menu synthetic scene",isMain:true});
editor.project.setActiveProject({project:{metadata:{id:"qa-media-menu120",name:"Media menu fixture",createdAt:new Date(0),updatedAt:new Date(0),duration:zero},scenes:[scene],currentSceneId:scene.id,settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000000"}},version:31}});
editor.scenes.initializeScenes({scenes:[scene],currentSceneId:scene.id});
const art="data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#7b8697"/></svg>');
const assets=Array.from({length:64},(_,i)=>{
 const type=i<2?"image":i===2?"audio":"video";
 return {id:"media-"+String(i).padStart(3,"0"),name:"Take "+String(i).padStart(3,"0")+"."+({image:"png",audio:"wav",video:"mp4"})[type],type,file:new File(["qa"],"take-"+i+"."+({image:"png",audio:"wav",video:"mp4"})[type],{type:({image:"image/png",audio:"audio/wav",video:"video/mp4"})[type],lastModified:i}),url:type==="image"?art:"",width:1920,height:1080,duration:type==="image"?undefined:12,hasAudio:i!==3};
}).reverse();
editor.media.setAssets({assets});
editor.command.clear();editor.save.stop();
const getAssets=editor.media.getAssets.bind(editor.media),proxies=new WeakMap();
editor.media.getAssets=()=>{
 window.__metrics.getAssets++;
 const list=getAssets();let proxy=proxies.get(list);
 if(!proxy){proxy=new Proxy(list,{get(target,key,receiver){
  if(key==="find")return (predicate,thisArg)=>{window.__metrics.findCalls++;return target.find((value,index,array)=>{window.__metrics.findComparisons++;return predicate.call(thisArg,value,index,array)})};
  return Reflect.get(target,key,receiver)
 }});proxies.set(list,proxy)}
 return proxy
};
useAssetsPanelStore.setState({activeTab:"media",sections:{},lastSubTab:{},mediaViewMode:"grid",mediaSortBy:"name",mediaSortOrder:"asc",mediaReveal:null,mediaQuery:null});
useMediaGroupStore.setState({groupByKind:false,folded:[]});
useImportedSelection.setState({pick:null});
const root=createRoot(document.getElementById("root"));
window.__qa={
 reset:()=>{window.__metrics=blank();window.__actions=[]},
 selected:()=>[...document.querySelectorAll("[data-media-tile][aria-selected=true]")].map(n=>n.dataset.mediaTile),
 metrics:()=>({...window.__metrics}),
 click:(id,options={})=>{const node=document.querySelector('[data-media-tile="'+id+'"]');node.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,...options}))},
 rightDown:id=>{const node=document.querySelector('[data-media-tile="'+id+'"]');const r=node.getBoundingClientRect();node.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true,button:2,buttons:2,clientX:r.left+20,clientY:r.top+20}))},
 context:id=>{const node=document.querySelector('[data-media-tile="'+id+'"]');const r=node.getBoundingClientRect();node.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2,clientX:r.left+20,clientY:r.top+20}))},
 touchDown:id=>{const node=document.querySelector('[data-media-tile="'+id+'"]');const r=node.getBoundingClientRect();node.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,pointerType:"touch",pointerId:12,isPrimary:true,button:0,buttons:1,clientX:r.left+20,clientY:r.top+20}))},
 touchUp:id=>document.querySelector('[data-media-tile="'+id+'"]').dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerType:"touch",pointerId:12,isPrimary:true,button:0,buttons:0})),
 selectAll:()=>document.querySelector('[role=listbox]').dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,key:"a",code:"KeyA",metaKey:true})),
 menu:()=>[...document.querySelectorAll('[role=menuitem]')].map(n=>({label:n.textContent,hand:n.getAttribute("data-hand"),disabled:n.getAttribute("aria-disabled")})),
 invariant:()=>({tracks:editor.scenes.getActiveScene().tracks,undo:editor.command.canUndo(),redo:editor.command.canRedo(),timelineSelection:editor.selection.getSelectedElements(),time:editor.playback.getCurrentTime()}),
 unmount:()=>{root.unmount();editor.save.stop()}
};
root.render(<TooltipProvider><main className="bg-background text-foreground h-screen w-[720px] border-r"><MediaView/></main></TooltipProvider>);
window.__ready=true;
`,
};
