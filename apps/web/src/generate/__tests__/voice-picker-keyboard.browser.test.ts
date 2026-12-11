import { describe, expect, test } from "bun:test";
import { findChromeExecutable, withBrowserFixture, type BrowserSession } from "../../components/ui/__tests__/_browser-harness";

const stubs: Record<string, string> = {
	"@/demo/flag": "export const DEMO=false;",
	"@/core": "export const EditorCore={getInstance:()=>({playback:{getIsPlaying:()=>false,pause(){}}})};",
	"@/studio/client/api": "export const studioApi={renameVoice:(id,name)=>{globalThis.__rename.push({id,name});return Promise.resolve({})}};",
	"@/studio/client/studio-store": 'import {create} from "zustand";export const useStudioStore=create(()=>({setServer(){}}));',
	"@/trending/voices": "export const trendSampleUrl=()=>null;export const trendVoicesFor=()=>[];",
	"@/wavespeed/voice-platforms": "export const platformById=()=>null;export const platformOf=()=>null;",
	"@/fal/models": "export const usd=n=>String(n);",
	"@/preview/audio-focus": "export const registerAudioPreview=()=>{};",
	"../space": "export const clearToolPlayer=()=>{};export const setToolPlayer=()=>{};",
	"../voice-samples": 'import {create} from "zustand";export const useKeptSamples=create(()=>({ids:new Set(),making:new Set(),loaded:true}));export const loadKeptSamples=()=>{};export const makeSample=()=>{throw Error("Paid sample creation disabled")};export const samplePrice=()=>null;export const sampleKey=(id,model)=>id+model;export const sampleUrlFor=c=>c?.sample;',
	"@hugeicons/core-free-icons": "export const Loading03Icon=null,Cancel01Icon=null,PencilEdit02Icon=null,PlayIcon=null,StopIcon=null,VoiceIcon=null,Tick02Icon=null,ArrowUp01Icon=null,ArrowDown01Icon=null;",
};

function fixture(lang: "en" | "ru", searchable = true): string {
	return `
import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {VoicePicker} from "@/generate/components/voice-picker";
import {setLanguage} from "@/i18n";
setLanguage(${JSON.stringify(lang)});
window.__picks=[];window.__adds=0;window.__removes=[];window.__rename=[];window.__plays=[];window.__errors=[];
window.addEventListener("error",e=>window.__errors.push(e.message));
window.addEventListener("unhandledrejection",e=>window.__errors.push(String(e.reason)));
window.fetch=()=>Promise.reject(Error("External IO disabled"));
window.Audio=class {constructor(src){this.src=src}play(){window.__plays.push(this.src);return Promise.resolve()}pause(){}removeAttribute(name){if(name==="src")this.src=""}load(){}};
const cards=Array.from({length:${searchable ? 10 : 3}},(_,i)=>({id:i===9?"local:9":"voice-"+i,name:i===0?"Alpha":i===1?"Bravo":i===2?"Charlie":i===9?"Saved clone":"Voice "+i,sample:"/fixture/"+i,groups:[i===9?"mine":"female"]}));
function App(){const [value,setValue]=useState("voice-1");window.__setValue=setValue;return <div style={{padding:20,width:380}}><VoicePicker cards={cards} value={value} onPick={v=>{window.__picks.push(v);setValue(v)}} onAdd={()=>window.__adds++} onRemove={v=>window.__removes.push(v)}/><output id="value">{value}</output></div>;}
createRoot(document.getElementById("root")).render(<App/>);
setTimeout(()=>window.__ready=true,100);
`;
}
const enter = (b: BrowserSession) => b.pressKey("Enter", "Enter", 13);
const tab = (b: BrowserSession) => b.pressKey("Tab", "Tab", 9);
const escape = (b: BrowserSession) => b.pressKey("Escape", "Escape", 27);
const value = (b: BrowserSession) => b.evaluate<string>('document.querySelector("#value").textContent');
const query = (b: BrowserSession) => b.evaluate<string>('document.querySelector("[data-voice-search]")?.value ?? ""');
const open = (b: BrowserSession) => b.evaluate<boolean>('Boolean(document.querySelector("[data-voice-list]"))');
const searchFocused = (b: BrowserSession) => b.evaluate<boolean>('document.activeElement?.hasAttribute("data-voice-search")');
const option = (b: BrowserSession) => b.evaluate<string | null>('document.activeElement?.getAttribute("data-voice-card")');

async function reopen(b: BrowserSession) {
	await b.evaluate('document.querySelector("[data-voice-trigger]").focus()');
	await enter(b);
	expect(await open(b)).toBe(true);
}
async function type(b: BrowserSession, text: string) {
	for (const char of text) await b.pressKey(char, char === " " ? "Space" : "Key" + char.toUpperCase(), char.toUpperCase().charCodeAt(0), 20);
}
async function newSearch(b: BrowserSession) {
	await reopen(b);
	await tab(b);
	expect(await searchFocused(b)).toBe(true);
}

