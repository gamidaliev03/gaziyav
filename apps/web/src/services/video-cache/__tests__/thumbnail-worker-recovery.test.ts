import { afterAll, expect, test } from 'bun:test';
import type { ThumbnailWorkerRequest } from '../thumbnails.worker';
const instances:WorkerStub[]=[];let failConstruct=false,failPost=false;
class WorkerStub{
  onmessage:((e:{data:unknown})=>void)|null=null;onerror:((e:{message:string})=>void)|null=null;
  sent:ThumbnailWorkerRequest[]=[];terminated=0;
  constructor(){if(failConstruct){failConstruct=false;throw Error('controlled worker creation failure')}instances.push(this)}
  postMessage(m:ThumbnailWorkerRequest){if(failPost){failPost=false;throw Error('controlled worker transfer failure')}this.sent.push(m)}
  terminate(){this.terminated++}
  result(){const j=this.sent.filter((m):m is Extract<ThumbnailWorkerRequest,{type:'job'}>=>m.type==='job').at(-1)!;const bitmap={width:64,height:36,close(){}};this.onmessage?.({data:{type:'frame',id:j.id,mediaId:j.mediaId,time:j.times[0],height:j.height,bitmap}});this.onmessage?.({data:{type:'done',id:j.id}});}
}
const g=globalThis as unknown as {window?:unknown;Worker?:unknown};const previous={window:g.window,Worker:g.Worker};g.window=globalThis;g.Worker=WorkerStub;afterAll(()=>{g.window=previous.window;g.Worker=previous.Worker});
const T=await import('../thumbnails');const file=new File(['test'],'test.mp4');const req=(id:string,callback=()=>{})=>({mediaId:id,file,times:[1],height:36,onFrame:callback});
test('fatal background worker failure finishes existing jobs and next thumbnail demand uses a fresh worker',async()=>{
 const a=T.getThumbnails(req('old'));const dead=instances.at(-1)!;dead.onerror?.({message:'controlled fatal worker error'});await a;
 let frames=0;const b=T.getThumbnails(req('fresh',()=>frames++));const newWorker=instances.at(-1)!;const actual={newInstance:newWorker!==dead,terminated:dead.terminated};newWorker.result();await b;
 expect(actual).toEqual({newInstance:true,terminated:1});expect(frames).toBe(1);
});
test('synchronous transfer failure settles the demand and restarts on the next independent request',async()=>{
 const first=T.getThumbnails(req('existing'));const worker=instances.at(-1)!;worker.result();await first;
 failPost=true;const outcome=await Promise.race([T.getThumbnails(req('transfer-fails')).then(()=>true,()=>false),new Promise<boolean>(r=>setTimeout(()=>r(false),100))]);
 const next=T.getThumbnails(req('after-transfer'));const nextWorker=instances.at(-1)!;nextWorker.result();await next;
 expect(outcome).toBe(true);expect(nextWorker).not.toBe(worker);expect(worker.terminated).toBe(1);
});
test('a blocked Worker constructor does not throw into the timeline; the next demand can recover',async()=>{
 instances.at(-1)!.onerror?.({message:'controlled reset'});failConstruct=true;let ok=false;try{const p=T.getThumbnails(req('constructor-fails'));ok=await Promise.race([p.then(()=>true,()=>false),new Promise<boolean>(r=>setTimeout(()=>r(false),100))]);if(!ok){instances.at(-1)!.result();await p.catch(()=>{});}}catch{ok=false;}
 const next=T.getThumbnails(req('after-constructor'));const worker=instances.at(-1)!;worker.result();await next;
 expect(ok).toBe(true);expect(failConstruct).toBe(false);
});
