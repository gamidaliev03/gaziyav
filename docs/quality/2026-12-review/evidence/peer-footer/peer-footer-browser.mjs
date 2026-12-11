#!/usr/bin/env bun
// Dept10 independent footer review. Reuses Dept02/04 fixture infrastructure; all probes are separately authored.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const repo=process.env.GAZIYAV_REPO_ROOT||path.resolve(import.meta.dir,"../../../../..");
const sourcePath=path.join(repo,"docs/quality/2026-12-review/evidence/dept02/qa-tools-browser.mjs");
let source=fs.readFileSync(sourcePath,"utf8");
const marker="\t// =========================================================================\n\t// PROBE 1 (RISK #8)";
const start=source.indexOf(marker),end=source.lastIndexOf("\n} finally {");
if(start<0||end<0)throw new Error("Dept02 host markers changed; review the adapter");
source=source.slice(0,start)+fs.readFileSync(new URL("./peer-footer.probes.mjs",import.meta.url),"utf8")+source.slice(end);
source=source.replace('(window as any).__mediaFake = null;', `
(window as any).__peerVoiceRun = (stage: string, progress = 0) => {
 useGenerateStore.setState({running:{voice:{stage,progress,cancel:()=>useGenerateStore.setState({running:{}})}}});
};
(window as any).__peerVoiceTake = () => {
 useGenerateStore.setState({results:[{id:"peer-saved.wav",kind:"voice",name:"Saved voice.wav",projectId:PROJECT_ID}]});
};
(window as any).__peerMediaAsset = () => EditorCore.getInstance().media.getAssets()[0];
(window as any).__mediaFake = null;`);
source=source.replace('import { useGenerateStore } from "@/generate/run";', `
import { useGenerateStore, useDraft } from "@/generate/run";
import { useTranslatorResults, useTranslatorActivityField, translatorControls } from "@/generate/components/translator-session";
`);
source=source.replace('function QaShell({', `
function PeerControls(){
 const [,setStage]=useTranslatorActivityField(PROJECT_ID,"stage");
 const [,setError]=useTranslatorActivityField(PROJECT_ID,"error");
 const [,setDubStage]=useTranslatorActivityField(PROJECT_ID,"mediaDubStage");
 const [,setDubbing]=useTranslatorActivityField(PROJECT_ID,"dubbing");
 const [,setHeard]=useDraft<any>("translator.heard",null);
 const [,setText]=useDraft("translator.text","");
 (window as any).__peerTranslatorHeard=()=>{
  setHeard({text:"Independent translated speech",language:"en",original:"Original speech",from:"ru",at:0,span:3});
  setText("Independent translated speech");
 };
 (window as any).__peerTranslatorDub=(value:string|null,pendingOnly=false)=>{
  const c=translatorControls(PROJECT_ID);c.dubStarted=c.intent.current;
  c.dub.current=value||pendingOnly?new AbortController():null;
  setDubbing(!!value||pendingOnly);setDubStage(value);
 };
 (window as any).__peerTranslatorDubAborted=()=>translatorControls(PROJECT_ID).dub.current?.signal.aborted;
 (window as any).__peerTranslatorTake=()=>useTranslatorResults.getState().add(PROJECT_ID,{assetId:ASSET_VIDEO_ID,meta:["Independent saved take"]});
 (window as any).__peerTranslatorStage=(value:string|null)=>{
  const c=translatorControls(PROJECT_ID);c.translationStarted=c.context.current;
  c.translation.current=value?new AbortController():null;setStage(value);
 };
 (window as any).__peerTranslatorError=(value:string|null)=>setError(value);
 (window as any).__peerTranslatorAborted=()=>translatorControls(PROJECT_ID).translation.current?.signal.aborted;
 (window as any).__peerLipsyncTake=()=>useStudioStore.setState({versions:{
  [PROJECT_ID+"|peer"]:[{assetId:ASSET_VIDEO_ID,name:"Independent saved take",model:"TBDub",createdAt:0,length:6}]
 }});
 return null;
}
function QaShell({`);
source=source.replace('<TooltipProvider>', '<TooltipProvider><PeerControls />');
source=source.replace("error,\n\t\t\t\tstartedAt: Date.now(),", "error,\n\t\t\t\tretry: () => { (window as any).__peerRetryCalls = ((window as any).__peerRetryCalls || 0) + 1; },\n\t\t\t\tstartedAt: Date.now(),");
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"gaziyav-peer-tools-"));
const entry=path.join(temp,"host.mjs");fs.writeFileSync(entry,source);
try{
 const out=spawnSync(process.execPath,[entry],{stdio:"inherit",env:{...process.env,
  GAZIYAV_REPO_ROOT:repo,
  GAZIYAV_QA_EVIDENCE:process.env.GAZIYAV_QA_EVIDENCE||path.join(repo,"docs/quality/2026-12-review/evidence/peer-footer/run")
 }});
 if(out.error)throw out.error;
 process.exitCode=out.status??1;
}finally{fs.rmSync(temp,{recursive:true,force:true});}
