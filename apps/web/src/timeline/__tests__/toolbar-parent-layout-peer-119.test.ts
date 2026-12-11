import {expect,test} from "bun:test";
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {withBrowserFixture,findChromeExecutable} from "@/components/ui/__tests__/_browser-harness";
import {timelineShellFixture119} from "./_timeline-shell-fixture-119";

const evidence=process.env.PEER_TIMELINE_119_EVIDENCE;
const measure=`(() => {
 const panel=document.querySelector('[data-timeline-panel]');
 if(!panel)throw new Error("Timeline did not mount: "+JSON.stringify(window.__errors));
 const toolbar=panel.querySelector('[data-timeline-toolbar]'),scroll=panel.querySelector('[data-timeline-tracks-scroll]');
 const ruler=panel.querySelector('[role=slider][aria-label="Timeline ruler"]');
 const body=scroll.parentElement.parentElement,head=ruler.parentElement;
 const rect=(el)=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height};};
 const rows=[...panel.querySelectorAll('[data-timeline-track-row]')].map(el=>({id:el.dataset.timelineTrackRow,...rect(el),label:rect(panel.querySelector('[data-track-label="'+el.dataset.timelineTrackRow+'"]'))}));
 const playhead=panel.querySelector('[aria-label="Timeline playhead"]');
 return {panel:rect(panel),toolbar:rect(toolbar),body:rect(body),ruler:rect(ruler),header:rect(head),scroll:rect(scroll),playhead:rect(playhead),rows,scrollLeft:scroll.scrollLeft,scrollTop:scroll.scrollTop,rulerScrollLeft:head.parentElement.scrollLeft,zoom:window.__zoom,errors:window.__errors,seeks:window.__seeks};
})()`;

test.skipIf(!findChromeExecutable())("peer: actual Timeline keeps body/ruler/rows and scrolling aligned as toolbar wraps",async()=>{
 if(evidence)mkdirSync(evidence,{recursive:true});
 const results=await withBrowserFixture(timelineShellFixture119,async session=>{
   await session.wait(150);
   const rows:any[]=[];
   for(const width of [1440,720,640,480,360,720]){
     await session.evaluate(`window.__setWidth(${width})`);
     await session.wait(120);
     await session.evaluate(`(()=>{const s=document.querySelector('[data-timeline-tracks-scroll]');s.scrollLeft=125;s.scrollTop=60;s.dispatchEvent(new Event('scroll'));})()`);
     await session.wait(80);
     const row=await session.evaluate<any>(measure);
     rows.push(row);
     if(evidence&&[480,360,1440].includes(width))writeFileSync(join(evidence,`shell-${width}.png`),Buffer.from(await session.captureScreenshot(),"base64"));
   }
   // Actual seek controller consumes current track viewport coordinates after wrapping.
   await session.evaluate("window.__setWidth(480);window.__seeks=[]");
   await session.wait(100);
   const compact=await session.evaluate<any>(measure);
   // Click direct background beneath the rows to avoid synthetic clip targets.
   await session.evaluate(`(()=>{const s=document.querySelector('[data-timeline-tracks-scroll]');s.scrollTop=0;s.scrollLeft=125;s.dispatchEvent(new Event('scroll'));})()`);
   await session.wait(60);
   const target=await session.evaluate<any>(`(()=>{const s=document.querySelector('[data-timeline-tracks-scroll]');const r=s.getBoundingClientRect();return {x:r.left+50,y:r.top+1};})()`);
   await session.clickMouse(target.x,target.y);
   await session.wait(60);
   const afterSeek=await session.evaluate<any>(measure);
   // Parent viewport height also shrinks; body stays bounded rather than overflowing under its toolbar.
   await session.evaluate("window.__setHeight(180)");
   await session.wait(120);
   const short=await session.evaluate<any>(measure);
   return {rows,compact,afterSeek,short};
 });
 if(evidence)writeFileSync(join(evidence,"parent-layout.json"),JSON.stringify(results,null,2));
 for(const row of results.rows){
   expect(row.errors).toEqual([]);
   expect(row.toolbar.height).toBe(row.panel.width>=720?32:64);
   expect(row.body.top).toBeCloseTo(row.toolbar.bottom,1);
   expect(row.ruler.top).toBeCloseTo(row.body.top,1);
   expect(row.ruler.height).toBe(22);
   expect(row.header.height).toBe(results.rows[0].header.height);
   expect(row.header.height).toBeGreaterThan(row.ruler.height);
   expect(row.scroll.top).toBeCloseTo(row.header.bottom,1);
   expect(row.body.bottom).toBeLessThanOrEqual(row.panel.bottom);
   expect(row.playhead.top).toBeCloseTo(row.body.top,1);
   expect(row.playhead.bottom).toBeLessThanOrEqual(row.body.bottom);
   expect(row.scrollLeft).toBe(125);
   expect(row.rulerScrollLeft).toBe(125);
   expect(row.scrollTop).toBe(60);
   for(const track of row.rows){
     expect(track.top).toBeCloseTo(track.label.top,1);
     expect(track.height).toBe(track.label.height);
   }
 }
 expect(results.afterSeek.errors).toEqual([]);
 expect(results.afterSeek.seeks).toEqual([420000]);
 expect(results.short.toolbar.height).toBe(64);
 expect(results.short.scroll.height).toBeGreaterThan(0);
 expect(results.short.body.top).toBeCloseTo(results.short.toolbar.bottom,1);
 expect(results.short.body.bottom).toBeLessThanOrEqual(results.short.panel.bottom);
},30000);
