import fs from "node:fs";
import path from "node:path";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";

const WEB = path.resolve(import.meta.dir, "../../..");
const wasmFile = Bun.resolveSync("opencut-wasm/opencut_wasm_bg.wasm", WEB);
const wasmJs = path.join(path.dirname(wasmFile), "opencut_wasm_bg.js");
const css = ["src/app/skin.css", "src/themes/themes.css"]
	.map((file) => fs.readFileSync(path.join(WEB, file), "utf8"))
	.join("\n");
const font = fs
	.readFileSync(path.join(WEB, "public/fonts/bundled/GolosText.ttf"))
	.toString("base64");
const wasm = fs.readFileSync(wasmFile).toString("base64");
const empty = (name: string) => `export const ${name}=()=>null;`;

/** Actual Editor arrangement/portals, CompactTabs, PropertiesPanel, asset TabBar,
 * stores and real core/WASM. Native services, project loading, media decode and
 * timeline drawing are bounded at their interfaces; no user project is opened. */
export const responsiveContextFixture120 = {
	width: 1440,
	height: 800,
	bodyHtml: `<style>${css}\n${themeCss(DEFAULT_STATE)}\n@font-face{font-family:"Golos Text";src:url(data:font/ttf;base64,${font});font-weight:400 900;font-display:swap}:root{--font-golos:"Golos Text"}html,body{width:100vw!important;height:100vh!important;font-family:var(--font-golos),sans-serif}</style><div id="root"></div><script>window.process={env:{NODE_ENV:"development"},platform:"darwin"};window.__errors=[];addEventListener("error",e=>{window.__errors.push(e.message);window.__ready=true});window.__OPENCUT_WASM_MOD__=new WebAssembly.Module(Uint8Array.from(atob(${JSON.stringify(wasm)}),c=>c.charCodeAt(0)));</script>`,
	stubs: {
		"@/components/ui/icon": `export * from ${JSON.stringify(path.join(WEB, "src/components/ui/icon.tsx"))};`,
		"@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", WEB))};`,
		"opencut-wasm": `import * as bg from ${JSON.stringify(wasmJs)};const instance=new WebAssembly.Instance(window.__OPENCUT_WASM_MOD__,{"./opencut_wasm_bg.js":bg});bg.__wbg_set_wasm(instance.exports);if(typeof instance.exports.__wbindgen_start==="function")instance.exports.__wbindgen_start();export * from ${JSON.stringify(wasmJs)};`,
		"@xyflow/react": `export * from ${JSON.stringify(Bun.resolveSync("@xyflow/react", WEB))};`,
		"next/navigation": `export const useParams=()=>({project_id:"qa-responsive-context120"}),useRouter=()=>({push(){},replace(){},back(){},prefetch(){}}),usePathname=()=>"/editor/qa",useSearchParams=()=>new URLSearchParams();`,
		"next/link": `import React from "react";export default function Link({href,children,...props}){return React.createElement("a",{href,...props},children)}`,
		"@/components/providers/editor-provider": `export const EditorProvider=({children})=>children;`,
		"@/components/editor/native-bridge": empty("NativeBridge"),
		"@/mcp/bridge": empty("McpBridge"),
		"@/nodes/components/canvas-host": empty("CanvasHost"),
		"@/components/editor/panels/assets/ai-windows": empty("AiToolWindows"),
		"@/displays/bridge": empty("DisplaysBridge"),
		"@/components/editor/chat-column": empty("ChatColumnBridge"),
		"@/project/components/migration-dialog": empty("MigrationDialog"),
		"@/colour/grade/dock": empty("GradingDock"),
		"@/colour/grade/gallery/stills-duplicate": "export {};",
		"@/media/use-paste-media": "export const usePasteMedia=()=>{};",
		"@/displays/host": `const away=[];export const registerPanelHosts=(hosts)=>{window.__hosts=hosts},displayLayout=(layout)=>layout,useDisplayAway=()=>away,useDisplayHost=()=>null,useHostRoom=()=>null,useDisplayPortalContainer=()=>undefined;`,
		"@/components/editor/editor-header": `import React from "react";export const EditorHeader=()=>React.createElement("header",{className:"flex h-12 shrink-0 items-center border-b px-4 text-sm"},"Responsive editor · isolated project");`,
		"@/components/editor/panels/assets": `import React from "react";import {TabBar} from "@/components/editor/panels/assets/tabbar";import {useAssetsPanelStore} from "@/components/editor/panels/assets/assets-panel-store";export function AssetsPanel(){const tab=useAssetsPanelStore(s=>s.activeTab);return React.createElement("section",{className:"panel flex size-full min-h-0 flex-col rounded-sm border",'data-fixture-assets':""},React.createElement(TabBar),React.createElement("div",{className:"flex flex-col gap-3 p-3 text-sm"},React.createElement("strong",null,"Assets: "+tab),React.createElement("input",{id:"asset-search",'aria-label':"Search media",placeholder:"Search / Поиск",className:"h-8 min-w-0 rounded border bg-background px-2"}),React.createElement("span",{className:"truncate text-xs text-muted-foreground"},"Interview_final_cut_очень_длинное_имя_2026.mp4")))}`,
		"@/preview/components": `import React from "react";export const PreviewPanel=()=>React.createElement("section",{className:"panel flex size-full min-h-0 items-center justify-center rounded-sm border"},React.createElement("button",{id:"player-outside",className:"rounded border px-3 py-2 text-sm"},"Player fixture"));`,
		"@/timeline/components": `import React from "react";export const Timeline=()=>React.createElement("section",{className:"panel flex size-full min-h-0 items-center justify-center rounded-sm border"},React.createElement("button",{id:"timeline-outside",className:"rounded border px-3 py-2 text-sm"},"Timeline fixture · selected 12 s clip"));`,
	},
	entrySource: `
