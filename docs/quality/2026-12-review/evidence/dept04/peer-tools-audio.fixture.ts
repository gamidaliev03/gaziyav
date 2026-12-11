import { renderClipRecording } from "@/studio/client/voice-clip-recording";
import { getTimelineDurationForSourceSpan } from "@/retime/resolve";

const rate = 48000;
const samples = rate * 8;
const bytes = new ArrayBuffer(44 + samples * 4);
const v = new DataView(bytes);
function put(at: number, s: string) { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); }
put(0,"RIFF"); v.setUint32(4,bytes.byteLength-8,true); put(8,"WAVE"); put(12,"fmt ");
v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,2,true);
v.setUint32(24,rate,true); v.setUint32(28,rate*4,true); v.setUint16(32,4,true); v.setUint16(34,16,true);
put(36,"data"); v.setUint32(40,bytes.byteLength-44,true);
for(let i=0;i<samples;i++){
  const hz=i<rate*2?2100:i<rate*5?440:3100;
  const s=Math.sin(2*Math.PI*hz*i/rate);
  v.setInt16(44+i*4,s*0.4*32767,true);
  v.setInt16(46+i*4,s*0.8*32767,true);
}
const original = new File([bytes],"Independent stereo tone.wav",{type:"audio/wav",lastModified:17});
const asset={id:"source",name:original.name,file:original,type:"audio",duration:8};
const picked={from:"clip",elementId:"el",trackId:"track",mediaId:"source",name:asset.name,type:"audio",trim:{from:2,length:3}} as const;
let retime:any=undefined, clipDuration=3;
const editor:any={
  scenes:{getActiveSceneOrNull:()=>({tracks:{
    main:{id:"main",elements:[]},overlay:[],audio:[{id:"track",elements:[{
      id:"el",mediaId:"source",type:"audio",trimStart:240000,duration:clipDuration*120000,retime
    }]}]
  }})},
  media:{getAssets:()=>[asset]}
};
async function inspect(file:File){
 const b=await file.arrayBuffer(), w=new DataView(b);
 const sr=w.getUint32(24,true), n=w.getUint32(40,true)/2;
 function band(from:number,to:number){
  const start=Math.round(from*sr), end=Math.min(n,Math.round(to*sr));
  const crossings:number[]=[];
  let sum=0, peak=0;
  for(let i=start;i<end;i++){
   const sample=w.getInt16(44+i*2,true)/32767;
   sum+=sample*sample;peak=Math.max(peak,Math.abs(sample));
   if(i>start){
    const prev=w.getInt16(44+(i-1)*2,true)/32767;
    if(prev<0&&sample>=0) crossings.push(i-1+(-prev)/(sample-prev));
   }
  }
  return {hz:(crossings.length-1)*sr/(crossings.at(-1)!-crossings[0]),rms:Math.sqrt(sum/(end-start)),peak};
 }
 return {duration:n/sr,rate:sr,channels:w.getUint16(22,true),bytes:b.byteLength,early:band(.25,.75),late:band(n/sr-.75,n/sr-.25)};
}
(window as any).__peerAudioRun=async()=>{
 const results:any={};
 const copy=new Uint8Array(await original.arrayBuffer());
 for(const [label,config] of [
  ["trim",undefined],
  ["fastPitchShift",{rate:2,maintainPitch:false}],
  ["fastPitchKeep",{rate:2,maintainPitch:true}],
  ["slowPitchShift",{rate:.5,maintainPitch:false}],
  ["slowPitchKeep",{rate:.5,maintainPitch:true}],
  ["curvePitchKeep",{rate:1,maintainPitch:true,mode:"curve",curve:{preset:"custom",points:[{x:0,y:.5},{x:1,y:2}]}}]
 ] as const){
  retime=config; clipDuration=getTimelineDurationForSourceSpan({sourceSpan:3,retime});
  const t=performance.now();
  const result=await renderClipRecording(editor,picked);
  results[label]={...(await inspect(result.file)),seconds:result.seconds,expectedSeconds:clipDuration,source:result.recordingSource,elapsedMs:performance.now()-t};
 }
 results.sourceUnchanged=new Uint8Array(await original.arrayBuffer()).every((x,i)=>x===copy[i]);
 retime=undefined;clipDuration=3;
 try{await renderClipRecording(editor,{...picked,trackId:"other-track"});results.wrongTrack="accepted";}
 catch(e){results.wrongTrack=(e as Error).name;}
 try{await renderClipRecording(editor,{...picked,trim:{from:2,length:0}});results.empty="accepted";}
 catch(e){results.empty=(e as Error).name;}
 const abort=new AbortController();abort.abort();
 try{await renderClipRecording(editor,picked,abort.signal);results.preCancelled="accepted";}
 catch(e){results.preCancelled=(e as Error).name;}
 return results;
};
(window as any).__ready=true;