describe("VoicePicker keyboard search in the real React/Radix components", () => {
	for (const lang of ["en", "ru"] as const) {
		test.skipIf(!findChromeExecutable())(`${lang}: keyboard reaches search, retains typed text and selects only visible voices`, async () => {
			await withBrowserFixture({entrySource: fixture(lang), stubs, width: 720, height: 600}, async (b) => {
				await newSearch(b);
				await type(b, "Cha");
				expect(await query(b)).toBe("Cha");
				expect(await searchFocused(b)).toBe(true);
				expect(await value(b)).toBe("voice-1");
				await enter(b);
				expect(await value(b)).toBe("voice-2");
				expect(await open(b)).toBe(false);
				expect(await b.evaluate('document.activeElement?.hasAttribute("data-voice-trigger")')).toBe(true);

				await newSearch(b);
				await type(b, "Voice ");
				expect(await query(b)).toBe("Voice ");
				expect(await b.evaluate('document.querySelectorAll("[data-voice-card]").length')).toBe(6);
				await b.pressKey("Home", "Home", 36);
				await type(b, "X");
				expect(await query(b)).toBe("XVoice ");
				await b.pressKey("Backspace", "Backspace", 8);
				await b.pressKey("End", "End", 35);
				await type(b, "3");
				expect(await query(b)).toBe("Voice 3");
				await b.pressKey("Enter", "Enter", 13, 40, {autoRepeat: true});
				expect(await open(b)).toBe(true);
				expect(await value(b)).toBe("voice-2");
				// Synthetic composing events exercise the guard; this is not a platform IME end-to-end claim.
				await b.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",isComposing:true,bubbles:true,cancelable:true}))');
				expect(await open(b)).toBe(true);
				expect(await value(b)).toBe("voice-2");
				await b.pressKey("ArrowDown", "ArrowDown", 40);
				expect(await option(b)).toBe("voice-3"); // Skip the separate Clone action when navigating search results.
				await enter(b);
				expect(await value(b)).toBe("voice-3");
				expect(await open(b)).toBe(false);

				await newSearch(b);
				await type(b, "zzz");
				expect(await b.evaluate('document.querySelectorAll("[data-voice-card]").length')).toBe(0);
				await enter(b);
				await b.pressKey("ArrowDown", "ArrowDown", 40);
				expect(await searchFocused(b)).toBe(true);
				expect(await open(b)).toBe(true);
				expect(await value(b)).toBe("voice-3");
				expect(await b.evaluate("window.__adds")).toBe(0);
				await escape(b);
				expect(await open(b)).toBe(false);

				await newSearch(b);
				expect(await query(b)).toBe("");
				await type(b, "Voice ");
				await b.pressKey("ArrowUp", "ArrowUp", 38);
				expect(await option(b)).toBe("voice-8");
				await tab(b);
				expect(await searchFocused(b)).toBe(true);
				await escape(b);
				expect(await b.evaluate("window.__errors")).toEqual([]);
			});
		}, 30_000);
	}

	test.skipIf(!findChromeExecutable())("selection, audition, Clone, rename and remove controls remain independent", async () => {
		await withBrowserFixture({entrySource: fixture("en"), stubs, width: 720, height: 600}, async (b) => {
			await reopen(b);
			await b.pressKey("ArrowDown", "ArrowDown", 40);
			expect(await option(b)).toBe("voice-2");
			await b.pressKey(" ", "Space", 32);
			expect(await b.evaluate("window.__plays")).toEqual(["/fixture/2"]);
			expect(await value(b)).toBe("voice-1");
			expect(await open(b)).toBe(true);
			await enter(b);
			expect(await value(b)).toBe("voice-2");

			await newSearch(b);
			await type(b, "Bravo");
			await b.evaluate('document.querySelector("[data-voice-row-play]").click()');
			expect(await value(b)).toBe("voice-2");
			expect(await open(b)).toBe(true);
			expect(await b.evaluate("window.__plays")).toEqual(["/fixture/2", "/fixture/1"]);
			await b.pressKey("ArrowDown", "ArrowDown", 40);
			await enter(b);
			expect(await value(b)).toBe("voice-1");

			await newSearch(b);
			await tab(b);
			expect(await b.evaluate('document.activeElement?.getAttribute("data-testid")')).toBe("my-voices-add");
			await enter(b);
			expect(await b.evaluate("window.__adds")).toBe(1);
			expect(await open(b)).toBe(false);
			expect(await value(b)).toBe("voice-1");

			await b.evaluate('window.__setValue("local:9")');
			await b.wait(50);
			await b.evaluate('document.querySelector("[data-voice-rename]").click()');
			await type(b, "!");
			await escape(b);
			expect(await b.evaluate("window.__rename")).toEqual([]);
			await b.evaluate('document.querySelector("[data-voice-remove]").focus()');
			await enter(b);
			expect(await b.evaluate("window.__removes")).toEqual(["local:9"]);
			expect(await b.evaluate("window.__errors")).toEqual([]);
		});
	}, 30_000);

	test.skipIf(!findChromeExecutable())("short lists keep standard arrow/Enter and Escape behavior without a search field", async () => {
		await withBrowserFixture({entrySource: fixture("en", false), stubs}, async (b) => {
			await reopen(b);
			expect(await b.evaluate('Boolean(document.querySelector("[data-voice-search]"))')).toBe(false);
			await b.pressKey("ArrowDown", "ArrowDown", 40);
			await enter(b);
			expect(await value(b)).toBe("voice-2");
			await reopen(b);
			await escape(b);
			expect(await open(b)).toBe(false);
			expect(await value(b)).toBe("voice-2");
			expect(await b.evaluate("window.__errors")).toEqual([]);
		});
	}, 30_000);
});
