import { afterAll, expect, mock, test } from 'bun:test';
let drawn=0,encoded=0,cleared=0;
const surface={width:64,height:36};
mock.module('@/services/renderer/compositor/wasm-compositor',()=>({wasmCompositor:{getCanvas:()=>surface},exportCompositor:{}}));
mock.module('@/services/renderer/compositor/frame-descriptor',()=>({buildFrameDescriptor:()=>({})}));
mock.module('@/services/renderer/resolve',()=>({resolveRenderTree:async()=>({})}));
mock.module('@/effects/luts/looks',()=>({createLutLease:()=>({release(){}})}));
mock.module('@/services/video-cache/service',()=>{const VideoCache=class{clearAll(){cleared++}};return {VideoCache,videoCache:new VideoCache()}});
mock.module('@/diagnostics/render-perf',()=>({measureSpanSync:({fn}:any)=>fn(),measureSpanAsync:({fn}:any)=>fn(),onRenderPerfFrameComplete(){}}));
mock.module('@/services/renderer/scene-builder',()=>({buildScene:()=>({})}));
mock.module('@/wasm',()=>({TICKS_PER_SECOND:120000}));
mock.module('@/montage/compositions',()=>({hasCompositionsOrLayers:()=>false,playbackTracks:()=>({})}));
const makeCanvas=()=>({width:64,height:36,getContext:()=>({drawImage(){drawn++}}),toBlob(cb:(b:Blob)=>void){encoded++;cb(new Blob([drawn?'rendered':'blank'],{type:'image/png'}))}});
const glob=globalThis as unknown as {document?:unknown};const saved=glob.document;glob.document={createElement:()=>makeCanvas()};afterAll(()=>{glob.document=saved});
const {CanvasRenderer}=await import('@/services/renderer/canvas-renderer');
const {renderStillFrame}=await import('../still-frame');
const fps={numerator:30,denominator:1};const scene={} as never;const editor={renderer:{getRenderTree:()=>scene},project:{getActiveOrNull:()=>({settings:{canvasSize:{width:64,height:36},fps,background:{type:'color',color:'#000'}}})},timeline:{getTotalDuration:()=>120000,getLastFrameTime:()=>116000,getPreviewTracks:()=>null},scenes:{getActiveSceneOrNull:()=>({tracks:{}})},playback:{getCurrentTime:()=>0}} as never;
test('a still PNG is not fabricated from an undrawn canvas when another foreground renderer owns the compositor',async()=>{
 drawn=encoded=cleared=0;const owner=new CanvasRenderer({width:64,height:36,fps});expect(owner.tryAcquireExclusive()).toBe(true);
 let result:unknown,error:unknown;try{result=await renderStillFrame(editor);}catch(e){error=e;}finally{owner.releaseExclusive()}
 expect(result).toBeUndefined();expect(String(error)).toContain('busy');expect(drawn).toBe(0);expect(encoded).toBe(0);expect(cleared).toBe(1);
});
test('renderToCanvas explicitly returns false without drawing when blocked and true only when actually drawn',async()=>{
 drawn=0;const owner=new CanvasRenderer({width:64,height:36,fps}),r=new CanvasRenderer({width:64,height:36,fps});owner.tryAcquireExclusive();let blocked;try{blocked=await r.renderToCanvas({node:scene,time:0,targetCanvas:makeCanvas() as unknown as HTMLCanvasElement})}finally{owner.releaseExclusive()};expect(blocked).toBe(false);expect(drawn).toBe(0);
 r.render=async()=>true;expect(await r.renderToCanvas({node:scene,time:0,targetCanvas:makeCanvas() as unknown as HTMLCanvasElement})).toBe(true);expect(drawn).toBe(1);
});
test('normal opaque still returns actual drawn bytes, and transparent still keeps its busy error',async()=>{
 drawn=encoded=0;const original=CanvasRenderer.prototype.render;CanvasRenderer.prototype.render=async()=>true;try{const r=await renderStillFrame(editor);expect(await r.blob.text()).toBe('rendered');expect(encoded).toBe(1)}finally{CanvasRenderer.prototype.render=original}
 const owner=new CanvasRenderer({width:64,height:36,fps});owner.tryAcquireExclusive();try{await expect(renderStillFrame(editor,undefined,undefined,{preserveAlpha:true})).rejects.toThrow('busy')}finally{owner.releaseExclusive()}
});