import React from "react";
import {createRoot} from "react-dom/client";
import Editor from "@/app/editor/[project_id]/page";
import {EditorCore} from "@/core";
import {buildDefaultScene} from "@/timeline/scenes";
import {buildElementFromMedia} from "@/timeline/element-utils";
import {mediaTime,TICKS_PER_SECOND} from "@/wasm";
import {usePanelStore} from "@/editor/panel-store";
import {useInspectorTab} from "@/components/editor/panels/properties/inspector-tab";
import {useAssetsPanelStore} from "@/components/editor/panels/assets/assets-panel-store";
import {TooltipProvider} from "@/components/ui/tooltip";
import {setLanguage} from "@/i18n";
window.__errors=[];window.__requests=[];
addEventListener("error",e=>window.__errors.push(e.message));
addEventListener("unhandledrejection",e=>window.__errors.push(String(e.reason)));
const originalFetch=window.fetch.bind(window);
window.fetch=(url,options)=>{const value=typeof url==="string"?url:url.url;window.__requests.push(value);if(value.startsWith("/api/"))return Promise.resolve(new Response(JSON.stringify({items:[],sfx:[],music:[],categories:[]}),{headers:{"content-type":"application/json"}}));return originalFetch(url,options)};
document.documentElement.classList.add("dark");
document.documentElement.dataset.gzTheme="minimal";
document.documentElement.dataset.gzMaterial="minimal";
document.documentElement.dataset.gzMotion="reduced";
setLanguage("en");
const sec=value=>mediaTime({ticks:Math.round(value*TICKS_PER_SECOND)});
const editor=EditorCore.getInstance();editor.save.stop();
const scene=buildDefaultScene({name:"Responsive context synthetic scene",isMain:true});
editor.project.setActiveProject({project:{metadata:{id:"qa-responsive-context120",name:"Responsive context",createdAt:new Date(0),updatedAt:new Date(0),duration:sec(0)},scenes:[scene],currentSceneId:scene.id,settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000000"}},version:31}});
editor.scenes.initializeScenes({scenes:[scene],currentSceneId:scene.id});
const trackId=editor.scenes.getActiveScene().tracks.main.id,mediaId="fixture-video";
editor.media.setAssets({assets:[{id:mediaId,name:"Interview_final_cut_очень_длинное_имя_2026.mp4",type:"video",file:new File([],"fixture.mp4",{type:"video/mp4"}),url:"",width:1920,height:1080,duration:sec(12)}]});
editor.timeline.insertElement({element:buildElementFromMedia({mediaId,mediaType:"video",name:"Interview_final_cut_очень_длинное_имя_2026.mp4",duration:sec(12),startTime:sec(0)}),placement:{mode:"explicit",trackId}});
const elementId=editor.scenes.getActiveScene().tracks.main.elements[0].id;
editor.selection.setSelectedElements({elements:[{trackId,elementId}]});editor.command.clear();editor.save.stop();
usePanelStore.setState({layout:"default",sizes:{},compactSide:"media",compactFolded:false,revision:0});
useAssetsPanelStore.setState({activeTab:"media",sections:{},lastSubTab:{}});
useInspectorTab.getState().setTab("main");
const root=createRoot(document.getElementById("root"));
window.__qa={
 setLanguage,
 theme:(light,font=16)=>{document.documentElement.classList.toggle("dark",!light);document.documentElement.style.fontSize=font+"px"},
 setSide:(side,open)=>usePanelStore.getState().setCompactSide(side,open),
 openAssets:tab=>useAssetsPanelStore.getState().setActiveTab(tab),
 reveal:()=>window.dispatchEvent(new Event("gz-reveal-inspector")),
 snapshot:()=>({side:usePanelStore.getState().compactSide,folded:usePanelStore.getState().compactFolded,inspectorTab:useInspectorTab.getState().tab,assetTab:useAssetsPanelStore.getState().activeTab,selection:editor.selection.getSelectedElements(),tracks:editor.scenes.getActiveScene().tracks,history:{undo:editor.command.canUndo(),redo:editor.command.canRedo()},time:editor.playback.getCurrentTime()}),
 captureHosts:()=>{window.__capturedHosts={...window.__hosts};window.__capturedInspector=window.__hosts.details.querySelector("[data-inspector]")},
 sameHosts:()=>Object.entries(window.__hosts).every(([key,node])=>window.__capturedHosts[key]===node)&&window.__capturedInspector===window.__hosts.details.querySelector("[data-inspector]"),
 unmount:()=>root.unmount()
};
root.render(<TooltipProvider><Editor/></TooltipProvider>);
window.__ready=true;
`,
};
