import { expect, test } from "bun:test";
import { VideoCache } from "../service";

test("a throwing final sample close cannot strand the input or reject detached decoder cleanup", async()=>{
 const cache = new VideoCache();
 const f = cache as unknown as {
  sinks: Map<string,unknown>;
  dropIterator(x:unknown):Promise<void>;
  closeSink(x:{key:string}):void;
 };
 let closed=0,disposed=0;
 f.dropIterator=async()=>{};
 f.sinks.set("fixture",{
  input:{dispose(){disposed++;}},
  nextSample:{close(){closed++;throw new Error("synthetic sample close failure");}},
  prefetchPromise:Promise.reject(new Error("synthetic pending prefetch failure")),
 });
 f.closeSink({key:"fixture"});
 await new Promise(r=>setTimeout(r,20));
 expect(f.sinks.has("fixture")).toBe(false);
 expect(closed).toBe(1);
 expect(disposed).toBe(1);
});

test("an already-failed sample does not prevent the iterator from being detached", async()=>{
 const cache = new VideoCache();let closed=0,returned=0;
 const data={nextSample:{close(){closed++;throw new Error("synthetic sample already closed");}},iterator:{return(){returned++;return Promise.resolve({done:true});}}};
 await (cache as unknown as {dropIterator(x:{sinkData:unknown}):Promise<unknown>}).dropIterator({sinkData:data});
 expect(data.nextSample).toBeNull();expect(data.iterator).toBeNull();expect(closed).toBe(1);expect(returned).toBe(1);
});
