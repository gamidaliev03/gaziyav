import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";
import { responsiveContextFixture120 } from "./_responsive-context-fixture-120";

let entry = responsiveContextFixture120.entrySource;
function replace(needle: string, value: string) {
	if (!entry.includes(needle)) throw new Error("Actual Editor fixture changed: "+needle);
	entry = entry.replace(needle,value);
}
replace('import {createRoot} from "react-dom/client";',
	'import {createRoot} from "react-dom/client";\nimport {createPortal} from "react-dom";\nimport {Popover,PopoverContent,PopoverTrigger} from "@/components/ui/popover";');
replace('const root=createRoot(', 'let root=createRoot(');
replace('unmount:()=>root.unmount()',
	'unmount:()=>root.unmount(),remount:()=>{root=createRoot(document.getElementById("root"));root.render(<TooltipProvider><Editor/></TooltipProvider>)}');
entry += `
let peerRoot=null,peerNode=null,peerPositions=[];
const changes=[];
const watch=usePanelStore.subscribe((state,before)=>{
 if(state.compactSide!==before.compactSide||state.compactFolded!==before.compactFolded)changes.push({side:state.compactSide,folded:state.compactFolded});
});
function PeerTools(){
 const [open,setOpen]=React.useState(null);
 return ["media","details"].map(side=>createPortal(
  <div data-peer-tools={side} style={{position:"absolute",bottom:8,right:8,zIndex:80}}>
   <Popover open={open===side} onOpenChange={value=>setOpen(value?side:null)}>
    <PopoverTrigger asChild><button id={"peer-"+side+"-open"} className="rounded border bg-background px-2 py-1 text-xs">Peer tools</button></PopoverTrigger>
    <PopoverContent data-peer-popover={side} side="top" align="end" className="flex flex-col gap-2">
     <label className="flex flex-col gap-2 text-xs">Portal field<input id={"peer-"+side+"-input"} className="h-8 border rounded bg-background px-2" defaultValue="Neutral local fixture"/></label>
     <button id={"peer-"+side+"-action"} className="rounded border px-2 py-1 text-xs">Portal action</button>
    </PopoverContent>
   </Popover>
  </div>,window.__hosts[side],side));
}
window.__peer={
 changes,
 fold:value=>usePanelStore.getState().setCompactFolded(value),
 mountControls:()=>{
  peerPositions=Object.values(window.__hosts).map(host=>[host,host.style.position]);
  for(const side of ["media","details"])window.__hosts[side].style.position="relative";
  peerNode=document.createElement("div");document.body.appendChild(peerNode);
  peerRoot=createRoot(peerNode);peerRoot.render(<TooltipProvider><PeerTools/></TooltipProvider>);
 },
 unmountControls:()=>{
  peerRoot?.unmount();peerNode?.remove();
  for(const [host,position]of peerPositions)host.style.position=position;
 },
 afterUnmountTargets:()=>{
  const button=document.createElement("button");button.id="peer-after-details";button.dataset.panelHost="details";
  button.textContent="Detached context target";button.style.cssText="position:fixed;left:20px;top:20px;padding:12px";document.body.appendChild(button);
 },
 cleanup:()=>watch()
};
`;
const fixture = { ...responsiveContextFixture120, entrySource: entry };
const snapshot = `(() => {
 const state=window.__qa.snapshot(),focus=document.activeElement;
 return {...state,layout:document.querySelector("[data-layout-class]")?.dataset.layoutClass??null,shown:document.querySelector("[data-compact-side]")?.dataset.compactSide??null,focus:focus?.id??"",focusHost:focus?.closest("[data-panel-host]")?.dataset.panelHost??null,portal:focus?.closest("[data-peer-popover]")?.dataset.peerPopover??null,errors:window.__errors};
})()`;
const core = "(()=>{const {selection,tracks,history,time}=window.__qa.snapshot();return {selection,tracks,history,time}})()";

