// Runs ONLY on a disposable Windows GitHub-hosted runner, through the actual packaged .exe.
// No user profile, provider or credentials; a real built-in sample and native window close/reopen.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import {spawn,spawnSync,execFileSync} from "node:child_process";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import verifier from "./export-verify.cjs";
assert(process.platform==="win32"&&process.arch==="x64"&&process.env.GITHUB_ACTIONS==="true","Windows x64 CI only");
const [exe,out,previousExe]=process.argv.slice(2).map(p=>path.resolve(p));
if(previousExe) assert(fs.existsSync(previousExe)&&path.basename(previousExe)==="Gaziyav.exe"&&path.dirname(previousExe)!==path.dirname(exe),"Distinct earlier portable app required");
assert(fs.existsSync(exe)&&path.basename(exe)==="Gaziyav.exe");
fs.mkdirSync(out,{recursive:true});
const run=fs.mkdtempSync(path.join(out,"portable-")),profile=path.join(run,"profile");
fs.mkdirSync(profile);
const nap=ms=>new Promise(r=>setTimeout(r,ms));
const freePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.once("error",reject);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const denied=http.createServer((req,res)=>res.writeHead(403).end("CI has no external network forwarding"));
denied.on("connect",(_req,socket)=>socket.destroy());denied.on("upgrade",(_req,socket)=>socket.destroy());
await new Promise(r=>denied.listen(0,"127.0.0.1",r));
const proxy=denied.address().port,origin="http://127.0.0.1:47931",checks=[];
let child,ws;
function record(name,ok,detail){
  checks.push({name,ok:!!ok,detail});fs.writeFileSync(path.join(run,"checks.json"),JSON.stringify(checks,null,2));
  console.log(ok?"PASS":"FAIL",name,JSON.stringify(detail));assert(ok,name);
}
async function retry(fn,ms=120000,label="condition"){
  const end=Date.now()+ms;let last;
  while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await nap(150);}
  throw Error("Timed out: "+label+" "+(last?.message??""));
}
function lifecycle(pid){
  const file=path.join(run,"native-lifecycle.jsonl");
  if(!fs.existsSync(file))return [];
  return fs.readFileSync(file,"utf8").split("\n").filter(Boolean).flatMap(line=>{
    try{const value=JSON.parse(line);return value.pid===pid?[value]:[];}catch{return [];}
  });
}
async function launch(executable=exe){
  const port=await freePort();
  child=spawn(executable,["--gaziyav-ci","--remote-debugging-port="+port,"--disable-background-networking","--disable-component-update","--disable-quic","--force-webrtc-ip-handling-policy=disable_non_proxied_udp","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost","--proxy-server=http://127.0.0.1:"+proxy,"--proxy-bypass-list=<-loopback>;127.0.0.1:47931"],{env:{...process.env,GAZIYAV_CI_PROFILE:profile},stdio:"ignore"});
  const target=await retry(async()=>{
    if(child.exitCode!==null) throw Error("Windows executable exited "+child.exitCode);
    const pages=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();
    return pages.find(t=>t.type==="page"&&t.url===origin+"/editor/");
  },120000,"actual Electron editor window");
  const debug=new URL(target.webSocketDebuggerUrl);
  assert.equal(debug.host,"127.0.0.1:"+port);assert.equal(debug.protocol,"ws:");
  ws=new WebSocket(debug);
  await new Promise((r,j)=>{ws.addEventListener("open",r,{once:true});ws.addEventListener("error",j,{once:true});});
  const pending=new Map(),errors=[];let seq=0;
  ws.addEventListener("message",event=>{
    const m=JSON.parse(event.data);
    if(m.method==="Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if(pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error("DevTools timeout "+method));},15000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });
  const read=async expression=>{const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
  await send("Runtime.enable");await send("Page.enable");
  await retry(()=>read('document.documentElement.dataset.demoReady === "1" && !!document.querySelector("[data-timeline-element-id]")'),180000,"built-in sample");
  const snapshot=()=>read(`(()=>{const e=window.__studioBridge.editor(),t=e.scenes.getActiveScene().tracks;return {project:e.project.getActive().metadata.id,tick:window.__studioBridge.ticksPerSecond(),time:e.playback.getCurrentTime(),main:t.main.elements.map(c=>({id:c.id,from:c.startTime,duration:c.duration,media:c.mediaId,trimStart:c.trimStart,trimEnd:c.trimEnd})),audio:t.audio.flatMap(x=>x.elements).length,overlay:t.overlay.flatMap(x=>x.elements).length};})()`);
  const click=async p=>{
    await send("Input.dispatchMouseEvent",{type:"mouseMoved",x:p.x,y:p.y});
    await send("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",buttons:1,clickCount:1,x:p.x,y:p.y});
    await send("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",buttons:0,clickCount:1,x:p.x,y:p.y});
    await nap(220);
  };
  const key=async (k,code,modifiers)=>{const base={key:k,code,modifiers,windowsVirtualKeyCode:k.toUpperCase().charCodeAt(0)};await send("Input.dispatchKeyEvent",{...base,type:"keyDown"});await send("Input.dispatchKeyEvent",{...base,type:"keyUp"});await nap(300);};
  const shot=async file=>fs.writeFileSync(path.join(run,file),(Buffer.from((await send("Page.captureScreenshot",{format:"png"})).data,"base64")));
  return {read,send,snapshot,click,key,shot,errors};
}
async function ordinaryExport(p,prior) {
  const name="gaziyav-windows-smoke",downloads=path.join(run,"downloads"),file=path.join(downloads,name+".mp4");
  fs.mkdirSync(downloads,{recursive:true});
  assert(!fs.existsSync(file),"Export scratch must be empty");
  const expected=await p.read(`(()=>{const e=window.__studioBridge.editor(),s=e.project.getActive().settings;const f=s.fps;const rate=typeof f==="number"?{numerator:f,denominator:1}:f;return {project:e.project.getActive().metadata.id,durationTicks:e.timeline.getTotalDuration(),ticksPerSecond:window.__studioBridge.ticksPerSecond(),numerator:rate.numerator,denominator:rate.denominator,width:s.canvasSize.width,height:s.canvasSize.height};})()`);
  assert.equal(expected.project,prior.project,"Export the same actually edited project");
  verifier.expectedFrames(expected); // refuse unknown/noninteger timebase rather than guess
  const visiblePoint=async selector=>{
    const point=await p.read(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;e.scrollIntoView({block:"nearest",inline:"nearest"});const r=e.getBoundingClientRect(),x=r.x+r.width*.5,y=r.y+r.height*.5,h=document.elementFromPoint(x,y);return r.width>0&&r.height>0&&h&&(h===e||e.contains(h))?{x,y}:null;})()`);
    assert(point,"Missing or covered export control "+selector);return point;
  };
  await p.click(await visiblePoint("[data-demo-export]"));
  await retry(()=>p.read('!!document.querySelector("[data-browser-export-dialog] [data-export-confirm]")'),15000,"actual export dialog");
  await p.click(await visiblePoint("[data-export-filename]"));
  await p.key("a","KeyA",2);
  await p.send("Input.insertText",{text:name});
  await nap(150);
  const settings=await p.read(`(()=>({name:document.querySelector("[data-export-filename]")?.value,format:document.querySelector("[data-export-format]")?.textContent,video:document.querySelector('[data-export-tab="video"]')?.getAttribute("aria-selected"),picker:typeof window.showSaveFilePicker==="function"}))()`);
  record("ordinary UI prepared a browser-download MP4 video export",settings.name===name&&/MP4/.test(settings.format||"")&&settings.video==="true"&&settings.picker===false,{settings,expected,mode:"browser-download"});
  assert(await p.read('isSecureContext&&typeof navigator.storage.getDirectory==="function"'),"OPFS capability remains present");
  await p.shot("04-export-dialog.png");

  // Test the real, default portable runtime: the ordinary browser download uses Electron's will-download flow.
  // Never stub the save picker or renderer, and never extract media bytes out of DevTools.
  const readExport=()=>p.read(`(()=>{const e=window.__demoExport,s=window.__studioBridge.editor().project.getExportState();return {meta:e?{bytes:e.bytes,length:e.length,size:e.size,format:e.format,toDisk:e.toDisk,seconds:e.seconds}:null,render:{isExporting:s.isExporting,progress:s.progress,etaSeconds:s.etaSeconds,result:s.result?{success:s.result.success,cancelled:s.result.cancelled,error:s.result.error}:null},dialog:!!document.querySelector("[data-browser-export-dialog]"),toasts:[...document.querySelectorAll("[data-sonner-toast]")].map(e=>e.textContent?.slice(0,500)),picker:typeof window.showSaveFilePicker==="function"};})()`);
  let lastState=null,lastReport=0;
  const diagnostic=()=>({mode:"browser-download",settings,expected,lastState,rendererErrors:p.errors.slice(-15),downloadFiles:fs.readdirSync(downloads,{withFileTypes:true}).filter(e=>e.isFile()).map(e=>({name:e.name,size:fs.statSync(path.join(downloads,e.name)).size}))});
  try {
    await p.click(await visiblePoint("[data-export-confirm]"));
    await p.shot("05-after-export-click.png").catch(()=>{});
    // Read metadata only to know export completed. The bytes must arrive through a genuine file save/download.
    const result=await retry(async()=>{
      lastState=await readExport();
      if(Date.now()-lastReport>=15000){
        lastReport=Date.now();
        console.log("EXPORT STATE",JSON.stringify(diagnostic()));
        fs.writeFileSync(path.join(run,"export-state.json"),JSON.stringify(diagnostic(),null,2));
      }
      const m=lastState.meta;
      if(!m||m.format!=="mp4"||!fs.existsSync(file))return null;
      const size=fs.statSync(file).size;
      if(size<=1000||(Number.isFinite(m.bytes)&&m.bytes>0&&m.bytes!==size))return null;
      return {...m,fileBytes:size};
    },300000,"real completed Windows MP4 export in scratch Downloads");
    record("genuine browser MP4 download written by the app",result.fileBytes>1000&&result.toDisk===false,{...result,name,mode:"browser-download"});
    // The file may exist a moment before Chromium declares the download complete. Wait for the actual
    // DownloadItem.done event, rather than closing while that native resource is still being finalized.
    const completed=await retry(()=>lifecycle(child.pid).find(e=>e.event==="download-done"&&e.filename===name+".mp4"),15000,"actual Electron download completion");
    record("Electron download completed with the exact MP4 bytes",completed.state==="completed"&&completed.bytes===result.fileBytes,completed);
    await p.shot("05-export-finished.png");
    const proof=verifier.decodeExport({file,ffprobe:process.env.GAZIYAV_CI_FFPROBE,ffmpeg:process.env.GAZIYAV_CI_FFMPEG,expected});
    record("independent full picture and sound decode; exact dimensions and frame count",proof.fullDecode&&proof.video.decodedFrames===proof.video.expectedFrames,proof);
    record("export completed without new renderer exceptions",p.errors.length===0,p.errors);
  } catch(error) {
    try{lastState=await readExport();}catch{}
    try{await p.shot("06-export-failure.png");}catch{}
    const failure=diagnostic();
    fs.writeFileSync(path.join(run,"export-state.json"),JSON.stringify(failure,null,2));
    console.error("EXPORT FAILURE STATE",JSON.stringify(failure));
    throw error;
  }
}
async function nativeClose(p){
  const pid=child.pid;
  const ready=await retry(()=>lifecycle(pid).find(e=>e.event==="editor-window-ready"),5000,"owned native editor HWND");
  assert(/^[1-9][0-9]{0,18}$/.test(ready.hwnd),"exact editor HWND is present");
  const readState=()=>p.read(`(()=>{const e=window.__studioBridge?.editor?.(),s=e?.project.getExportState();return {dirty:e?.save.getIsDirty(),viewPending:e?.save.hasViewPending(),paused:e?.save.getIsPaused(),exporting:s?.isExporting,toasts:[...document.querySelectorAll("[data-sonner-toast]")].map(n=>n.textContent?.slice(0,300))};})()`);
  const before=await readState().catch(()=>null);
  const exit=new Promise(r=>child.once("exit",(code,signal)=>r({code,signal})));
  const result=spawnSync("powershell.exe",["-NoProfile","-NonInteractive","-File",fileURLToPath(new URL("./close-window.ps1",import.meta.url)),"-TargetPid",String(pid),"-TargetHwnd",ready.hwnd],{windowsHide:true,encoding:"utf8",timeout:15000});
  console.log("NATIVE CLOSE REQUEST",JSON.stringify({pid,hwnd:ready.hwnd,before,status:result.status,stdout:result.stdout,stderr:result.stderr}));
  let timer;
  const closed=result.status===0?await Promise.race([exit,new Promise(r=>{timer=setTimeout(()=>r(null),30000);})]):null;
  clearTimeout(timer);
  const events=lifecycle(pid);
  const saved=events.some(e=>e.event==="flush-result"&&e.saved===true)&&events.some(e=>e.event==="close-approved"&&e.saved===true);
  const detail={pid,hwnd:ready.hwnd,closed,before,closeStatus:result.status,stdout:result.stdout,stderr:result.stderr,lifecycle:events};
  const ok=closed?.code===0&&closed.signal===null&&saved&&events.some(e=>e.event==="editor-window-closed")&&!events.some(e=>e.event==="unsaved-warning-open");
  if(!ok){
    const state=await readState().catch(e=>({error:String(e)}));
    try{await p.shot("native-close-failure-"+pid+".png");}catch{}
    fs.writeFileSync(path.join(run,"native-close-failure-"+pid+".json"),JSON.stringify({...detail,state,rendererErrors:p.errors},null,2));
    console.error("NATIVE CLOSE FAILURE",JSON.stringify({...detail,state}));
  }
  record("native close completed",ok,detail);
  ws.close();ws=undefined;child=undefined;
}
/** A separate real upgrade test on an isolated CI profile, not the same-build cold sample test. */
async function importedUpgrade(){
  const manifest=executable=>JSON.parse(fs.readFileSync(path.join(path.dirname(executable),"resources","app","site-manifest.json"),"utf8"));
  const priorManifest=manifest(previousExe),nextManifest=manifest(exe);
  record("previous and candidate Windows apps are distinct packaged versions",priorManifest.version!==nextManifest.version&&priorManifest.sourceCommit!==nextManifest.sourceCommit,{prior:priorManifest.version,next:nextManifest.version});
  const source=path.join(run,"import-source.webm"),ffmpeg=process.env.GAZIYAV_CI_FFMPEG;
  assert(path.isAbsolute(ffmpeg),"Explicit independent fixture encoder required");
  execFileSync(ffmpeg,["-nostdin","-v","error","-y","-f","lavfi","-i","color=c=green:s=320x180:r=30:d=3","-f","lavfi","-i","sine=frequency=440:sample_rate=48000:duration=3","-c:v","libvpx","-pix_fmt","yuv420p","-c:a","libopus","-shortest",source],{windowsHide:true,timeout:30000});
  const digest=crypto.createHash("sha256").update(fs.readFileSync(source)).digest("hex");
  const visible=async(p,selector)=>{const point=await p.read(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;e.scrollIntoView({block:"nearest",inline:"nearest"});const r=e.getBoundingClientRect();return r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);assert(point,"Visible control "+selector);return point};
  const state=p=>p.read(`(async()=>{const e=window.__studioBridge.editor(),p=e.project.getActive(),t=e.scenes.getActiveScene().tracks,a=e.media.getAssets()[0];if(!a?.file)return null;const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await a.file.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("");return {project:p.metadata.id,name:p.metadata.name,clips:t.main.elements.map(x=>({id:x.id,media:x.mediaId,start:x.startTime,duration:x.duration,trimStart:x.trimStart,trimEnd:x.trimEnd})),asset:{id:a.id,name:a.name,hash,hasAudio:a.hasAudio}}})()`);
  let p=await launch(previousExe);
  const sample=(await p.snapshot()).project;
  await p.click(await visible(p,"[data-demo-file]"));await p.click(await visible(p,"[data-demo-new-wide]"));
  await retry(()=>p.read(`(()=>{const e=window.__studioBridge?.editor?.();return !!e?.project.getActiveOrNull()&&e.project.getActive().metadata.id!==${JSON.stringify(sample)}&&e.scenes.getActiveSceneOrNull()?.tracks.main.elements.length===0&&e.media.getAssets().length===0})()`),30000,"new empty project in previous app");
  await nap(1000);
  await p.send("DOM.enable");const doc=await p.send("DOM.getDocument");const input=await p.send("DOM.querySelector",{nodeId:doc.root.nodeId,selector:'input[type=file][multiple][accept*="video"]'});assert(input.nodeId,"ordinary media import input");
  await p.send("DOM.setFileInputFiles",{nodeId:input.nodeId,files:[source]});
  const asset=await retry(()=>p.read(`(()=>{const a=window.__studioBridge?.editor?.()?.media.getAssets()[0];return a?{id:a.id,type:a.type,hasAudio:a.hasAudio,duration:a.duration}:null})()`),30000,"imported synthetic user file");
  record("previous Windows app imported synthetic video with audio",asset.type==="video"&&asset.hasAudio===true&&Math.abs(asset.duration-3)<.1,asset);
  if((await p.snapshot()).main.length===0){const point=await visible(p,`[data-media-tile="${asset.id}"] [data-asset-tile]`);for(const count of [1,2])for(const type of ["mousePressed","mouseReleased"])await p.send("Input.dispatchMouseEvent",{type,...point,button:"left",buttons:type==="mousePressed"?1:0,clickCount:count});}
  await retry(async()=>((await p.snapshot()).main.length===1),20000,"ordinary media tile placement");
  const before=await state(p);record("previous app reads exact imported bytes",before.asset.hash===digest);
  const points=await p.read(`(()=>{const c=document.querySelector('[data-timeline-element-id="'+${JSON.stringify(before.clips[0].id)}+'"]'),r=document.querySelector('[role=slider][aria-label="Timeline ruler"]');if(!c||!r)return null;const a=c.getBoundingClientRect(),b=r.getBoundingClientRect(),x=a.left+a.width*.5;return {clip:{x,y:a.top+a.height*.55},ruler:{x,y:b.top+b.height*.5}}})()`);assert(points);
  await p.click(points.clip);await p.click(points.ruler);await p.key("b","KeyB",2);
  const edited=await state(p);record("ordinary Windows split edits the imported clip",edited.clips.length===2&&edited.clips.every(c=>c.media===asset.id));
  await p.shot("02-after-redo.png");await nativeClose(p);
  fs.renameSync(source,path.join(run,"source-unavailable.webm"));record("original scratch import path is absent",!fs.existsSync(source));
  p=await launch(exe);const reopened=await retry(async()=>{const s=await state(p);return s?.asset?.id===asset.id?s:null},30000,"candidate restoration of imported asset");
  record("different Windows executable retained exact imported project and SHA",JSON.stringify(reopened)===JSON.stringify(edited),{project:reopened.project,asset:reopened.asset,clips:reopened.clips});
  await p.shot("03-cold-reopened.png");await ordinaryExport(p,{project:reopened.project});
  const file=path.join(run,"downloads","gaziyav-windows-smoke.mp4");
  for(const t of ["0.5","2.5"]){const rgb=execFileSync(ffmpeg,["-nostdin","-v","error","-ss",t,"-i",file,"-frames:v","1","-vf","scale=1:1","-pix_fmt","rgb24","-f","rawvideo","-"],{windowsHide:true,timeout:30000});record("reopened imported green frame decodes at "+t+"s",rgb.length>=3&&rgb[1]>100&&rgb[0]<20&&rgb[2]<20,[...rgb.subarray(0,3)]);}
  const pcm=execFileSync(ffmpeg,["-nostdin","-v","error","-i",file,"-map","0:a:0","-ac","1","-ar","48000","-f","f32le","-"],{windowsHide:true,timeout:30000,maxBuffer:4*1024*1024});let power=0,count=0;for(let i=0;i+4<=pcm.length;i+=4){const v=pcm.readFloatLE(i);power+=v*v;count++}const rms=Math.sqrt(power/count);record("reopened imported diagnostic audio remains audible",Number.isFinite(rms)&&rms>.005,{rms,count});
  await nativeClose(p);
}
try{
  if(previousExe){await importedUpgrade();}
  else {
  let p=await launch();
  record("local editor in secure, sandboxed web context",await p.read(`location.origin===${JSON.stringify(origin)}&&isSecureContext&&typeof require==="undefined"&&typeof process==="undefined" && !!navigator.storage?.getDirectory`));
  const before=await p.snapshot();
  record("packaged sample opens with actual video/audio/title tracks",before.main.length===3&&before.audio===2&&before.overlay>0,before);
  await p.shot("01-before-edit.png");
  const clip=JSON.stringify(before.main[0].id);
  const points=await p.read(`(()=>{const c=document.querySelector('[data-timeline-element-id="'+${clip}+'"]'),r=document.querySelector('[role=slider][aria-label="Timeline ruler"]');if(!c||!r)return null;const a=c.getBoundingClientRect(),b=r.getBoundingClientRect(),x=a.left+a.width*.5;return {clip:{x,y:a.top+a.height*.55},ruler:{x,y:b.top+b.height*.5}};})()`);
  assert(points,"visible timeline and playhead ruler");
  await p.click(points.clip);await p.click(points.ruler);
  const seek=(await p.snapshot()).time;
  record("mouse places playhead inside first clip",seek>before.main[0].from && seek<before.main[0].from+before.main[0].duration,seek);
  await p.key("b","KeyB",2);
  const after=await p.snapshot();
  record("Ctrl+B actually split the clip without dropping source media",after.main.length===before.main.length+1&&after.main.filter(c=>c.media===before.main[0].media).length===before.main.filter(c=>c.media===before.main[0].media).length+1,after);
  await p.key("z","KeyZ",2);
  record("Ctrl+Z really reverted the split",(await p.snapshot()).main.length===before.main.length);
  await p.key("z","KeyZ",2|8);
  const committed=await p.snapshot();
  record("Ctrl+Shift+Z redo maintains the edited film",committed.main.length===after.main.length,committed);
  await p.shot("02-after-redo.png");
  record("no unexpected renderer exceptions",p.errors.length===0,p.errors);
  await nativeClose(p);
  p=await launch();
  const reopened=await p.snapshot();
  record("cold Windows restart kept same project and exact edited timeline",reopened.project===committed.project&&JSON.stringify(reopened.main)===JSON.stringify(committed.main),reopened);
  await p.shot("03-cold-reopened.png");
  record("cold launch no renderer exceptions",p.errors.length===0,p.errors);
  await nativeClose(p);
  // Keep the original eleven edit/save/close checks unchanged. A third process tests the packaged wrapper's
  // actual default browser-download path, not the unverified direct-to-disk File System Access picker.
  p=await launch();
  await ordinaryExport(p,reopened);
  await nativeClose(p);
  // Closing after the render must also be durable: start the packaged app one more time without changing the edit.
  p=await launch();
  const afterExport=await p.snapshot();
  record("cold restart after export retained the exact edited project",afterExport.project===reopened.project&&JSON.stringify(afterExport.main)===JSON.stringify(reopened.main)&&afterExport.audio===reopened.audio&&afterExport.overlay===reopened.overlay,afterExport);
  await p.shot("06-post-export-reopen.png");
  await nativeClose(p);
  }
}catch(error){
  fs.writeFileSync(path.join(run,"error.txt"),String(error.stack??error));throw error;
}finally{
  ws?.close();if(child && child.exitCode===null) child.kill();
  denied.closeAllConnections();await new Promise(r=>denied.close(r));
}
