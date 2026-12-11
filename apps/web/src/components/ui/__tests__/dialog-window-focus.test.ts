import { describe, expect, test } from "bun:test";
import path from "node:path";
import { type BrowserSession, findChromeExecutable, withBrowserFixture } from "./_browser-harness";

const browserTest = test.skipIf(!findChromeExecutable());
const WEB_ROOT = path.resolve(import.meta.dir, "../../../..");
const BODY = '<div id="root"></div><script>window.process={env:{}};window.__errors=[];addEventListener("error",e=>{window.__errors.push(e.message);window.__ready=true});</script>';

// Keep the actual search, overlay store and floating-window components. Only unrelated
// editor services/catalogue are stubbed: the run target opens a window synchronously,
// just like sound/tools.ts's Mixer target once its lazy module is already loaded.
const SEARCH_STUBS: Record<string, string> = {
	"@/components/ui/icon": "export const HugeiconsIcon=()=>null;",
	"@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", WEB_ROOT))};`,
	"@/components/editor/panels/assets/assets-panel-store": "export const useAssetsPanelStore={getState:()=>({})};",
	"@/components/editor/panels/properties/reveal": "export const revealInspectorSection=()=>true;",
	"@/components/editor/panels/properties/slots": "export const getInspectorSection=()=>null, sectionAppliesTo=()=>false;",
	"@/actions/registry": "export const invokeAction=()=>window.__openWindow();",
	"@/actions/preconditions": "export const sayWhy=()=>{}, whyNot=()=>null;",
	"@/actions/names": "export const withoutNote=x=>x;",
	"@/core": "export const EditorCore={getInstance:()=>({})};",
	"@/effects/components/apply-effect": "export const applyEffectToSelection=()=>0;",
	"@/neural/settings-store": "export const useNeuralSettings={getState:()=>({})};",
	"@/timeline/element-utils": "export const buildEffectElement=()=>({}),getElementsAtTime=()=>[];",
	"./tools": 'export const findTools=()=>[{id:"sound-mixer",title:"Mixer",where:"Timeline · bar",target:{kind:"run",run:()=>{window.__openWindow();return true;}}}];export const quickTools=findTools;',
};

type WindowKind = "tool" | "workspace";

function windowMarkup(kind: WindowKind, close: string): string {
	return kind === "tool"
		? `<ToolWindow id="focus-tool" title="AI tool" defaultRect={()=>({x:80,y:80,w:500,h:400})} minSize={{w:300,h:220}} onClose={${close}}><button id="inside-window">Inside</button></ToolWindow>`
		: `<WorkspaceWindow id="mixer" title="Mixer" minSize={{w:360,h:260}} onClose={${close}}><button id="inside-window">Inside</button></WorkspaceWindow>`;
}

function searchFixture(kind: WindowKind, motion: "system" | "reduced", delay = 0): string {
	return `