test.skipIf(!findChromeExecutable())("peer responsive120: portal boundaries, fold intent and listener lifetime",async()=>{
	const report:any={source:"b3feb2e2be910e45cd0e63d7920d9ee78c1dc19f",checkpoints:[]};
	const out=process.env.PEER_RESPONSIVE_120_EVIDENCE;
	try {
		await withBrowserFixture(fixture,async page=>{
			await page.wait(250);await page.evaluate("document.fonts.ready");
			expect(await page.evaluate("window.__errors")).toEqual([]);
			expect(await page.evaluate('document.querySelector("[data-inspector-tab-button=effects]").textContent.trim()')).toBe("Effects");
			const original=await page.evaluate(core);
			await page.evaluate("window.__qa.captureHosts();window.__peer.mountControls();true");await page.wait(80);
			const capture=async(name:string)=>{
				const value=await page.evaluate<any>(snapshot);report.checkpoints.push({name,...value});return value;
			};
			const click=async(selector:string)=>{
				const p=await page.evaluate<any>("(()=>{const e=document.querySelector("+JSON.stringify(selector)+");if(!e)throw Error('Missing target');e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:e.contains(document.elementFromPoint(x,y))}})()");
				expect(p.hit).toBe(true);await page.clickMouse(p.x,p.y);await page.wait(100);
			};
			const resize=async(width:number)=>{
				await page.resize(width,720);await page.wait(140);
				expect(await page.evaluate("window.__errors")).toEqual([]);
			};

			// A portal is outside both hosts. Its trigger selects context, and outside
			// dismissal must leave the side the user's destination actually belongs to.
			await click("[data-inspector-tab-button=effects]");
			await click("#peer-details-open");
			let state=await capture("inspector-portal-open");
			expect(state.side).toBe("details");expect(state.portal).toBe("details");expect(state.focusHost).toBeNull();
			await page.pressKey("Tab","Tab",9,30);
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("details");
			await click("[data-tab-group=text]");
			state=await capture("inspector-portal-to-media");
			expect(state.side).toBe("media");
			expect(await page.evaluate('document.querySelector("[data-peer-popover]")===null')).toBe(true);
			await click("#peer-media-open");
			state=await capture("media-portal-open");expect(state.side).toBe("media");expect(state.focusHost).toBeNull();
			await click("[data-inspector-tab-button=effects]");
			state=await capture("media-portal-to-inspector");expect(state.side).toBe("details");
			expect(await page.evaluate('document.querySelector("[data-peer-popover]")===null')).toBe(true);

			// Keyboard entry and Escape restore only the existing Popover trigger.
			await page.evaluate('document.querySelector("#peer-details-open").focus()');
			await page.pressKey("Enter","Enter",13,80);
			expect((await capture("keyboard-portal")).focusHost).toBeNull();
			await page.pressKey("Escape","Escape",27,100);
			expect(await page.evaluate("document.activeElement.id")).toBe("peer-details-open");
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("details");

			// Explicit navigation changes context but never focuses an unrelated panel.
			await click("#peer-details-open");
			await page.evaluate("window.__peerFocus=document.activeElement;true");
			await page.evaluate('window.__qa.openAssets("sounds")');await page.wait(60);
			expect(await page.evaluate("window.__peerFocus===document.activeElement")).toBe(true);
			state=await capture("external-navigation-keeps-portal-focus");expect(state.side).toBe("media");expect(state.portal).toBe("details");
			await page.pressKey("Escape","Escape",27,100);
			await click("#asset-search");
			await page.evaluate("window.__peer.changes.length=0");
			await click("#player-outside");await click("#timeline-outside");
			expect(await page.evaluate("window.__peer.changes")).toEqual([]);
			state=await capture("outside-pointer-keeps-media");expect(state.side).toBe("media");
			await page.evaluate("window.__peerFocus=document.activeElement;true");
			await page.evaluate("window.__qa.reveal()");await page.wait(60);
			expect(await page.evaluate("window.__peerFocus===document.activeElement")).toBe(true);
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("details");
			await page.evaluate('document.querySelector("#player-outside").focus();window.__peer.changes.length=0');
			await page.pressKey("Tab","Tab",9,40);
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("details");
			expect(await page.evaluate("window.__peer.changes")).toEqual([]);

			// Oscillation checks stale active=true subscriptions: wide navigation may
			// remember a side but must never unfold the saved compact rail.
			for(let cycle=0;cycle<2;cycle++){
				await resize(720);
				if(await page.evaluate("window.__qa.snapshot().folded"))await click("[data-compact-tab=details]");
				await click("[data-compact-fold]");
				expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(true);
				await resize(1440);
				await page.evaluate("window.__qa.openAssets("+JSON.stringify(cycle?"text":"sounds")+")");await page.wait(40);
				expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(true);
				await page.evaluate("window.__qa.reveal()");await page.wait(40);
				expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(true);
				await resize(720);
				state=await capture("fold-roundtrip-"+cycle);
				expect(state.side).toBe("details");expect(state.folded).toBe(true);
				await page.evaluate("window.__qa.reveal()");await page.wait(60);
				expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(false);
			}
			await click("[data-compact-fold]");
			await page.evaluate('window.__qa.openAssets("media")');await page.wait(80);
			state=await capture("compact-media-command-unfolds");expect(state.side).toBe("media");expect(state.folded).toBe(false);
			expect(await page.evaluate("window.__qa.sameHosts()")).toBe(true);
			expect(await page.evaluate(core)).toEqual(original);
			if(out){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,"compact-media.png"),Buffer.from(await page.captureScreenshot(),"base64"))}

			// After unmount, none of the three production event/subscription routes may
			// mutate the remembered side. Real focusin and pointer input still fire.
			await page.evaluate("window.__peer.unmountControls();window.__qa.unmount();true");await page.wait(60);
			await page.evaluate('window.__qa.setSide("media");window.__peer.fold(true);window.__peer.afterUnmountTargets();true');
			await page.evaluate('document.querySelector("#peer-after-details").focus()');
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("media");
			await click("#peer-after-details");
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("media");
			await page.evaluate('window.__qa.setSide("details");window.__qa.openAssets("sounds")');await page.wait(30);
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("details");
			await page.evaluate('window.__qa.setSide("media");window.__qa.reveal()');await page.wait(30);
			state=await capture("after-unmount");expect(state.side).toBe("media");expect(state.folded).toBe(true);
			expect(await page.evaluate(core)).toEqual(original);

			// A fresh mount gets fresh listeners; prior cleanup must not disable or
			// duplicate the next Editor instance's context following.
			await page.evaluate('document.querySelector("#peer-after-details").remove();window.__qa.remount();true');
			await resize(1440);await page.wait(180);
			await click("[data-inspector-tab-button=effects]");
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("details");
			await click("#asset-search");
			state=await capture("remounted-editor");expect(state.side).toBe("media");expect(state.folded).toBe(true);
			expect(await page.evaluate(core)).toEqual(original);
			expect(state.errors).toEqual([]);
			await page.evaluate("window.__qa.unmount();window.__peer.cleanup();true");
			report.requests=await page.evaluate("window.__requests");
		});
	} finally {
		if(out){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,"peer-responsive-results.json"),JSON.stringify(report,null,2)+"\n")}
	}
},30000);
