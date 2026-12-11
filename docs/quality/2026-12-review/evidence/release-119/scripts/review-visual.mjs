import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import {execFileSync} from "node:child_process";
import * as L from "/Users/comp/Development/gaziyav-review-117/integration119/desktop/test/editor4-lib.mjs";
const OUT="/Users/comp/Development/gaziyav-review-117/native119";
fs.mkdirSync(path.join(OUT,"screens"),{recursive:true});
const p=await L.start({fresh:false});
await p.send("Network.enable");
fs.writeFileSync(OUT+"/app-native.log",p.log.join(""));
p.child.stdout.on("data",d=>fs.appendFileSync(OUT+"/app-native.log",d));
p.child.stderr.on("data",d=>fs.appendFileSync(OUT+"/app-native.log",d));
p.child.on("exit",(code,signal)=>{console.log("APP_EXIT "+JSON.stringify({code,signal,last:p.log.slice(-20)}));fs.writeFileSync(OUT+"/app-exit.json",JSON.stringify({code,signal,last:p.log.slice(-40)},null,2));for(const task of p.pending.values())task.reject(Error("app exited"));p.pending.clear();});
p.ws.onclose=()=>{for(const task of p.pending.values())task.reject(Error("CDP closed"));p.pending.clear();};
const rectExpr=`(() => {
 const box=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {tag:e.tagName,id:e.id,role:e.getAttribute('role'),text:(e.innerText||e.getAttribute('aria-label')||'').slice(0,90),x:r.x,y:r.y,w:r.width,h:r.height,clientW:e.clientWidth,scrollW:e.scrollWidth,clientH:e.clientHeight,scrollH:e.scrollHeight,overflowX:s.overflowX,overflowY:s.overflowY,font:s.fontSize,cls:typeof e.className==='string'?e.className:''}};
 const sels=['[data-assets-panel]','[data-preview-panel]','[data-player-bar]','[data-preview-frame]','[data-inspector]','[data-timeline-tool]','[data-timeline-toolbar]','[data-tool-window]','[data-tool-layout]','[data-tool-form]','[data-tool-form-body]','[data-tool-results]','[role=dialog]','[data-hub-header]','[data-materials-section]'];
 return {url:location.href,view:{w:innerWidth,h:innerHeight,dpr:devicePixelRatio},document:{client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth},panels:Object.fromEntries(sels.map(s=>[s,[...document.querySelectorAll(s)].map(box)])),buttons:[...document.querySelectorAll('button,input,textarea,[role=combobox]')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height}).map(box)};
})()`;
const route=async q=>{
 if(q.op==="openPlace"){await L.openPlace(p,q.key,q.section);return await p.eval("document.body.innerText.slice(0,12000)");}
 if(q.op==="metrics"){await p.send("Emulation.setDeviceMetricsOverride",{width:q.w,height:q.h,deviceScaleFactor:1,mobile:false});await L.sleep(350);return await p.eval("({w:innerWidth,h:innerHeight,dpr:devicePixelRatio})");}
 if(q.op==="eval")return await p.eval(q.code);
 if(q.op==="send")return await p.send(q.method,q.params??{});
 if(q.op==="click")return await p.click(q.target);
 if(q.op==="drag")return await p.drag(q.from,q.to,q.steps??12);
 if(q.op==="key")return await p.key(q.key,q.options??{});
 if(q.op==="type")return await p.type(q.text);
 if(q.op==="sleep"){await L.sleep(Math.min(q.ms??250,2000));return true;}
 if(q.op==="setFiles")return await p.setFiles(q.selector,q.files);
 if(q.op==="goto")return await p.goto(q.url);
 if(q.op==="layout")return await p.eval(rectExpr);
 if(q.op==="health"){const h=await L.health(p);h.networkErrors=p.events.filter(e=>e.method==="Network.loadingFailed" || (e.method==="Network.responseReceived" && e.params.response.status>=400)).map(e=>({method:e.method,...e.params}));return h;}
 if(q.op==="resize"){await p.eval("window.resizeTo("+q.w+","+q.h+")");await L.sleep(350);return await p.eval("({w:innerWidth,h:innerHeight,outerW:outerWidth,outerH:outerHeight,dpr:devicePixelRatio})");}
 if(q.op==="screenshot"){if(!/^[A-Za-z0-9_.-]+$/.test(q.name))throw Error("filename");return await p.screenshot(path.join(OUT,"screens",q.name+".png"));}
 if(q.op==="newProject"){await L.newProject(p);return await p.eval("location.pathname");}
 if(q.op==="fixture"){
   const clip=path.join(OUT,"synthetic-landscape-6s.mp4"),portrait=path.join(OUT,"synthetic-portrait-6s.mp4"),still=path.join(OUT,"synthetic-square.png");
   const ff="/Applications/Gaziyav.app/Contents/Resources/bin/ffmpeg";
   if(!fs.existsSync(clip))execFileSync(ff,["-nostdin","-v","error","-y","-f","lavfi","-i","testsrc2=size=1280x720:rate=30:duration=6","-f","lavfi","-i","sine=frequency=440:duration=6","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-shortest",clip]);
   if(!fs.existsSync(portrait))execFileSync(ff,["-nostdin","-v","error","-y","-f","lavfi","-i","testsrc2=size=360x640:rate=30:duration=6","-f","lavfi","-i","sine=frequency=880:duration=6","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-shortest",portrait]);
   if(!fs.existsSync(still))execFileSync(ff,["-nostdin","-v","error","-y","-f","lavfi","-i","testsrc2=size=640x640","-frames:v","1",still]);
   await L.importFiles(p,[clip,portrait,still],{keepPlaced:true});return await p.eval(`${L.ED}.media.getAssets().map(a=>({id:a.id,name:a.name,type:a.type,duration:a.duration,width:a.width,height:a.height}))`);
 }
 if(q.op==="capture"){
   if(!/^[A-Za-z0-9_.-]+$/.test(q.name))throw Error("filename");
   const state=await p.eval(rectExpr);
   state.body=await p.eval("document.body.innerText.slice(0,18000)");
   state.controls=await p.eval(`([...document.querySelectorAll('button,[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=option],input,textarea,select,[role=combobox]')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0}).map(e=>({tag:e.tagName,role:e.getAttribute('role'),text:(e.innerText||'').slice(0,250),aria:e.getAttribute('aria-label'),title:e.title,disabled:e.disabled,checked:e.getAttribute('aria-checked'),selected:e.getAttribute('aria-selected'),placeholder:e.getAttribute('placeholder'),value:e.type==='password'?'[redacted]':e.value,data:[...e.attributes].filter(a=>a.name.startsWith('data-')).map(a=>[a.name,a.value]),rect:e.getBoundingClientRect().toJSON()})))`);
   const dir=path.join(OUT,'screens'); fs.writeFileSync(path.join(dir,q.name+'.json'),JSON.stringify(state,null,2));
   await p.screenshot(path.join(dir,q.name+'.png'));
   fs.mkdirSync(path.join(OUT,'previews'),{recursive:true});
   execFileSync('/usr/bin/sips',['-s','format','jpeg','-s','formatOptions','75','-Z','1600',path.join(dir,q.name+'.png'),'--out',path.join(OUT,'previews',q.name+'.jpg')],{stdio:'ignore'});
   return {name:q.name,view:state.view,body:state.body,controls:state.controls};
 }
 if(q.op==="close"){setTimeout(async()=>{await p.close();server.close();process.exit(0)},50);return true;}
 throw Error("unknown op");
};
let chain=Promise.resolve();
const server=http.createServer((req,res)=>{
 if(req.method!=="POST"){res.writeHead(405);res.end();return;}
 let body="";req.on("data",d=>{body+=d;if(body.length>4e6)req.destroy()});
 req.on("end",()=>{chain=chain.then(async()=>{
  try{const q=JSON.parse(body);console.log("REQUEST "+JSON.stringify(q).slice(0,500));const result=await route(q);console.log("DONE "+q.op);res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true,result}));}
  catch(e){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:false,error:String(e.stack||e)}));}
 });});
});
server.listen(46719,"127.0.0.1",()=>console.log("UI_READY "+JSON.stringify({pid:p.child.pid,view:"candidate119 /Users/comp/Development/gaziyav-review-117/candidate-119/Gaziyav.app",rpc:46719})));
process.on("SIGTERM",async()=>{await p.close().catch(()=>{});server.close();process.exit(0)});
