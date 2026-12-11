#!/usr/bin/env bun
// Independent waveform-level review: the original fixture's DC amplitudes cannot prove pitch preservation.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { withBrowserFixture } from "../../../../../apps/web/src/components/ui/__tests__/_browser-harness";
const entrySource=fs.readFileSync(new URL("./peer-tools-audio.fixture.ts",import.meta.url),"utf8");
const output=process.env.GAZIYAV_PEER_AUDIO_OUTPUT || new URL("./peer-tools-audio.json",import.meta.url).pathname;
await withBrowserFixture({entrySource,stubs:{
 "@/wasm":"export const TICKS_PER_SECOND=120000;",
 "./api":"export const uploadOnce=()=>{throw new Error('Unexpected upload in render test')};",
 "./studio-store":"export const useStudioStore={getState:()=>({})};",
 "@/media/processing":"export const processMediaAssets=()=>{throw new Error('Unexpected processing in render test')};"
}},async(browser)=>{
 const r=await browser.evaluate("window.__peerAudioRun()");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(r,null,2));
 const near=(got,want,tolerance=2)=>assert.ok(Math.abs(got-want)<tolerance,got+" != "+want);
 for(const [name,hz] of [["trim",440],["fastPitchShift",880],["fastPitchKeep",440],["slowPitchShift",220],["slowPitchKeep",440],["curvePitchKeep",440]]){
  near(r[name].duration,r[name].expectedSeconds,1/44100+.000001);
  near(r[name].early.hz,hz);near(r[name].late.hz,hz);
  assert.equal(r[name].rate,44100);assert.equal(r[name].channels,1);
 }
 near(r.trim.early.rms,.6/Math.sqrt(2),.005);
 assert.equal(r.trim.bytes,264644);
 assert.equal(r.sourceUnchanged,true);
 assert.equal(r.wrongTrack,"Error");
 assert.equal(r.empty,"Error");
 assert.equal(r.preCancelled,"AbortError");
 console.log("PEER AUDIO PASS: stereo averaging, 3-second trim PCM, 2x and .5x pitch shifted/kept, curve pitch kept, wrong track, pre-cancel, source bytes unchanged.");
 console.log("Evidence: "+output);
});
