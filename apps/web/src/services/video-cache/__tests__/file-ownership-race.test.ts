import { expect, mock, test } from "bun:test";
import type { WrappedCanvas } from "mediabunny";
const opened: File[] = [];
const disposed: File[] = [];
const gates = new Map<File, () => void>();
mock.module("mediabunny", () => ({VideoSampleSink: class {}, EncodedPacketSink: class {}}));
mock.module("@/services/video-cache/decoder-config", () => ({
  openVideoForDecoding: async (file: File) => {
    opened.push(file);
    await new Promise<void>(resolve=>gates.set(file,resolve));
    return {input:{dispose:()=>disposed.push(file)},track:{displayWidth:64,displayHeight:64,rotation:0},alpha:false};
  },
  reportDecodeFailure:()=>{},
}));
const {VideoCache}=await import("../service");
const waitFor=async(predicate:()=>boolean)=>{for(let i=0;i<100&&!predicate();i++)await new Promise(r=>setTimeout(r,2));expect(predicate()).toBe(true);};
const create=()=>{
  const cache=new VideoCache();
  const internal=cache as unknown as {sinks:Map<string,{file:File}>,inFlight:Map<string,number>,resolveFrame:(x:{sinkData:{file:File},time:number})=>Promise<WrappedCanvas>};
  internal.resolveFrame=async({sinkData,time})=>({canvas:{width:64,height:64,name:sinkData.file.name} as unknown as OffscreenCanvas,timestamp:time,duration:1/30});
  return {cache,internal};
};
const frameName=(r:{frame:WrappedCanvas|null})=>(r.frame?.canvas as unknown as {name?:string})?.name;

test("new File for same decoder wins when obsolete demuxer opens last without an explicit clear",async()=>{
  const {cache,internal}=create();
  const old=new File(["red"],"red.mp4"), next=new File(["green"],"green.mp4");
  const a=cache.getFrameResult({mediaId:"same",file:old,time:1});
  await waitFor(()=>gates.has(old));
  const b=cache.getFrameResult({mediaId:"same",file:next,time:2});
  await waitFor(()=>gates.has(next));
  gates.get(next)!();const fresh=await b;
  gates.get(old)!();const stale=await a;
  const actual={fresh:fresh.status,stale:stale.status,newFrame:frameName(fresh),oldFrame:frameName(stale),owner:internal.sinks.get("same")?.file.name,oldDisposed:disposed.filter(x=>x===old).length};
  cache.clearAll();await new Promise(r=>setTimeout(r,0));
  expect(actual).toEqual({fresh:"ok",stale:"cancelled",newFrame:"green.mp4",oldFrame:undefined,owner:"green.mp4",oldDisposed:1});
  expect(disposed.filter(x=>x===next)).toHaveLength(1);
  expect(cache.getStats()).toMatchObject({totalSinks:0,inFlight:0,pendingInits:0,queuedWaiters:0});
});

test("concurrent requests for same immutable File share one open and remain usable",async()=>{
  const {cache,internal}=create();const file=new File(["one"],"one.mp4");
  const a=cache.getFrameResult({mediaId:"same",file,time:1});await waitFor(()=>gates.has(file));
  const b=cache.getFrameResult({mediaId:"same",file,time:2});gates.get(file)!();
  const results=await Promise.all([a,b]);
  expect(opened.filter(x=>x===file)).toHaveLength(1);
  expect(results[1].status).toBe("ok");expect(frameName(results[1])).toBe("one.mp4");expect(internal.sinks.get("same")?.file).toBe(file);
  cache.clearAll();await new Promise(r=>setTimeout(r,0));expect(disposed.filter(x=>x===file)).toHaveLength(1);
});

test("replacement invalidates the old pending open even if that open completes first",async()=>{
  const {cache,internal}=create();const old=new File(["a"],"first-red.mp4"),next=new File(["b"],"first-green.mp4");
  const a=cache.getFrameResult({mediaId:"same",file:old,time:1});await waitFor(()=>gates.has(old));
  const b=cache.getFrameResult({mediaId:"same",file:next,time:2});await waitFor(()=>gates.has(next));
  gates.get(old)!();const stale=await a;
  expect(stale.status).toBe("cancelled");expect(internal.sinks.has("same")).toBe(false);expect(disposed.filter(x=>x===old)).toHaveLength(1);
  gates.get(next)!();const fresh=await b;expect(frameName(fresh)).toBe(next.name);expect(internal.sinks.get("same")?.file).toBe(next);
  cache.clearAll();await new Promise(r=>setTimeout(r,0));expect(disposed.filter(x=>x===next)).toHaveLength(1);
});

test("replacement owns the key before admission, so obsolete waiting file never opens",async()=>{
  const {cache,internal}=create();const old=new File(["a"],"wait-red.mp4"),next=new File(["b"],"wait-green.mp4");
  const keys=Array.from({length:20},(_,i)=>`busy-${i}`);
  for(const key of keys){internal.sinks.set(key,{file:new File([key],key),pool:[],lastUsed:performance.now()} as {file:File});internal.inFlight.set(key,1);}
  const a=cache.getFrameResult({mediaId:"same",file:old,time:1});await waitFor(()=>cache.getStats().queuedWaiters>0);
  const b=cache.getFrameResult({mediaId:"same",file:next,time:2});
  const stale=await a;expect(stale.status).toBe("cancelled");expect(opened).not.toContain(old);
  for(const key of keys){internal.sinks.delete(key);internal.inFlight.delete(key);}
  await waitFor(()=>gates.has(next));gates.get(next)!();const fresh=await b;
  expect(frameName(fresh)).toBe(next.name);expect(internal.sinks.get("same")?.file).toBe(next);
  expect((cache as unknown as {requestFiles:Map<string,File>}).requestFiles.size).toBe(0);
  cache.clearAll();await new Promise(r=>setTimeout(r,0));expect(disposed.filter(x=>x===next)).toHaveLength(1);
});