import React,{useState,useEffect} from "react";
import {createRoot} from "react-dom/client";
import {ToolSearch,ToolSearchButton,useToolSearch} from "@/components/editor/tool-search/tool-search";
import {ToolWindow} from "@/components/ui/tool-window";
import {WorkspaceWindow} from "@/components/ui/workspace-window";
import {TooltipProvider} from "@/components/ui/tooltip";
function App(){
 const [open,setOpen]=useState(false);
 useEffect(()=>{
  window.__openWindow=()=>${delay ? `setTimeout(()=>setOpen(true),${delay})` : "setOpen(true)"};
  window.__openSearch=()=>useToolSearch.getState().setOpen(true);
  document.documentElement.dataset.gzMotion="${motion}";
  window.__ready=true;
 },[]);
 return <TooltipProvider><button id="editor-anchor">AI</button><ToolSearchButton/><ToolSearch/>{open&&(${windowMarkup(kind, "()=>setOpen(false)")})}</TooltipProvider>;
}
createRoot(document.getElementById("root")).render(<App/>);
`;
}

async function waitFor(page: BrowserSession, expression: string): Promise<void> {
	for (let i = 0; i < 60; i++) {
		if (await page.evaluate<boolean>(expression)) return;
		await page.wait(30);
	}
	throw new Error(`Timed out waiting for ${expression}`);
}

async function assertNoErrors(page: BrowserSession): Promise<void> {
	expect(await page.evaluate<string[]>("window.__errors")).toEqual([]);
}

async function searchRoundTrip(page: BrowserSession, editorOrigin = false): Promise<void> {
	await assertNoErrors(page);
	if (editorOrigin) {
		await page.evaluate('document.querySelector("#editor-anchor").focus(); window.__openSearch()');
	} else {
		await page.evaluate('(()=>{const b=document.querySelector("[data-tool-search-button]");b.focus();b.click()})()');
	}
	await waitFor(page, 'document.activeElement?.hasAttribute("data-tool-search-input")');
	expect(await page.evaluate<number>('document.querySelectorAll("[data-tool-result]").length')).toBe(1);
	await page.pressKey("Enter", "Enter", 13, 0);
	await waitFor(page, '!!document.querySelector("[data-gz-surface=window]") && !document.querySelector("[data-tool-search]")');
	// Check after the exiting FocusScope's delayed restore, not just the new window's first autofocus.
	await page.wait(180);
	await assertNoErrors(page);
	expect(await page.evaluate<boolean>('!!document.activeElement?.closest("[data-gz-surface=window]")')).toBe(true);
	await page.pressKey("Escape", "Escape", 27, 0);
	await waitFor(page, '!document.querySelector("[data-gz-surface=window]")');
	await page.wait(30);
	expect(await page.evaluate<boolean>(editorOrigin
		? 'document.activeElement?.id==="editor-anchor"'
		: 'document.activeElement?.hasAttribute("data-tool-search-button")')).toBe(true);
}

const CONTROLS = `
import React,{useState,useEffect} from "react";
import {createRoot} from "react-dom/client";
import {Dialog,DialogContent,DialogTitle} from "@/components/ui/dialog";
import {ToolWindow} from "@/components/ui/tool-window";
import {TooltipProvider} from "@/components/ui/tooltip";
function App(){
 const [open,setOpen]=useState(false),[child,setChild]=useState(false),[windowOpen,setWindowOpen]=useState(true);
 useEffect(()=>{window.__ready=true;},[]);
 return <TooltipProvider>
  <button id="outside-dialog" onClick={()=>setOpen(true)}>Settings</button>
  {windowOpen&&<ToolWindow id="existing-tool" title="Existing tool" defaultRect={()=>({x:500,y:200,w:350,h:300})} minSize={{w:300,h:200}} onClose={()=>setWindowOpen(false)}><button>Existing control</button></ToolWindow>}
  <Dialog open={open} onOpenChange={setOpen}><DialogContent data-testid="parent-dialog"><DialogTitle>Parent</DialogTitle><button id="child-trigger" onClick={()=>setChild(true)}>Confirm</button></DialogContent></Dialog>
  <Dialog open={child} onOpenChange={setChild}><DialogContent data-testid="child-dialog"><DialogTitle>Child</DialogTitle><button>Inside child</button></DialogContent></Dialog>
 </TooltipProvider>;
}
createRoot(document.getElementById("root")).render(<App/>);
`;

const MENU_FIXTURE = `
import React,{useState,useEffect} from "react";
import {createRoot} from "react-dom/client";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from "@/components/ui/dropdown-menu";
import {ToolWindow} from "@/components/ui/tool-window";
import {WorkspaceWindow} from "@/components/ui/workspace-window";
import {TooltipProvider} from "@/components/ui/tooltip";
function App(){
 const [kind,setKind]=useState("");
 useEffect(()=>{window.__ready=true;},[]);
 return <TooltipProvider>
  <button id="direct-tool" onClick={()=>setKind("tool")}>Tool</button>
  <button id="direct-workspace" onClick={()=>setKind("workspace")}>Mixer</button>
  <DropdownMenu><DropdownMenuTrigger asChild><button id="window-menu">Windows</button></DropdownMenuTrigger>
   <DropdownMenuContent><DropdownMenuItem onSelect={()=>setKind("tool")}>Tool</DropdownMenuItem><DropdownMenuItem onSelect={()=>setKind("workspace")}>Mixer</DropdownMenuItem></DropdownMenuContent>
  </DropdownMenu>
  {kind==="tool"&&(${windowMarkup("tool", '()=>setKind("")')})}
  {kind==="workspace"&&(${windowMarkup("workspace", '()=>setKind("")')})}
 </TooltipProvider>;
}
createRoot(document.getElementById("root")).render(<App/>);
`;

describe("Search/dialog to floating window keyboard handoff", () => {
	for (const kind of ["tool", "workspace"] as const) {
		for (const motion of ["system", "reduced"] as const) {
			browserTest(`${kind}, ${motion}: search → window → Escape keeps and returns focus over repeated cycles`, async () => {
				await withBrowserFixture({ entrySource: searchFixture(kind, motion), stubs: SEARCH_STUBS, bodyHtml: BODY }, async (page) => {
					await searchRoundTrip(page);
					// Reopen immediately after the first closed window is removed; no stale target from its prior lifetime.
					await searchRoundTrip(page, true);
				});
			}, 20000);
		}
	}

	browserTest("late lazy window mount still captures the restored editor origin", async () => {
		await withBrowserFixture({ entrySource: searchFixture("workspace", "system", 350), stubs: SEARCH_STUBS, bodyHtml: BODY }, async (page) => {
			await searchRoundTrip(page, true);
		});
	}, 20000);

	browserTest("a pre-existing window does not steal a dialog's return focus; nested Escape restores the parent first", async () => {
		await withBrowserFixture({ entrySource: CONTROLS, bodyHtml: BODY }, async (page) => {
			await assertNoErrors(page);
			await page.evaluate('(()=>{const b=document.querySelector("#outside-dialog");b.focus();b.click()})()');
			await waitFor(page, '!!document.querySelector("[data-testid=parent-dialog]")');
			await page.wait(180);
			await page.evaluate('(()=>{const b=document.querySelector("#child-trigger");b.focus();b.click()})()');
			await waitFor(page, '!!document.activeElement?.closest("[data-testid=child-dialog]")');
			await page.wait(180);
			await page.pressKey("Escape", "Escape", 27, 200);
			await waitFor(page, '!document.querySelector("[data-testid=child-dialog]")');
			expect(await page.evaluate<string>('document.querySelector("[data-testid=parent-dialog]")?.getAttribute("data-state")')).toBe("open");
			expect(await page.evaluate<string>("document.activeElement.id")).toBe("child-trigger");
			await page.pressKey("Escape", "Escape", 27, 200);
			expect(await page.evaluate<string>("document.activeElement.id")).toBe("outside-dialog");
			expect(await page.evaluate<number>('document.querySelectorAll("[data-gz-surface=window]").length')).toBe(1);
			await assertNoErrors(page);
		});
	}, 20000);

	browserTest("direct and ephemeral menu openers both restore a connected trigger after window close", async () => {
		await withBrowserFixture({ entrySource: MENU_FIXTURE, bodyHtml: BODY }, async (page) => {
			for (const kind of ["tool", "workspace"] as const) {
				for (const menu of [false, true]) {
					if (menu) {
						await page.evaluate('document.querySelector("#window-menu").focus()');
						await page.pressKey("Enter", "Enter", 13, 180);
						if (kind === "workspace") await page.pressKey("ArrowDown", "ArrowDown", 40, 50);
						await page.pressKey("Enter", "Enter", 13, 0);
					} else {
						await page.evaluate(`(()=>{const b=document.querySelector("#direct-${kind}");b.focus();b.click()})()`);
					}
					await waitFor(page, '!!document.querySelector("[data-gz-surface=window]")');
					await page.wait(180);
					expect(await page.evaluate<boolean>('!!document.activeElement?.closest("[data-gz-surface=window]")')).toBe(true);
					await page.pressKey("Escape", "Escape", 27, 60);
					expect(await page.evaluate<number>('document.querySelectorAll("[data-gz-surface=window]").length')).toBe(0);
					expect(await page.evaluate<string>("document.activeElement.id")).toBe(menu ? "window-menu" : `direct-${kind}`);
				}
			}
			await assertNoErrors(page);
		});
	}, 20000);
});
