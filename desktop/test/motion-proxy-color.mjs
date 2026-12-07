// Native macOS acceptance: STUDIO_APP_BUNDLE=/path/Gaziyav.app node test/motion-proxy-color.mjs
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

assert.equal(process.platform,"darwin");
assert.ok(!process.env.STUDIO_REAL_USERDATA,"Use an isolated test profile.");
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),"gaziyav-motion-color-"));
process.env.STUDIO_TEST_DIR||=path.join(scratch,"profile");
process.env.STUDIO_TEST_OUT||=path.join(scratch,"proof");
const {APP}=await import("./cdp.mjs");
const H=await import("./editor4-lib.mjs");
const {ED,OUT,sleep}=H;
const bin=path.join(path.dirname(path.dirname(APP)),"Resources/bin");
const ffmpeg=path.join(bin,"ffmpeg"),ffprobe=path.join(bin,"ffprobe");
const media=path.join(OUT,"blue-and-orange.mp4");
execFileSync(ffmpeg,["-y","-v","error","-f","lavfi","-i",
  "color=c=0x254E80:s=1280x720:r=30:d=1.2,drawbox=x=640:y=0:w=640:h=720:color=0xB15032:t=fill",
  "-c:v","libx264","-pix_fmt","yuv420p",media]);
const points=[[130,490],[500,480],[50,100],[1100,100]];
const knownRed=[225,29,46];
const maxDiff=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
const p=await H.start();
try {
  await H.newProject(p);
  await H.importFiles(p,[media],{keepPlaced:true});
  await p.waitFor(ED+".media.getAssets().length===1");
  if (!await p.eval(ED+".scenes.getActiveScene().tracks.main.elements.length")) {
    await p.eval("window.__studioBridge.placeOnTimeline("+ED+","+ED+".media.getAssets()[0],0)");
  }
  await p.eval(ED+".project.updateSettings({settings:{canvasSize:{width:1280,height:720},canvasSizeMode:'custom'}})");
  await p.waitFor("!!"+ED+".renderer.getRenderTree()",{label:"preview scene ready"});
  const takeStill=`async ()=>{
    const editor=${ED};editor.playback.seek({time:72000});
    const shot=await editor.renderer.createSnapshot();if(!shot.success)throw Error(shot.error);
    const bitmap=await createImageBitmap(shot.blob);
    try{return window.__motionColor.read(bitmap);}finally{bitmap.close();}
  }`;
  await p.eval(`(()=>{
    const c=document.createElement("canvas");c.width=1280;c.height=720;
    const ctx=c.getContext("2d",{willReadFrequently:true});
    const state=window.__motionColor={read:image=>{
      ctx.clearRect(0,0,1280,720);ctx.drawImage(image,0,0,1280,720);
      return ${JSON.stringify(points)}.map(([x,y])=>[...ctx.getImageData(x,y,1,1).data].slice(0,3));
    }};
    const encode=VideoEncoder.prototype.encode;
    VideoEncoder.prototype.encode=function(frame,...args){
      if(Math.round(frame.timestamp*30/1e6)===18)state.encoder=state.read(frame);
      return encode.call(this,frame,...args);
    };
  })()`);
  const back=await p.eval("("+takeStill+")()");
  assert.ok(maxDiff(back[2],back[3])>40,"test background has two distinct colors");
  await H.openTab(p,"Effects");
  await p.click('[data-fx-browser] input[type="search"]');
  await p.type("TV Breaking News");
  const tile='[data-effect-set="tv-breaking"]';
  await p.waitFor("!!document.querySelector("+JSON.stringify(tile)+")",{label:"TV Breaking News"});
  const at=await H.boxOf(p,tile);
  assert.ok(at);
  await p.eval(ED+".playback.seek({time:72000})");
  await p.mouse(at.x,at.y);
  await p.mouse(at.x,at.y,{clickCount:2});
  await p.waitFor(ED+".scenes.getActiveScene().tracks.overlay.some(t=>t.elements.some(e=>e.name==='Breaking news'))",{label:"actual preset applied"});
  const preview=await p.eval("("+takeStill+")()");
  assert.deepEqual(preview[0],knownRed,"authored accent in preview");
  assert.ok(maxDiff(preview[2],preview[3])>20,"graphic does not flatten its transparent area");

  const before=new Set(fs.readdirSync(p.downloads));
  await p.click("Export");
  await p.waitFor("!!document.querySelector('[data-testid=export-start]:not(:disabled)')",{label:"normal Export dialog"});
  await p.click("[data-testid=export-start]");
  let file;
  for(let i=0;i<450&&!file;i++){
    await sleep(250);
    file=fs.readdirSync(p.downloads).find(n=>n.endsWith(".mp4")&&!before.has(n));
    if(!file&&await p.eval("document.body.innerText.includes('Export failed')"))throw Error("Export failed");
  }
  assert.ok(file,"MP4 exported");
  const mp4=path.join(OUT,"tv-breaking-news.mp4");
  fs.renameSync(path.join(p.downloads,file),mp4);
  const encoder=await p.eval("window.__motionColor.encoder");
  assert.ok(encoder,"captured the input to the actual export encoder");
  const decoded=execFileSync(ffmpeg,["-v","error","-sws_flags","accurate_rnd+full_chroma_int+bitexact","-i",mp4,
    "-vf","select=eq(n\\,18),format=rgb24","-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","-"],{maxBuffer:4<<20});
  assert.equal(decoded.length,1280*720*3);
  const exported=points.map(([x,y])=>[...decoded.subarray((y*1280+x)*3,(y*1280+x)*3+3)]);
  const stream=JSON.parse(execFileSync(ffprobe,["-v","error","-count_frames","-select_streams","v:0","-show_entries",
    "stream=codec_name,nb_read_frames,width,height,duration","-of","json",mp4],{encoding:"utf8"})).streams[0];
  const proof={snapshot:preview,encoder,mp4:exported,stream};
  fs.writeFileSync(path.join(OUT,"motion-proxy-color.json"),JSON.stringify(proof,null,2)+"\n");
  assert.match(stream.codec_name,/^h264$/);
  assert.equal(Number(stream.nb_read_frames),36);
  assert.ok(maxDiff(encoder[0],knownRed)<=4,"motion proxy shifts its authored red: "+JSON.stringify(proof));
  assert.ok(maxDiff(exported[0],knownRed)<=8,"MP4 shifts its authored red: "+JSON.stringify(proof));
  for(const index of [1,2,3]){
    assert.ok(maxDiff(encoder[index],preview[index])<=4,"gray or transparent region differs before H.264");
  }
  assert.ok(maxDiff(exported[1],preview[1])<=4,"neutral overlay changes color in H.264");
  assert.ok(exported[2][2]-exported[2][0]>45 && exported[3][0]-exported[3][2]>45,
    "both distinct underlying colors remain visible through the transparent overlay in the MP4");
  console.log("PASS correct red, gray, transparent background and all 36 MP4 frames",JSON.stringify(proof));
} finally {
  console.log("Proof:",OUT);
  await p.close();
}
