import { expect, test } from "bun:test";
import path from "node:path";
import { withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";

import {schemaAttachmentRoles} from "../components/schema-form";
import {wsCatalog} from "@/wavespeed/gen-catalog";
import {modalGenModelsFor} from "@/modal/gen-catalog";

const catalogRoles = {
 flux: schemaAttachmentRoles(wsCatalog("wavespeed").find(m=>m.id==="wavespeed-ai/flux-dev")!),
 text: schemaAttachmentRoles(modalGenModelsFor("image").find(m=>m.id==="modal/qwen-image-2.1")!),
 video: [{id:"video",label:"Source clip",accept:["video"],max:1,required:true}],
};
const webRoot = path.resolve(import.meta.dir, "../../..");
const core = `
const assets = [
 {id:"a",type:"image",name:"portrait-long-name-with-many-revisions-2026-final.png",file:new File(["a"],"portrait.png",{type:"image/png"})},
 {id:"b",type:"image",name:"reference-long-name-with-many-revisions-2026-final.png",file:new File(["b"],"reference.png",{type:"image/png"})},
 {id:"v",type:"video",name:"interview-long-name-with-many-revisions-2026-final.mp4",duration:120,file:new File(["v"],"interview.mp4",{type:"video/mp4"})}
];
const noop=()=>()=>{};
const scene={tracks:{main:{id:"main",elements:[]},overlay:[],audio:[]}};
const editor={media:{getAssets:()=>assets,subscribe:noop},
 scenes:{getActiveSceneOrNull:()=>scene,subscribe:noop},
 timeline:{subscribe:noop},selection:{getSelectedElements:()=>[],subscribe:noop},
 playback:{getCurrentTime:()=>0,subscribe:noop},project:{getActiveOrNull:()=>null,subscribe:noop},
 renderer:{subscribe:noop},clipboard:{subscribe:noop},diagnostics:{subscribe:noop}};
export const EditorCore={getInstance:()=>editor};
`;
const entry = `
import React,{useState,useEffect} from "react";
import {createRoot} from "react-dom/client";
import {AttachmentComposer} from "@/cloud/components/attachment-composer";
import {mediaTypeOfSource,reconcileAttachmentsForModel,validateAttachments} from "@/cloud/components/attachment-roles";
import {EditorCore} from "@/core";
import {setLanguage} from "@/i18n";
const catalogRoles=${JSON.stringify(catalogRoles)};
function App(){
 const [items,setItems]=useState([{uid:"a",roleId:"image",source:{from:"media",id:"a"},status:"ready"}]);
 const [model,setModel]=useState("flux");
 const [width,setWidth]=useState(260);
 const [compact,setCompact]=useState(false);
 const roles=catalogRoles[model];
 const resolve=s=>mediaTypeOfSource(s,EditorCore.getInstance().media.getAssets());
 const reconciled=reconcileAttachmentsForModel(items,roles,resolve);
 const result={reconciled,validation:validateAttachments(reconciled,roles,resolve)};
 useEffect(()=>{window.__ready=true},[]);
 window.__peer={setItems,setModel,setWidth,setCompact,setLang:setLanguage,getState:()=>({items,roles,...result})};
 return <div style={{width,padding:8,boxSizing:"border-box"}} data-peer-container="">
  <select aria-label="Fixture model" data-peer-model="" value={model} onChange={e=>setModel(e.target.value)}>
   <option value="flux">FLUX</option><option value="text">Text only</option><option value="video">Video only</option>
  </select>
  <AttachmentComposer roles={roles} items={result.reconciled} onChange={setItems} compact={compact}/>
  <button data-peer-send="" disabled={!result.validation.canSend}>Generate</button>
 </div>;
}
createRoot(document.getElementById("root")).render(<App/>);
`;
const stubs = {
 "@/core":core,
 "@hugeicons/core-free-icons":`export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons",webRoot))};`,
 "@/wasm":"export const TICKS_PER_SECOND=1_000_000;export const mediaTimeToSeconds=({time})=>time/1_000_000;",
 "@/services/video-cache/service":"export class VideoCache { async getFrameAt(){return null;} clearAll(){} }",
};

test("peer UI: ordinary plus -> text-only -> FLUX keeps both photos and requires the original explicit choice",async()=>{
 await withBrowserFixture({entrySource:entry,stubs,width:720,height:600},async({evaluate,wait})=>{
  await evaluate('document.querySelector("[data-attachment-add]").click()');await wait(100);
  await evaluate('document.querySelector("[data-picker-tab=media]").click()');await wait(70);
  await evaluate('document.querySelector("[data-picker-media=b]").click()');await wait(100);
  const before=await evaluate<any>('window.__peer.getState()');
  expect(before.items).toHaveLength(2);
  expect(before.items[1].needsRole).toBe(true);
  expect(before.validation.sendableByRole.mask_image).toHaveLength(0);
  await evaluate('(()=>{const s=document.querySelector("[data-peer-model]");s.value="text";s.dispatchEvent(new Event("change",{bubbles:true}))})()');await wait(80);
  const switched=await evaluate<any>('({state:window.__peer.getState(),disabled:document.querySelector("[data-peer-send]").disabled,roleSelectors:document.querySelectorAll("[data-attachment-role-select]").length,chips:[...document.querySelectorAll("[data-attachment-chip]")].map(c=>({uid:c.dataset.attachmentChip,status:c.dataset.attachmentStatus,text:c.textContent}))})');
  console.log("PEER118 browser text-only switch",JSON.stringify(switched));
  expect(switched.state.items).toHaveLength(2);
  expect(switched.roleSelectors).toBe(0);
  expect(switched.state.validation.sendableByRole).toEqual({});
  await evaluate('(()=>{const s=document.querySelector("[data-peer-model]");s.value="flux";s.dispatchEvent(new Event("change",{bubbles:true}))})()');await wait(80);
  const returned=await evaluate<any>('window.__peer.getState()');
  expect(returned.items.map((i:any)=>i.uid)).toEqual(before.items.map((i:any)=>i.uid));
  expect(returned.items[1].needsRole).toBe(true);
  expect(returned.validation.sendableByRole.mask_image).toHaveLength(0);
  expect(returned.validation.canSend).toBe(false);
  await evaluate('(()=>{const s=document.querySelector("[data-attachment-status=incompatible] select");s.value="mask_image";s.dispatchEvent(new Event("change",{bubbles:true}))})()');await wait(80);
  expect(await evaluate('window.__peer.getState().validation.canSend')).toBe(true);
  expect(switched.disabled).toBe(false);
 });
},30000);

test("peer narrow chip: long filenames, pending roles and long trims keep controls accessible in EN/RU",async()=>{
 await withBrowserFixture({entrySource:entry,stubs,width:720,height:600},async({evaluate,pressKey,wait})=>{
  for(const lang of ["en","ru"]) for(const compact of [false,true]) {
   await evaluate('window.__peer.setLang('+JSON.stringify(lang)+');window.__peer.setCompact('+compact+')');
   for(const state of ["pending","video"]) {
    const item=state==="pending"?{uid:"probe",roleId:"mask_image",needsRole:true,source:{from:"media",id:"b"},status:"ready"}:
     {uid:"probe",roleId:"video",source:{from:"media",id:"v",trim:{from:19.123,length:80.877}},status:"ready"};
    await evaluate('window.__peer.setModel('+JSON.stringify(state==="pending"?"flux":"video")+');window.__peer.setItems('+JSON.stringify([item])+')');await wait(60);
    const geo=await evaluate<any>('(()=>{const c=document.querySelector("[data-attachment-chip]"),n=c.querySelector("[data-attachment-name]");return {width:c.getBoundingClientRect().width,nameWidth:n.getBoundingClientRect().width,title:n.title,overflow:c.scrollWidth>c.clientWidth+1,controls:[...c.querySelectorAll("select,button")].map(x=>({name:x.getAttribute("aria-label"),tabIndex:x.tabIndex,inside:x.getBoundingClientRect().left>=c.getBoundingClientRect().left&&x.getBoundingClientRect().right<=c.getBoundingClientRect().right+1}))}})()');
    console.log("PEER118 narrow",JSON.stringify({lang,compact,state,...geo}));
    expect(geo.width).toBeLessThanOrEqual(244);
    expect(geo.nameWidth).toBeGreaterThanOrEqual(90);
    expect(geo.title).toContain("long-name");
    expect(geo.overflow).toBe(false);
    expect(geo.controls.every((c:any)=>c.name&&c.tabIndex>=0&&c.inside)).toBe(true);
    await evaluate('document.querySelector("[data-attachment-replace]").focus()');
    await pressKey("Tab","Tab",9);
    expect(await evaluate('document.activeElement.hasAttribute("data-attachment-remove")')).toBe(true);
   }
  }
 });
},30000);
