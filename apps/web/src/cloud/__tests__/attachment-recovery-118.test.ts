import { describe, expect, test } from "bun:test";
import path from "node:path";
import { withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";
import {
 assignRoleForMedia, canAddMoreAttachments, remainingSlotsForSpecs,
 reconcileAttachmentsForModel, reassignAttachmentRole, validateAttachments, mediaTypeOfSource,
 type AttachedItem, type AttachmentRoleSpec,
} from "../components/attachment-roles";

import { schemaAttachmentRoles, validateSchemaAttachments } from "../components/schema-form";
import { wsCatalog } from "@/wavespeed/gen-catalog";

const roles: AttachmentRoleSpec[] = [{ id: "image", label: "Source image", accept: ["image"], max: 1, required: true }];
const assets = [{ id: "a", type: "image" as const }, { id: "b", type: "image" as const }];
const item: AttachedItem = { uid: "original", roleId: "image", status: "ready", source: { from: "media", id: "a" } };
const live = (s: Parameters<typeof mediaTypeOfSource>[0]) => mediaTypeOfSource(s, assets);
const removed = (s: Parameters<typeof mediaTypeOfSource>[0]) => mediaTypeOfSource(s, assets.slice(1));

describe("118 attachment recovery", () => {
 test("removed media uses the same capacity policy for admission, assignment, and recovery", () => {
  const draft = reconcileAttachmentsForModel([item], roles, removed);
  expect(draft).toEqual([item]); // Keep source identity and implicit missing state for Undo/relink.
  expect(canAddMoreAttachments(draft, roles, removed)).toBe(true);
  expect(remainingSlotsForSpecs(draft, roles, removed)).toBe(1);
  expect(assignRoleForMedia("image", roles, draft, undefined, removed)).toEqual({ roleId: "image" });
  const next = [...draft, { uid: "new", roleId: "image", source: { from: "media" as const, id: "b" } }];
  const validation = validateAttachments(next, roles, removed);
  expect(validation.canSend).toBe(false);
  expect(validation.sendableByRole.image.map((a) => a.uid)).toEqual(["new"]);
  expect(validation.itemIssues.original).toBeTruthy();
  expect(canAddMoreAttachments(next, roles, removed)).toBe(false);
  expect(remainingSlotsForSpecs(next, roles, removed)).toBe(0);
  expect(assignRoleForMedia("image", roles, next, undefined, removed).roleId).toBeNull();
  expect(canAddMoreAttachments(draft, roles, live)).toBe(false);
  expect(assignRoleForMedia("image", roles, draft, undefined, live).roleId).toBeNull();
  expect(validateAttachments(next, roles, live).sendableByRole.image).toHaveLength(1);
  expect(validateAttachments(next.slice(1), roles, removed).canSend).toBe(true);
  expect(assignRoleForMedia("image", roles, [{ ...item, status: "missing" }], undefined, live)).toEqual({ roleId: "image" });
 });

 test("role reassignment does not displace or silently rewrite a missing source", () => {
  const pair = [{ ...item, roleId: "first" }, { uid: "new", roleId: "last", source: { from: "media" as const, id: "b" } }];
  const twoRoles = [{ ...roles[0], id: "first" }, { ...roles[0], id: "last" }];
  const next = reassignAttachmentRole(pair, "new", "first", twoRoles, removed);
  expect(next[0]).toEqual(pair[0]);
  expect(next[1]).toMatchObject({ uid: "new", roleId: "first" });
  expect(validateAttachments(next, twoRoles, removed).canSend).toBe(false);
  expect(next.map((a) => a.uid)).toEqual(["original", "new"]);
 });
});

const webRoot = path.resolve(import.meta.dir, "../../..");
const coreStub = `
const listeners = new Set();
const noop = () => () => {};
const original = [
 { id:"a",type:"image",name:"portrait-reference.png",file:new File(["a"],"portrait-reference.png",{type:"image/png"}) },
 { id:"b",type:"image",name:"replacement-reference.webp",file:new File(["b"],"replacement-reference.webp",{type:"image/webp"}) },
 { id:"v",type:"video",name:"interview-take.mp4",duration:12,file:new File(["v"],"interview-take.mp4",{type:"video/mp4"}) },
 { id:"s",type:"audio",name:"narrator-voice.wav",duration:7.5,file:new File(["s"],"narrator-voice.wav",{type:"audio/wav"}) }
];
let assets = [...original];
const emptyScene = { tracks:{main:{id:"main",elements:[]},overlay:[],audio:[]} };
const editor = {
 media:{getAssets:()=>assets,subscribe:(fn)=>{listeners.add(fn);return()=>listeners.delete(fn);}},
 scenes:{getActiveSceneOrNull:()=>emptyScene,subscribe:noop},
 timeline:{subscribe:noop},selection:{getSelectedElements:()=>[],subscribe:noop},
 playback:{getCurrentTime:()=>0,subscribe:noop},
 project:{getActiveOrNull:()=>null,subscribe:noop},
 renderer:{subscribe:noop},clipboard:{subscribe:noop},diagnostics:{subscribe:noop}
};
window.__media = {
 remove:(id)=>{assets=assets.filter(a=>a.id!==id);for(const fn of listeners)fn();},
 restore:()=>{assets=[...original];for(const fn of listeners)fn();}
};
export const EditorCore={getInstance:()=>editor};
`;

const entrySource = `
import React,{useState,useEffect} from "react";
import {createRoot} from "react-dom/client";
import {AttachmentComposer} from "@/cloud/components/attachment-composer";
import {mediaTypeOfSource,validateAttachments} from "@/cloud/components/attachment-roles";
import {useEditor} from "@/editor/use-editor";
import {setLanguage} from "@/i18n";
function App(){
 const [items,setItems]=useState([{uid:"original",roleId:"image",status:"ready",source:{from:"media",id:"a"}}]);
 const [kind,setKind]=useState("image");
 const [explicit,setExplicit]=useState(false);
 const [width,setWidth]=useState(260);
 const [compact,setCompact]=useState(false);
 const assets=useEditor(e=>e.media.getAssets(),["media"]);
 const roles=explicit?[{id:"image",label:"Source image",accept:["image"],max:1,required:true},{id:"mask_image",label:"Mask",accept:["image"],max:1,requiresExplicitRole:true}]:[{id:kind,label:kind==="video"?"Source clip":kind==="audio"?"Voice audio":"Source image",accept:[kind],max:1,required:true}];
 const validation=validateAttachments(items,roles,s=>mediaTypeOfSource(s,assets));
 useEffect(()=>{window.__ready=true;},[]);
 window.__api={setItems,setKind,setWidth,setCompact,setExplicit,setLang:setLanguage,getState:()=>({items,validation,assets:assets.map(a=>a.id)})};
 return <div style={{width,padding:8,boxSizing:"border-box"}} data-fixture-container="">
  <AttachmentComposer roles={roles} items={items} onChange={setItems} compact={compact}/>
  <button data-fixture-send="" disabled={!validation.canSend}>Generate</button>
 </div>
}
createRoot(document.getElementById("root")).render(<App/>);
`;
const stubs = {
 "@/core": coreStub,
 "@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", webRoot))};`,
 "@/wasm": "export const TICKS_PER_SECOND=1_000_000; export const mediaTimeToSeconds=({time})=>time/1_000_000;",
 "@/services/video-cache/service": "export class VideoCache { async getFrameAt(){return null;} clearAll(){} }",
};

test("controlled composer recovers deleted Media using the real plus picker, keeps warning and supports remove/replace", async () => {
 await withBrowserFixture({entrySource,stubs,width:720,height:600}, async ({evaluate,wait})=>{
  expect(await evaluate('document.querySelector("[data-attachment-chip]").getAttribute("data-attachment-status")')).toBe("ready");
  await evaluate('window.__media.remove("a")'); await wait(100);
  expect(await evaluate('document.querySelector("[data-attachment-chip]").getAttribute("data-attachment-status")')).toBe("missing");
  expect(await evaluate('document.querySelector("[data-fixture-send]").disabled')).toBe(true);
  expect(await evaluate('Boolean(document.querySelector("[data-attachment-add]"))')).toBe(true);
  await evaluate('document.querySelector("[data-attachment-add]").click()');await wait(80);
  await evaluate('document.querySelector("[data-picker-tab=media]").click()');await wait(60);
  await evaluate('document.querySelector("[data-picker-media=b]").click()');await wait(100);
  const recovered = await evaluate<any>('window.__api.getState()');
  console.log("ATT118 recovered",JSON.stringify(recovered));
  expect(recovered.items).toHaveLength(2);
  expect(recovered.items[0]).toMatchObject({uid:"original",source:{from:"media",id:"a"}});
  expect(recovered.items[1].source).toEqual({from:"media",id:"b"});
  expect(recovered.validation.canSend).toBe(false);
  expect(recovered.validation.sendableByRole.image).toHaveLength(1);
  expect(await evaluate('Boolean(document.querySelector("[data-attachment-error]"))')).toBe(false);
  expect(await evaluate('Boolean(document.querySelector("[data-attachment-add]"))')).toBe(false);
  await evaluate('window.__media.restore()');await wait(80);
  const restored=await evaluate<any>('window.__api.getState()');
  expect(restored.items).toHaveLength(2);
  expect(restored.validation.sendableByRole.image).toHaveLength(1);
  await evaluate('document.querySelector("[data-attachment-remove=original]").click()');await wait(80);
  expect(await evaluate('window.__api.getState().validation.canSend')).toBe(true);
  expect(await evaluate('window.__api.getState().assets.length')).toBe(4);
  // Missing reference replacement must preserve the chip uid and keep source media untouched.
  await evaluate('window.__media.remove("b")');await wait(60);
  const uid=await evaluate<string>('window.__api.getState().items[0].uid');
  await evaluate('document.querySelector("[data-attachment-replace]").click()');await wait(60);
  await evaluate('document.querySelector("[data-picker-tab=media]").click()');await wait(40);
  await evaluate('document.querySelector("[data-picker-media=a]").click()');await wait(80);
  const replaced=await evaluate<any>('window.__api.getState()');
  expect(replaced.items).toHaveLength(1);
  expect(replaced.items[0]).toMatchObject({uid,source:{from:"media",id:"a"},status:"ready"});
  expect(replaced.validation.canSend).toBe(true);
  expect(replaced.assets).toEqual(["a","v","s"]);
  await evaluate('window.__api.setItems([{uid:"paste-missing",roleId:"image",status:"ready",source:{from:"media",id:"a"}}]);window.__media.remove("a")');await wait(60);
  await evaluate('(()=>{const d=new DataTransfer();d.items.add(new File(["replacement"],"pasted-reference.png",{type:"image/png"}));document.querySelector("[data-attachment-composer]").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,clipboardData:d}));})()');await wait(100);
  const pasted=await evaluate<any>('window.__api.getState()');
  expect(pasted.items).toHaveLength(2);
  expect(pasted.items[0].uid).toBe("paste-missing");
  expect(pasted.items[1].source.from).toBe("file");
  expect(pasted.validation.canSend).toBe(false);
  expect(pasted.validation.sendableByRole.image.map((a:any)=>a.uid)).toEqual([pasted.items[1].uid]);
 });
},30000);

test("narrow attachment chips reserve readable filename width and wrap metadata, EN/RU and compact", async()=>{
 await withBrowserFixture({entrySource,stubs,width:720,height:600},async({evaluate,wait})=>{
  for(const lang of ["en","ru"]){
   await evaluate('window.__api.setLang('+JSON.stringify(lang)+')');await wait(40);
   for(const kind of ["image","video","audio"]){
    const source=kind==="video"?{from:"clip",mediaId:"v",elementId:"clip-v",type:"video",name:"interview-take.mp4",trim:{from:2,length:6}}
      :kind==="audio"?{from:"media",id:"s",trim:{from:1,length:5}}:{from:"media",id:"a"};
    await evaluate('window.__api.setKind('+JSON.stringify(kind)+');window.__api.setItems('+JSON.stringify([{uid:"geometry",roleId:kind,status:"ready",source}])+')');
    for(const compact of [false,true]){
     await evaluate('window.__api.setCompact('+compact+')');await wait(40);
     const g=await evaluate<any>('(()=>{const c=document.querySelector("[data-attachment-chip]"),n=c.querySelector("[data-attachment-name]"),a=[...c.querySelectorAll("button")];return {name:n.getBoundingClientRect().width,chip:c.getBoundingClientRect().width,height:c.getBoundingClientRect().height,overflow:c.scrollWidth>c.clientWidth+1,actionsInside:a.every(b=>b.getBoundingClientRect().right<=c.getBoundingClientRect().right+1),videos:c.querySelectorAll("video").length,title:n.title};})()');
     console.log("ATT118 geometry",JSON.stringify({lang,kind,compact,...g}));
     expect(g.name).toBeGreaterThanOrEqual(90);
     expect(g.overflow).toBe(false);
     expect(g.chip).toBeLessThanOrEqual(244);
     expect(g.height).toBeLessThanOrEqual(84);
     expect(g.actionsInside).toBe(true);
     expect(g.videos).toBe(0);
     expect(g.title.length).toBeGreaterThan(8);
    }
   }
  }
 });
},30000);


test("AI118-ROLE-01: generic add cannot approve optional mask/background semantics", () => {
 const catalog=wsCatalog("wavespeed");
 const flux=catalog.find(m=>m.id==="wavespeed-ai/flux-dev")!;
 const fluxRoles=schemaAttachmentRoles(flux);
 expect(fluxRoles.find(r=>r.id==="mask_image")?.requiresExplicitRole).toBe(true);
 expect(fluxRoles.find(r=>r.id==="image")?.requiresExplicitRole).toBe(false);
 const avatar=catalog.find(m=>m.id==="heygen/avatar-v")!;
 expect(schemaAttachmentRoles(avatar).find(r=>r.id==="background")?.requiresExplicitRole).toBe(true);
 const assignment=assignRoleForMedia("image",fluxRoles,[item],undefined,live);
 expect(assignment).toMatchObject({roleId:"mask_image",needsRole:true});
 const pending:AttachedItem={uid:"pending-mask",roleId:assignment.roleId!,needsRole:assignment.needsRole,status:"ready",source:{from:"media",id:"b"}};
 const draft=[item,pending];
 const blocked=validateSchemaAttachments(draft,flux,fluxRoles,live);
 expect(blocked.reconciled).toHaveLength(2);
 expect(blocked.validation.canSend).toBe(false);
 expect(blocked.validation.itemIssues["pending-mask"]).toBe("Choose role…");
 expect(blocked.validation.sendableByRole.mask_image).toHaveLength(0);
 expect(canAddMoreAttachments(draft,fluxRoles,live)).toBe(false); // Reserved pending slot prevents unlimited unresolved additions.
 const explicit=reassignAttachmentRole(draft,"pending-mask","mask_image",fluxRoles,live);
 expect(explicit[1].needsRole).toBeUndefined();
 const allowed=validateSchemaAttachments(explicit,flux,fluxRoles,live);
 expect(allowed.validation.canSend).toBe(true);
 expect(allowed.validation.sendableByRole.mask_image.map(i=>i.uid)).toEqual(["pending-mask"]);
 // Generic reconciliation (also used by remove and role-swap) must not bypass schema semantics.
 const overflow=reconcileAttachmentsForModel([item,{...pending,needsRole:undefined,roleId:"other"}],fluxRoles,live);
 expect(overflow[1].roleId).not.toBe("mask_image");
 expect(validateAttachments(overflow,fluxRoles,live).sendableByRole.mask_image).toHaveLength(0);
 // A swap into the occupied generic role must not make the displaced photo an implicit mask.
 const swapped=reassignAttachmentRole(draft,"pending-mask","image",fluxRoles,live);
 expect(swapped.find(i=>i.uid===item.uid)).toMatchObject({roleId:"mask_image",needsRole:true});
 expect(swapped.find(i=>i.uid==="pending-mask")?.needsRole).toBeUndefined();
 const swapValidation=validateSchemaAttachments(swapped,flux,fluxRoles,live).validation;
 expect(swapValidation.canSend).toBe(false);
 expect(swapValidation.sendableByRole.mask_image).toHaveLength(0);
 const swappedExplicit=reassignAttachmentRole(swapped,item.uid,"mask_image",fluxRoles,live);
 expect(validateSchemaAttachments(swappedExplicit,flux,fluxRoles,live).validation.canSend).toBe(true);
 // A pending source displaced into a generic role needs no semantic approval.
 const swapToMask=reassignAttachmentRole(draft,item.uid,"mask_image",fluxRoles,live);
 expect(swapToMask.find(i=>i.uid==="pending-mask")).toMatchObject({roleId:"image",needsRole:undefined});
 expect(validateSchemaAttachments(swapToMask,flux,fluxRoles,live).validation.canSend).toBe(true);
 // Explicit preferred-role callers can still intentionally create a mask.
 expect(assignRoleForMedia("image",fluxRoles,[item],"mask_image",live)).toEqual({roleId:"mask_image"});
});

test("ordinary plus shows a role choice and blocks send until Mask is explicitly selected",async()=>{
 await withBrowserFixture({entrySource,stubs,width:720,height:600},async({evaluate,wait})=>{
  await evaluate('window.__api.setExplicit(true)');await wait(50);
  await evaluate('document.querySelector("[data-attachment-add]").click()');await wait(70);
  await evaluate('document.querySelector("[data-picker-tab=media]").click()');await wait(50);
  await evaluate('document.querySelector("[data-picker-media=b]").click()');await wait(80);
  const pending=await evaluate<any>('window.__api.getState()');
  expect(pending.items).toHaveLength(2);
  expect(pending.items[1]).toMatchObject({roleId:"mask_image",needsRole:true});
  expect(pending.validation.canSend).toBe(false);
  expect(pending.validation.sendableByRole.mask_image).toHaveLength(0);
  expect(await evaluate('document.querySelector("[data-fixture-send]").disabled')).toBe(true);
  expect(await evaluate('document.querySelector("[data-attachment-status=incompatible] select").value')).toBe("");
  await evaluate('(()=>{const s=document.querySelector("[data-attachment-status=incompatible] select");s.value="mask_image";s.dispatchEvent(new Event("change",{bubbles:true}));})()');await wait(80);
  const approved=await evaluate<any>('window.__api.getState()');
  expect(approved.validation.canSend).toBe(true);
  expect(approved.items[1].needsRole).toBeUndefined();
  expect(approved.validation.sendableByRole.mask_image[0].source).toEqual({from:"media",id:"b"});
  expect(await evaluate('document.querySelector("[data-fixture-send]").disabled')).toBe(false);
  expect(approved.assets).toEqual(["a","b","v","s"]);
 });
},30000);
