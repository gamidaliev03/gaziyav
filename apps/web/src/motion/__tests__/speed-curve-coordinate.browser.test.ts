import { expect, test } from "bun:test";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";

const FIXTURE = `
import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import {SpeedCurveEditor} from "@/motion/components/speed-curve-editor";
import {buildCurve} from "@/retime/curve";
const base=buildCurve("montage");
function Harness(){
 const [width,setWidth]=useState(280), [curve,setCurve]=useState(base), [preview,setPreview]=useState(null),[epoch,setEpoch]=useState(0);
 const svg=()=>document.querySelector("[data-speed-curve-editor] svg");
 const screen=(x,y)=>new DOMPoint(x,y).matrixTransform(svg().getScreenCTM());
 window.__qa={
  reset:w=>{setWidth(w);setCurve(base);setPreview(null);setEpoch(e=>e+1);},
  result:()=>({curve,preview,box:[svg().getBoundingClientRect().width,svg().getBoundingClientRect().height]}),
  move:(type,x,y)=>{
   const circle=svg().querySelector('[data-curve-point="2"]');
   // Synthetic PointerEvents cannot capture. Real capture was already exercised in the native app.
   circle.setPointerCapture=()=>{};circle.hasPointerCapture=()=>true;circle.releasePointerCapture=()=>{};
   const p=screen(x,y);
   circle.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,isPrimary:true,pointerType:"mouse",pointerId:1,button:0,buttons:type==="pointerup"?0:1,clientX:p.x,clientY:p.y}));
  },
  add:(x,y)=>{
   const p=screen(x,y);
   svg().dispatchEvent(new MouseEvent("dblclick",{bubbles:true,cancelable:true,button:0,clientX:p.x,clientY:p.y}));
  }
 };
 window.__ready=true;
 return <div style={{width,margin:20}}><SpeedCurveEditor key={epoch} curve={curve} onPreview={setPreview} onCommit={c=>{setCurve(c);setPreview(null);}} onCancel={()=>setPreview(null)}/></div>;
}
createRoot(document.getElementById("root")).render(<Harness />);
`;

type Point = { x: number; y: number };
type State = { curve: {points: Point[]}; preview: {points: Point[]} | null; box: [number,number] };
test.skipIf(!findChromeExecutable())("Curve graph edits use true SVG coordinates at exact, wide and narrow inspector widths", async () => {
	await withBrowserFixture({entrySource:FIXTURE,width:650,height:300}, async page=>{
		const snap = () => page.evaluate<State>("window.__qa.result()");
		const errors: string[] = [];
		for (const width of [280, 360, 180]) {
			await page.evaluate(`window.__qa.reset(${width})`); await page.wait(80);
			const before=await snap();
			expect(before.box).toEqual([width,120]);
			// The third Montage point (0.4, .6x) has viewBox x=114.
			// Move exactly vertically to 0.1x (viewBox y=108), keeping screen X.
			await page.evaluate("window.__qa.move('pointerdown',114,70.64873998158511)");await page.wait(40);
			await page.evaluate("window.__qa.move('pointermove',114,108)");await page.wait(40);
			const held=await snap();
			expect(held.curve).toEqual(before.curve);
			expect(held.preview).not.toBeNull();
			await page.evaluate("window.__qa.move('pointerup',114,108)");await page.wait(40);
			const released=await snap();
			expect(released.preview).toBeNull();
			expect(released.curve).toEqual(held.preview!);
			const point=released.curve.points[2];
			if(Math.abs(point.x-.4)>1e-5 || Math.abs(point.y-.1)>1e-5)
				errors.push(`vertical width=${width}: ${JSON.stringify(point)}`);
			// Double-click empty curve area at source fraction .7 and speed 1x.
			await page.evaluate("window.__qa.add(192,60)");await page.wait(40);
			const added=await snap();
			expect(added.curve.points.length).toBe(before.curve.points.length+1);
			// MouseEvent coordinates can be integer CSS pixels; allow a one-pixel equivalent.
			const inserted=added.curve.points.find(p=>p.x>.6&&p.x<.8);
			if(!inserted || Math.abs(inserted.x-.7)>.006 || Math.abs(inserted.y-1)>.03)
				errors.push(`add width=${width}: ${JSON.stringify(inserted)}`);
		}
		expect(errors).toEqual([]);
	});
},30000);
