import { test, expect } from "bun:test";
import type { WrappedCanvas } from "mediabunny";
import { VideoCache } from "../service";
const file = new File(["original"], "original.mp4");
const replacement = new File(["replacement"], "replacement.mp4");
const frame = { timestamp: 1, duration: 1/30, canvas: {} } as WrappedCanvas;
function harness(shown: WrappedCanvas | null) {
 const cache = new VideoCache();
 const internal = cache as unknown as {sinks: Map<string, unknown>; resolveFrame: () => Promise<WrappedCanvas | null>};
 internal.sinks.set("m", {key:"m", file, input:{dispose(){}}, iterator:null, lastUsed:performance.now(), prefetching:false, currentFrame:shown, nextSample:null, back:null, pool:[], poolIndex:0});
 let resolve!: (frame:WrappedCanvas|null)=>void;
 let decodes=0;
 const pending=new Promise<WrappedCanvas|null>(r=>{resolve=r;});
 internal.resolveFrame=()=>{decodes++;return pending;};
 return {cache,resolve,decodes:()=>decodes};
}
const flush=()=>new Promise(r=>setTimeout(r,0));
test("a slow upcoming decoder is not queued again at every preroll check",async()=>{
 const h=harness(null);
 h.cache.preroll({mediaId:"m",file,time:1});
 await flush();
 expect(h.decodes()).toBe(1);
 for(let i=0;i<9;i++)h.cache.preroll({mediaId:"m",file,time:1});
 try {expect(h.cache.getStats().inFlight).toBe(1);} finally {h.resolve(frame); await flush();}
 await flush();
 expect(h.cache.getStats().inFlight).toBe(0);
 expect(h.decodes()).toBe(1);
});
test("preroll never queues a speculative seek while a real frame is being decoded",async()=>{
 const h=harness(null);
 const active=h.cache.getFrameAt({mediaId:"m",file,time:1});
 await flush();
 h.cache.preroll({mediaId:"m",file,time:2});
 try {expect(h.cache.getStats().inFlight).toBe(1);} finally {h.resolve(frame); await active; await flush();}
 expect(h.decodes()).toBe(1);
});
test("a timestamp match from a replaced file cannot prevent warming the new file",()=>{
 const h=harness(frame);
 const requests: File[]=[];
 h.cache.getFrameAt=async ({file})=>{requests.push(file);return null;};
 h.cache.preroll({mediaId:"m",file,time:1});
 h.cache.preroll({mediaId:"m",file:replacement,time:1});
 expect(requests).toEqual([replacement]);
});
