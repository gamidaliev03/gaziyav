import { afterAll, expect, test } from 'bun:test';
import type { ThumbnailWorkerRequest } from '../thumbnails.worker';
let instance: FakeWorker;
class FakeWorker {
  sent: ThumbnailWorkerRequest[]=[];
  onmessage: ((e:{data:unknown})=>void)|null=null;
  onerror: unknown;
  constructor(){instance=this;}
  postMessage(m:ThumbnailWorkerRequest){this.sent.push(m);}
  frame(job:Extract<ThumbnailWorkerRequest,{type:'job'}>,bitmap:unknown){this.onmessage?.({data:{type:'frame',id:job.id,mediaId:job.mediaId,time:job.times[0],height:job.height,bitmap}})}
  done(id:number){this.onmessage?.({data:{type:'done',id}})}
}
const globals=globalThis as unknown as {window?:unknown;Worker?:unknown};
const original={window:globals.window,Worker:globals.Worker};
globals.window=globalThis;globals.Worker=FakeWorker;
afterAll(()=>{globals.window=original.window;globals.Worker=original.Worker;});
const T=await import('../thumbnails');
const lastJob=()=>instance.sent.filter((m):m is Extract<ThumbnailWorkerRequest,{type:'job'}>=>m.type==='job').at(-1)!;
const fakeBitmap=(color:string)=>({width:64,height:36,color,closed:0,close(){this.closed+=1;}});

test('forgotten file cannot repopulate a replaced filmstrip when its old worker message arrives late',async()=>{
  const old=new File(['red'],'old.mp4'),next=new File(['green'],'new.mp4');const stale=fakeBitmap('red'),fresh=fakeBitmap('green');let oldCallbacks=0,newCallbacks=0;
  const a=T.getThumbnails({mediaId:'same',file:old,times:[1],height:36,onFrame:()=>oldCallbacks++});const aJob=lastJob();
  T.forgetThumbnails('same');const b=T.getThumbnails({mediaId:'same',file:next,times:[1],height:36,onFrame:()=>newCallbacks++});const bJob=lastJob();
  instance.frame(bJob,fresh);instance.done(bJob.id);instance.frame(aJob,stale);instance.done(aJob.id);await Promise.all([a,b]);
  expect(T.peekThumbnail('same',1,36)).toBe(fresh as unknown as ImageBitmap);
  expect(oldCallbacks).toBe(0);expect(newCallbacks).toBe(1);expect(stale.closed).toBe(1);expect(fresh.closed).toBe(0);
  expect(instance.sent.some(m=>m.type==='cancel'&&m.id===aJob.id)).toBe(true);
});

test('a late aborted tile is closed rather than becoming an unrequested cache entry',async()=>{
  const control=new AbortController(),stale=fakeBitmap('aborted');let calls=0;
  const a=T.getThumbnails({mediaId:'abort',file:new File(['a'],'a.mp4'),times:[1],height:36,signal:control.signal,onFrame:()=>calls++});const oldJob=lastJob();control.abort();await a;
  instance.frame(oldJob,stale);instance.done(oldJob.id);
  expect(stale.closed).toBe(1);expect(calls).toBe(0);expect(T.peekThumbnail('abort',1,36)).toBeNull();
});
