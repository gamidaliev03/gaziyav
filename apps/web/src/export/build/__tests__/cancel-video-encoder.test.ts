import { afterEach, expect, mock, test } from "bun:test";
mock.module("../exporter",()=>({BuildFallback:class BuildFallback extends Error{}}));
const {FrameEncoder}=await import("../frame-encoder");
const originalEncoder=globalThis.VideoEncoder,originalFrame=globalThis.VideoFrame;
const canvas={} as HTMLCanvasElement;
let frameCloses=0;
class Frame{timestamp:number;constructor(_:unknown,init:VideoFrameInit){this.timestamp=init.timestamp??0;}close(){frameCloses++;}}
class MockEncoder extends EventTarget{
 static mode:"queue"|"flush"|"support"|"error"|"normal"="queue";
 static last:MockEncoder|null=null;
 static async isConfigSupported(){if(this.mode==="support")return new Promise<VideoEncoderSupport>(()=>{});return {supported:true};}
 state="configured";encodeQueueSize=0;listeners=0;closes=0;
 constructor(private callbacks:VideoEncoderInit){super();MockEncoder.last=this;}
 configure(){}
 encode(frame:VideoFrame,opts:VideoEncoderEncodeOptions){
  if(MockEncoder.mode==="queue"||MockEncoder.mode==="error")this.encodeQueueSize=4;
  if(MockEncoder.mode==="error")setTimeout(()=>this.callbacks.error(new DOMException("device lost","OperationError")),0);
  if(MockEncoder.mode==="normal")this.callbacks.output({timestamp:frame.timestamp,type:opts.keyFrame?"key":"delta",byteLength:1,copyTo:(a:Uint8Array)=>{a[0]=9;}} as EncodedVideoChunk,{decoderConfig:{codec:"avc1.640028",description:Uint8Array.from([1])}});
 }
 async flush(){if(MockEncoder.mode==="flush")await new Promise<void>(()=>{});}
 close(){this.closes++;this.state="closed";}
 override addEventListener(t:string,l:EventListenerOrEventListenerObject|null,o?:boolean|AddEventListenerOptions){if(t==="dequeue")this.listeners++;super.addEventListener(t,l,o);}
 override removeEventListener(t:string,l:EventListenerOrEventListenerObject|null,o?:boolean|EventListenerOptions){if(t==="dequeue")this.listeners--;super.removeEventListener(t,l,o);}
}
function make(mode:typeof MockEncoder.mode,signal?:AbortSignal){
 MockEncoder.mode=mode;MockEncoder.last=null;frameCloses=0;globalThis.VideoEncoder=MockEncoder as unknown as typeof VideoEncoder;globalThis.VideoFrame=Frame as unknown as typeof VideoFrame;
 return new FrameEncoder({config:{codec:"avc1.640028",width:16,height:16},fps:30,signal} as ConstructorParameters<typeof FrameEncoder>[0]&{signal?:AbortSignal});
}
afterEach(()=>{globalThis.VideoEncoder=originalEncoder;globalThis.VideoFrame=originalFrame;});
async function outcome(p:Promise<unknown>){let timer:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([p.then(()=>({name:"resolved",message:""}),e=>({name:e.name,message:e.message})),new Promise<{name:string,message:string}>(r=>{timer=setTimeout(()=>r({name:"timeout",message:""}),80);})]);}finally{clearTimeout(timer);}}
test("Stop wakes a stuck full encoder queue and removes its listener",async()=>{const c=new AbortController(),e=make("queue",c.signal);const t=setTimeout(()=>c.abort(),0);try{expect((await outcome(e.encode(canvas,{key:true,tag:1}))).name).toBe("AbortError");expect(MockEncoder.last?.listeners).toBe(0);expect(frameCloses).toBe(1);}finally{clearTimeout(t);e.close();}});
test("Stop wakes a pending encoder flush",async()=>{const c=new AbortController(),e=make("flush",c.signal);await e.encode(canvas,{key:true,tag:1});const t=setTimeout(()=>c.abort(),0);try{expect((await outcome(e.flush())).name).toBe("AbortError");}finally{clearTimeout(t);e.close();}});
test("Stop interrupts a pending support probe and closes its captured VideoFrame",async()=>{const c=new AbortController(),e=make("support",c.signal);const t=setTimeout(()=>c.abort(),0);try{expect((await outcome(e.encode(canvas,{key:true,tag:1}))).name).toBe("AbortError");expect(frameCloses).toBe(1);expect(MockEncoder.last).toBeNull();}finally{clearTimeout(t);e.close();}});
test("encoder error wakes full-queue wait rather than hanging on an event",async()=>{const e=make("error");try{const got=await outcome(e.encode(canvas,{key:true,tag:1}));expect(got.message).toContain("device lost");expect(MockEncoder.last?.listeners).toBe(0);}finally{e.close();}});
test("normal packet and frame lifetime remain exact",async()=>{const e=make("normal");const packets:any[]=[];e.onPacket=x=>packets.push(x);try{await e.encode(canvas,{key:true,tag:7});await e.flush();expect(packets).toEqual([{tag:7,data:Uint8Array.from([9]),key:true}]);expect(frameCloses).toBe(1);}finally{e.close();}});
