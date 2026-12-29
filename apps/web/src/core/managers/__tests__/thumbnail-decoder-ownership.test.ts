import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import {EditorCore} from '@/core';
import {CanvasRenderer} from '@/services/renderer/canvas-renderer';
import {VideoCache,videoCache as live} from '@/services/video-cache/service';
import {buildDefaultScene} from '@/timeline/scenes';
import {mediaTime} from '@/wasm';
import type {TProject} from '@/project/types';
const doc=Object.getOwnPropertyDescriptor(globalThis,'document');
function start(){
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();const scene=buildDefaultScene({name:'Timeline',isMain:true});const d=new Date(1700000000000);const p:TProject={metadata:{id:'synthetic-card',name:'Synthetic card',createdAt:d,updatedAt:d,duration:mediaTime({ticks:120000})},scenes:[scene],currentSceneId:scene.id,settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1280,height:720},background:{type:'color',color:'#000'}},version:31};editor.project.setActiveProject({project:p});editor.scenes.initializeScenes({scenes:[scene],currentSceneId:scene.id});
 const fake=()=>({width:0,height:0,getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(24*24*4).fill(255)})}),toDataURL:()=> 'data:image/jpeg;base64,synth-card'});Object.defineProperty(globalThis,'document',{value:{createElement:fake},configurable:true});
 const write=spyOn(editor.project,'updateThumbnail').mockResolvedValue();
 const run=()=> (editor.project as unknown as {updateThumbnailFromTimeline():Promise<boolean>}).updateThumbnailFromTimeline();return {editor,run,write};
}
afterEach(()=>{if(doc)Object.defineProperty(globalThis,'document',doc);else Reflect.deleteProperty(globalThis,'document');mock.restore();EditorCore.peekInstance()?.save.stop();EditorCore.reset()});
test('project card renderer owns its decoder, and clears only that decoder after successful thumbnail',async()=>{
 const {run,write}=start();const caches:VideoCache[]=[];const cleared:VideoCache[]=[];
 spyOn(CanvasRenderer.prototype,'renderToCanvas').mockImplementation(async function(this:CanvasRenderer){caches.push(this.videoCache);return true});
 spyOn(VideoCache.prototype,'clearAll').mockImplementation(function(this:VideoCache){cleared.push(this)});
 expect(await run()).toBe(true);expect(caches.length).toBeGreaterThan(0);expect(caches[0]).not.toBe(live);expect(cleared).toEqual([caches[0]!]);expect(write).toHaveBeenCalledTimes(1);
});
test('failed background card decode still releases its isolated decoder without clearing live playback',async()=>{
 const {run,write}=start();let owner:VideoCache|null=null;const cleared:VideoCache[]=[];
 spyOn(CanvasRenderer.prototype,'renderToCanvas').mockImplementation(async function(this:CanvasRenderer){owner=this.videoCache;throw Error('synthetic renderer fault')});
 spyOn(VideoCache.prototype,'clearAll').mockImplementation(function(this:VideoCache){cleared.push(this)});
 await expect(run()).rejects.toThrow('synthetic renderer fault');expect(owner).not.toBe(live);expect(cleared).toEqual([owner!]);expect(write).not.toHaveBeenCalled();
});
test('skipped card render cannot save an undrawn canvas instead of the available imported thumbnail',async()=>{
 const {editor,run,write}=start();spyOn(editor.media,'getAssets').mockReturnValue([{id:'source',type:'image',name:'Synthetic source',file:new File(['picture'],'source.png'),thumbnailUrl:'data:image/png;base64,source-thumbnail'}]);
 spyOn(CanvasRenderer.prototype,'renderToCanvas').mockResolvedValue(false);
 expect(await run()).toBe(true);expect(write).toHaveBeenCalledWith({thumbnail:'data:image/png;base64,source-thumbnail'});
});
