import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";
const WEB_ROOT = join(import.meta.dir, "../../..");
const SOURCE = join(WEB_ROOT, "src");

/** Actual JobsChip/JobObjectRow/store/Popover and production styles. Producer/native
 * connections are disabled; all state and callbacks belong to this synthetic fixture. */
export const activityFixture119 = {
	width: 512,
	height: 240,
	bodyHtml: `<style>${themeCss(DEFAULT_STATE)}\n${readFileSync(join(SOURCE, "themes/themes.css"), "utf8")}</style><div id="root"></div>`,
	stubs: {
		"@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", WEB_ROOT))};`,
		"@/components/ui/icon": `export * from ${JSON.stringify(join(SOURCE, "components/ui/icon.tsx"))};`,
		"../studio-source": `export const startStudioJobSource=()=>()=>{};`,
		"@/transcribe/runs": `export const connectSpeechJobs=()=>()=>{};`,
		"@/ondevice/thermal-client": `export const useThermal=()=>({level:"nominal",since:0,cooledAt:0}),isHotLevel=()=>false;`,
		"@/agentview/components/agent-view": `const activity={kind:"none"};export const useClaudeActivity=()=>activity;`,
		"@/components/editor/panels/assets/assets-panel-store": `const state={requestRevealMedia:()=>{},setActiveTab:()=>{}};export const useAssetsPanelStore=Object.assign(()=>state,{getState:()=>state});`,
		"./pending-media": `export const Still=()=>null;`,
		"@/demo/flag": `export const DEMO=false,scopedStorageKey=(key)=>key;`,
	},
	entrySource: `
  import React from "react";
  import {createRoot} from "react-dom/client";
  import {JobsChip} from "@/jobs/components/jobs-chip";
  import {jobCenter,useJobsStore} from "@/jobs/store";
  import {setLanguage,useLang} from "@/i18n";
  window.__errors=[];window.__cancelled=0;window.__retried=0;window.__revealed=0;
  window.addEventListener("error",e=>window.__errors.push(e.message));
  document.documentElement.classList.add("dark");
  document.documentElement.style.width="100%";document.body.style.width="100%";
  document.documentElement.dataset.gzTheme="minimal";document.documentElement.dataset.gzMaterial="minimal";
  window.__lang=(lang)=>{setLanguage(lang);useLang.setState({lang,choice:lang,code:lang});};
  const title="Итоговый_монтаж_презентации_для_клиента_декабрь_2026_финал_v3_";
  const base={kind:"export",title,status:"running",startedAt:Date.now()-12000,seen:true};
  const retry=()=>{window.__retried++};
  const cancel=()=>{window.__cancelled++};
  window.__seed=()=>useJobsStore.setState({jobs:[
    {...base,id:"measured",stage:"Rendering frames",progress:0.38,cancel},
    {...base,id:"browser",status:"done",verification:"written-unchecked",progress:1,message:"Download started for "+title+".mp4",messageDetail:"2 MB",endedAt:Date.now()},
    {...base,id:"verified",status:"done",verification:"verified",progress:1,message:title+".mp4",endedAt:Date.now(),reveal:()=>{window.__revealed++}},
    {...base,id:"verifying",stage:"Checking the file",verification:"verifying",progress:1},
    {...base,id:"inconclusive",status:"done",verification:"inconclusive",message:"Saved (not verified)",retry,retryLabel:"Retry verification",endedAt:Date.now()},
    {...base,id:"failed",status:"error",message:"Couldn't export "+title+".mp4",retry,endedAt:Date.now()},
    {...base,id:"last",stage:"Rendering frames",progress:0.64,cancel}
  ]});
  window.__seed();
  window.__hasJob=(id)=>useJobsStore.getState().jobs.some(job=>job.id===id);
  createRoot(document.getElementById("root")).render(<main style={{padding:16,display:"flex",justifyContent:"flex-end"}}><JobsChip/></main>);
  window.__ready=true;
 `,
};
