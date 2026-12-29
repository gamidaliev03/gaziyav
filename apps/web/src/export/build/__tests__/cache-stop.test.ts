import { expect, test } from "bun:test";
import { openBuildCache } from "../cache-client";
const info=()=>Response.json({salt:"synthetic",bytes:0,count:0,limit:1000});
const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const stopError=()=>new DOMException("Stop","AbortError");

function mockHeld(method:string){
 const calls:{method:string;signal?:AbortSignal|null}[]=[];
 const original=globalThis.fetch;
 let release:()=>void=()=>{};
 let startedResolve:()=>void=()=>{};const started=new Promise<void>(r=>startedResolve=r);
 globalThis.fetch=(async (_url:RequestInfo|URL,init?:RequestInit)=>{
  const m=init?.method??"GET";calls.push({method:m,signal:init?.signal});
  if(m!==method)return info();
  return new Promise<Response>((resolve,reject)=>{
   const sig=init?.signal;const abort=()=>reject(stopError());
   release=()=>{sig?.removeEventListener("abort",abort);resolve(info());};
   sig?.addEventListener("abort",abort,{once:true});startedResolve();if(sig?.aborted)abort();
  });
 }) as unknown as typeof fetch;
 return {calls,started,release:()=>release(),restore:()=>{release();globalThis.fetch=original;}};
}

test("already stopped preflight sends no cache status request",async()=>{
 const original=globalThis.fetch;let calls=0;globalThis.fetch=(async()=>{calls++;return info()}) as unknown as typeof fetch;
 try{const c=new AbortController();c.abort();expect(await openBuildCache(c.signal)).toBeNull();expect(calls).toBe(0);}finally{globalThis.fetch=original;}
});

test("Stop wakes cache status preflight during an outstanding request",async()=>{
 const m=mockHeld("GET"),c=new AbortController();
 try{const task=openBuildCache(c.signal);await m.started;c.abort();expect(await Promise.race([task,delay(60).then(()=>"held")])).toBeNull();expect(m.calls[0].signal).toBe(c.signal);}finally{m.restore();}
});

test("Stop wakes cache batch lookup, and never dispatches a later batch",async()=>{
 const m=mockHeld("POST"),c=new AbortController();
 try{const cache=await openBuildCache();expect(cache).not.toBeNull();const keys=Array.from({length:2001},(_,i)=>i.toString(16).padStart(64,"0"));const task=cache!.have(keys,c.signal);await m.started;c.abort();const result=await Promise.race([task,delay(60).then(()=>"held")]);expect(result).toEqual(new Map());expect(m.calls.filter(x=>x.method==="POST").length).toBe(1);}finally{m.restore();}
});

for(const mode of ["get","put"] as const)test(`Stop wakes cache entry ${mode} without changing normal cache result`,async()=>{
 const original=globalThis.fetch;let hold=false;let release:()=>void=()=>{};let started:()=>void=()=>{};
 const calls:RequestInit[]=[];
 globalThis.fetch=(async (url:RequestInfo|URL,init?:RequestInit)=>{calls.push(init??{});if(!String(url).includes("?key="))return info();if(!hold)return Response.json({kept:true});return new Promise<Response>((resolve,reject)=>{const abort=()=>reject(stopError());const sig=init?.signal;release=()=>{sig?.removeEventListener("abort",abort);resolve(Response.json({kept:true}));};sig?.addEventListener("abort",abort,{once:true});started();if(sig?.aborted)abort();});}) as unknown as typeof fetch;
 try{const cache=await openBuildCache();expect(cache).not.toBeNull();const key="a".repeat(64),data=new Uint8Array([1,2,3]);expect(await cache!.put(key,data)).toBeTrue();hold=true;
 const c=new AbortController();const waiting=new Promise<void>(r=>started=r);const task=mode==="get"?cache!.get(key,c.signal):cache!.put(key,data,c.signal);await waiting;c.abort();expect(await Promise.race([task,delay(60).then(()=>"held")])).toBe(mode==="get"?null:false);expect(calls.at(-1)?.signal).toBe(c.signal);release();
 }finally{release();globalThis.fetch=original;}
});
