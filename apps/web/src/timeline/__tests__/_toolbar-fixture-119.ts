import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";

const WEB_ROOT = join(import.meta.dir, "../../..");
const SOURCE = join(WEB_ROOT, "src");

/** Real toolbar, menus, slider, button primitives, icons and application CSS.
 * Editor/media/provider boundaries use synthetic state; no project storage or network. */
export const toolbarFixture119 = {
	width: 1480,
	height: 600,
	bodyHtml: `<style>${themeCss(DEFAULT_STATE)}\n${readFileSync(join(SOURCE, "themes/themes.css"), "utf8")}</style><div id="root"></div>`,
	stubs: {
		"@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", WEB_ROOT))};`,
		"@/components/ui/icon": `export * from ${JSON.stringify(join(SOURCE, "components/ui/icon.tsx"))};`,
		"@/editor/use-editor": `
			const selected = [{trackId:"main",elementId:"clip"}];
			const clip = {id:"clip",type:"video",name:"Interview",mediaId:"media-clip"};
			const scene = {id:"main",name:"Main",isMain:true,bookmarks:[],tracks:{main:{id:"main",elements:[clip]},video:[],audio:[]}};
			const editor = {
				command:{subscribeHistory:()=>()=>{},canUndo:()=>true,canRedo:()=>false,undo:()=>{}},
				selection:{getSelectedElements:()=>selected},
				scenes:{getActiveSceneOrNull:()=>scene,getScenes:()=>[scene],isBookmarked:()=>false},
				timeline:{getElementsWithTracks:()=>[{track:scene.tracks.main,trackId:"main",element:clip}]},
				media:{getAssets:()=>[]},playback:{getCurrentTime:()=>0}
			};
			export const useEditor=(select)=>select?select(editor):editor;
		`,
		"@/timeline/hooks/element/use-element-selection": `export const useElementSelection=()=>({selectedElements:[{trackId:"main",elementId:"clip"}]});`,
		"@/actions": `
			import { useTimelineStore } from "@/timeline/timeline-store";
			export const invokeAction=(action)=>{
				(window.__actions??=[]).push(action);
				const state=useTimelineStore.getState();
				if(action==="toggle-snapping")state.toggleSnapping();
				if(action==="toggle-linkage")state.toggleLinkage();
				if(action==="toggle-ripple-editing")state.toggleRippleEditing();
			};
		`,
		"@/actions/keybindings-store": `
			import { create } from "zustand";
			export const useKeybindingsStore=create(()=>({openOverlay:()=>{},closeOverlay:()=>{},keybindings:new Map([["shift+z","timeline-zoom-fit"]])}));
			export const getActionShortcutLabel=({action})=>({"timeline-zoom-fit":"⇧Z","timeline-zoom-in":"=","timeline-zoom-out":"−","undo":"⌘Z","redo":"⇧⌘Z"}[action]??"");
		`,
		"@/actions/preconditions": `export const whyNot=()=>null;`,
		"@/transitions/commands": `export const useSelectedCut=(select)=>select({cut:null});`,
		"@/voiceover/recorder": `import { create } from "zustand"; export const useVoiceoverRecorder=create(()=>({recording:true}));`,
		"@/timeline": `export const hasMediaId=(e)=>!!e.mediaId;export const getElementsAtTime=()=>[{}];`,
		"@/timeline/audio-separation": `export const canToggleSourceAudio=()=>false;export const getSourceAudioActionLabel=()=>"Extract audio";export const isSourceAudioSeparated=()=>false;`,
		"@/assist/auto-color": `export const autoColor=()=>{};`,
		"@/assist/beat-markers": `export const isBeatMarker=()=>false;export const markBeats=()=>{};export const removeBeatMarkers=()=>0;`,
		"@/assist/scenes": `export const splitScenes=()=>{};`,
		"@/assist/target": `export const selectedClips=()=>[];export const isPictureClip=()=>false;export const isSoundClip=()=>false;export const isVideoClip=()=>false;`,
		"@/montage/compositions": `export const closeComposition=()=>{};export const findCompositionOwner=()=>null;`,
		"./crop-dialog": `export const CropDialog=()=>null;export const openCropForSelection=()=>true;`,
		"./graph-editor/popover": `import React from "react";import {Popover} from "@/components/ui/popover";export const GraphEditorPopover=({children})=>React.createElement(Popover,null,children);`,
		"./graph-editor/use-controller": `export const useGraphEditorController=()=>({canOpen:true,open:false,state:{status:"ready",cubicBezier:[0,0,1,1]},tooltip:"Keyframe curve",onOpenChange:()=>{}});`,
		"@/timeline/retime/use-rate-stretch-tool": `
			import {useRateStretchTool} from "@/timeline/retime/tool";
			export const setRateStretchTool=(on)=>useRateStretchTool.getState().setOn(on);
		`,
		"@/wasm": `export const TICKS_PER_SECOND=120000;`,
		"@/haptics": `export const haptic=()=>{};export const crossesDetent=()=>false;export const nearSliderDefault=()=>false;export const sliderDetents=()=>[];`,
		"@/demo/flag": `export const DEMO=false;export const scopedStorageKey=(key)=>key;`,
	},
	entrySource: `
		import React,{useState} from "react";
		import {createRoot} from "react-dom/client";
		import {TimelineToolbar} from "@/timeline/components/timeline-toolbar";
		import {TooltipProvider} from "@/components/ui/tooltip";
		import {useVoiceoverRecorder} from "@/voiceover/recorder";
		window.__errors=[];
		window.addEventListener("error",event=>window.__errors.push(event.message));
		document.documentElement.style.width="100%";
		document.body.style.width="100%";
		document.documentElement.classList.add("dark");
		document.documentElement.dataset.gzTheme="minimal";
		document.documentElement.dataset.gzMaterial="minimal";
		function Fixture(){
			const [width,setWidth]=useState(720);
			const [zoom,setZoom]=useState(1);
			window.__setWidth=setWidth;
			window.__setZoom=setZoom;
			window.__recording=(recording)=>useVoiceoverRecorder.setState({recording});
			window.__zoom=zoom;
			return <TooltipProvider><main style={{padding:16}}>
				<h1 style={{fontSize:16,marginBottom:16}}>Timeline toolbar · isolated component check</h1>
				<section className="panel" data-test-timeline style={{width}}>
					<TimelineToolbar zoomLevel={zoom} minZoom={0.1} setZoomLevel={({zoom})=>setZoom(zoom)}/>
				</section>
				<p style={{marginTop:16,fontSize:12}}>Synthetic selection · recording active · {width}px panel</p>
			</main></TooltipProvider>;
		}
		createRoot(document.getElementById("root")).render(<Fixture/>);
		window.__ready=true;
	`,
};
