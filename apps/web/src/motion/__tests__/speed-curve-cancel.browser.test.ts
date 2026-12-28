import { expect, test } from "bun:test";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";

const FIXTURE = `
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { SpeedCurveEditor } from "@/motion/components/speed-curve-editor";
import { cancelInteraction } from "@/editor/cancel-interaction";
import { buildCurve } from "@/retime/curve";

const initial = buildCurve("montage");
function Harness() {
	const [curve, setCurve] = useState(initial);
	const [preview, setPreview] = useState(null);
	const [history, setHistory] = useState([]);
	const [selected, setSelected] = useState(true);
	const [epoch, setEpoch] = useState(0);
	useEffect(() => {
		const key = (e) => { if (e.key === "Escape" && !cancelInteraction()) setSelected(false); };
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, []);
	window.__qa = {
		reset: () => { setCurve(initial); setPreview(null); setHistory([]); setSelected(true); setEpoch(v => v+1); },
		hide: () => setSelected(false),
		undo: () => { if (history.length) { setCurve(history[history.length-1]); setHistory(h => h.slice(0,-1)); } },
		snapshot: () => ({curve, preview, depth: history.length, selected, shown: [...document.querySelectorAll("[data-curve-point]")].map(n => [n.getAttribute("cx"),n.getAttribute("cy")])}),
		// Untrusted PointerEvents cannot establish native capture. Stub only capture while
		// exercising the real React pointer handlers. Native app drag is checked separately.
		send: (type, dx=0, dy=0, pid=1) => {
			const circle = document.querySelector('[data-curve-point="1"]');
			if (!circle) return false;
			circle.setPointerCapture = () => {};
			circle.releasePointerCapture = () => {};
			circle.hasPointerCapture = () => true;
			const r = circle.getBoundingClientRect();
			circle.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true,
				pointerId: pid, pointerType:"mouse", button:0, buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
				clientX:r.left+r.width/2+dx, clientY:r.top+r.height/2+dy }));
			return true;
		}
	};
	window.__ready = true;
	return <div style={{width:280, margin:20}}>{selected && <SpeedCurveEditor key={epoch} curve={curve} onPreview={setPreview}
		onCancel={() => setPreview(null)} onCommit={c=> {setHistory(h=>[...h,curve]);setCurve(c);setPreview(null);}}/>}</div>;
}
createRoot(document.getElementById("root")).render(<Harness />);
`;

type Snapshot = { curve: unknown; preview: unknown; depth: number; selected: boolean; shown: string[][] };
test.skipIf(!findChromeExecutable())("Speed Ramp: Escape, pointercancel and unmount discard the drag; release commits once", async () => {
	await withBrowserFixture({ entrySource: FIXTURE, width: 500, height: 300 }, async (page) => {
		const snap = () => page.evaluate<Snapshot>("window.__qa.snapshot()");
		const send = async (event: string, dx = 0, dy = 0) => {
			await page.evaluate("window.__qa.send(" + JSON.stringify(event) + "," + dx + "," + dy + ")");
			await page.wait(40);
		};
		const failures: string[] = [];
		for (const cancel of ["escape", "pointercancel", "unmount", "release"]) {
			await page.evaluate("window.__qa.reset()");
			await page.wait(80);
			const baseline = await snap();
			await send("pointerdown");
			await send("pointermove", 15, 18);
			const held = await snap();
			expect(held.preview).not.toBeNull();
			expect(held.preview).not.toEqual(baseline.curve);
			expect(held.curve).toEqual(baseline.curve);
			expect(held.depth).toBe(0);
			if (cancel === "escape") await page.pressKey("Escape", "Escape", 27);
			else if (cancel === "pointercancel") await send("pointercancel");
			else if (cancel === "unmount") { await page.evaluate("window.__qa.hide()"); await page.wait(80); }
			else await send("pointerup");
			const ended = await snap();
			if (cancel !== "release") {
				await send("pointermove", -10, -15);
				await send("pointerup");
				const late = await snap();
				const unchanged = [ended,late].every(s => s.preview === null && s.depth === 0 && JSON.stringify(s.curve) === JSON.stringify(baseline.curve));
				const visible = cancel === "unmount" ? !ended.selected : ended.selected && JSON.stringify(ended.shown) === JSON.stringify(baseline.shown);
				if (!unchanged || !visible) failures.push(cancel+":"+JSON.stringify({unchanged,visible,endedDepth:ended.depth,lateDepth:late.depth,hasPreview:ended.preview!=null,selected:ended.selected}));
			} else {
				expect(ended.depth).toBe(1);
				expect(ended.preview).toBeNull();
				expect(ended.curve).toEqual(held.preview);
				await page.evaluate("window.__qa.undo()");
				await page.wait(80);
				expect(await snap()).toEqual(baseline);
			}
		}
		expect(failures).toEqual([]);
	});
}, 30000);
