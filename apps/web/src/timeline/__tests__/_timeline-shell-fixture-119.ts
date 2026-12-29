import { toolbarFixture119 } from "./_toolbar-fixture-119";

/** Independent integration fixture. Real Timeline, toolbar, ruler, bookmark row, playhead,
 * scroll/resize hooks, seek controller, row/label layout and CSS. Synthetic editor data,
 * media drawing, drag controllers and native services are bounded at their interfaces. */
export const timelineShellFixture119 = {
  ...toolbarFixture119,
  height: 700,
  stubs: {
    ...toolbarFixture119.stubs,
    "@/editor/use-editor": `
      const noop=()=>{}; const selected=[{trackId:"main",elementId:"clip"}];
      const clip={id:"clip",type:"video",name:"Synthetic clip",mediaId:"clip-media",startTime:0,duration:7200000};
      const main={id:"main",type:"video",elements:[clip]};
      const overlay=Array.from({length:4},(_,i)=>({id:"overlay-"+i,type:"video",elements:[]}));
      const scene={id:"scene",name:"Main",isMain:true,bookmarks:[],tracks:{main,overlay,audio:[]}};
      const project={metadata:{id:"synthetic"},settings:{fps:{numerator:30,denominator:1}}};
      const editor={
        command:{subscribeHistory:()=>noop,canUndo:()=>true,canRedo:()=>false,undo:noop},
        selection:{getSelectedElements:()=>selected,setSelectedElements:noop},
        scenes:{getActiveSceneOrNull:()=>scene,getActiveScene:()=>scene,getScenes:()=>[scene],isBookmarked:()=>false,rememberView:noop,viewOf:()=>null},
        timeline:{getElementsWithTracks:()=>[{track:main,trackId:"main",element:clip}],getPreviewTrackLayout:()=>null,getTotalDuration:()=>7200000},
        media:{getAssets:()=>[]},
        playback:{getCurrentTime:()=>0,seek:({time})=>{window.__seeks.push(time)}},
        project:{getTimelineViewState:()=>({zoomLevel:1,scrollLeft:0}),getActiveOrNull:()=>project,getActive:()=>project,setTimelineViewState:noop},
        clipboard:{hasEntry:()=>false,getEntry:()=>null}
      };
      export const useEditor=(select)=>select?select(editor):editor;
    `,
    "@/timeline/hooks/element/use-element-selection": `
      const noop=()=>{};const selected=[{trackId:"main",elementId:"clip"}];
      export const useElementSelection=()=>({selectedElements:selected});
      export const useElementSelectionActions=()=>({getSelectedElements:()=>selected,clearElementSelection:noop,setElementSelection:noop,mergeElementsIntoSelection:noop});
      export const selectTrackClips=noop;
    `,
    "@/timeline": `
      export * from "@/timeline/pixel-utils";
      export const hasMediaId=(e)=>!!e.mediaId,getElementsAtTime=()=>[{}],canTrackHaveAudio=()=>true,canTrackBeHidden=()=>true;
      export const getTimelineZoomMin=()=>0.1,getTimelinePaddingPx=()=>100;
    `,
    "@/wasm": `
      export const TICKS_PER_SECOND=120000,ZERO_MEDIA_TIME=0;
      export const mediaTime=({ticks})=>ticks,mediaTimeToSeconds=({time})=>time/120000,mediaTimeFromSeconds=({seconds})=>seconds*120000;
      export const roundFrameTime=({time})=>time,snapSeekMediaTime=({time})=>time;
      export const addMediaTime=({a,b})=>a+b,subMediaTime=({a,b})=>a-b,maxMediaTime=({a,b})=>Math.max(a,b);
    `,
    "opencut-wasm": `export const mediaTimeToSeconds=({time})=>time/120000;`,
    "@/haptics": `export const haptic=()=>{},hapticTimelineSnap=()=>{},crossesDetent=()=>false,nearSliderDefault=()=>false,sliderDetents=()=>[];`,
    "@/animation": `export const getElementKeyframes=()=>[];`,
    "@/timeline/hooks/use-toasts-above-timeline": `export const useToastsAboveTimeline=()=>{};`,
    "@/timeline/hooks/use-timeline-zoom": `
      import {useState} from "react";
      export const useTimelineZoom=()=>{const [zoomLevel,setZoomLevel]=useState(1);window.__zoom=zoomLevel;return {zoomLevel,setZoomLevel,zoomAt:()=>{},handleWheel:()=>{},saveScrollPosition:()=>{},scheduleSceneScroll:()=>{},projectScrollLeft:()=>0};};
    `,
    "@/actions/use-timeline-zoom-actions": `export const useTimelineZoomActions=()=>{},fitZoomFor=()=>1;`,
    "@/timeline/hooks/use-timeline-resize": `export const useTimelineResize=()=>({isResizing:false,handleResizeStart:()=>{},getResizePointerX:()=>0});`,
    "@/timeline/hooks/element/use-element-interaction": `
      const idle={kind:"idle"};const dragController={view:idle,subscribe:()=>()=>{}};
      export const useElementInteraction=()=>({dragController,isDragging:false,handleElementMouseDown:()=>{},handleElementClick:()=>{}});
    `,
    "@/timeline/hooks/use-timeline-drag-drop": `export const useTimelineDragDrop=()=>({isDragOver:false,dropTarget:null,dropGhost:null,dropCut:null,isDropForbidden:false,dragProps:{}});`,
    "@/selection/hooks/use-box-select": `export const useBoxSelect=()=>({selectionBox:null,isSelecting:false,handleMouseDown:()=>{},shouldIgnoreClick:()=>false});`,
    "@/timeline/hooks/use-edge-auto-scroll": `export const useEdgeAutoScroll=()=>{};`,
    "@/timeline/hooks/use-split-cursor": `export const useSplitCursor=()=>{};`,
    "@/timeline/hooks/use-timeline-playhead": `export const useTimelinePlayhead=()=>({handleRulerMouseDown:()=>{},handlePlayheadMouseDown:()=>{}});`,
    "@/timeline/bookmarks/index": `
      export {TimelineBookmarksRow} from "@/timeline/bookmarks/components/bookmarks";
      export const useBookmarkDrag=()=>({dragState:{isDragging:false},handleBookmarkMouseDown:()=>{},lastMouseXRef:{current:0}});
    `,
    "@/in-out/range-overlay": `export const InOutRangeOverlay=()=>null;`,
    "@/extend/on-clip": `export const TimelineClipToolWindows=()=>null;`,
    "./paste-over-preview": `export const PasteOverwritePreviewBar=()=>null,PasteOverwriteTrackOverlay=()=>null;`,
    "./timeline-track": `
      import React from "react";
      export const TimelineTrackContent=({track})=>React.createElement("div",{"data-synthetic-content":track.id,style:{height:"100%",pointerEvents:"none",background:"rgba(255,255,255,0.04)"}});
    `,
    "./timeline-element": `export const getDisplayShortcut=()=>"",TimelineElementContextMenuContent=()=>null;`,
    "./keyframe-context-menu": `export const KeyframeContextMenuItems=()=>null;`,
    "./snap-indicator": `export const SnapIndicator=()=>null;`,
    "./level-meter": `export const LevelMeter=()=>null;`,
    "./drag-line": `export const DragLine=()=>null;`,
    "./drop-ghost": `export const DropGhost=()=>null,MoveLanding=()=>null;`,
    "./hover-axis": `export const HoverAxis=()=>null;`,
    "@/timeline/trim/components/trim-layer": `export const TrimLayer=()=>null;`,
    "@/actions/components/paste-attributes-dialog": `export const PasteAttributesDialog=()=>null;`,
    "@/timeline/track-lock": `export const toggleTrackLock=()=>{},useLockedTrackSelectionGuard=()=>{};`,
    "@/complete/track-menu": `export const TrackMenuItems=()=>null,TrackSoloButton=()=>null;`,
    "@/complete/track-actions": `export const trackLabel=()=>null;`,
    "@/timeline/gaps": `export const closeAllGaps=()=>null,closeGapAt=()=>null,closeTrackGapAt=()=>{},closeTrackGaps=()=>{};`,
  },
  entrySource: `
    import React,{useState} from "react";
    import {createRoot} from "react-dom/client";
    import {Timeline} from "@/timeline/components";
    import {TooltipProvider} from "@/components/ui/tooltip";
    window.__errors=[];window.__seeks=[];
    window.addEventListener("error",e=>window.__errors.push(e.message));
    document.documentElement.classList.add("dark");
    document.documentElement.dataset.gzTheme="minimal";
    document.documentElement.dataset.gzMaterial="minimal";
    function Fixture(){
      const [width,setWidth]=useState(720); const [height,setHeight]=useState(300);
      window.__setWidth=setWidth;window.__setHeight=setHeight;
      return <TooltipProvider><main style={{padding:16}}><h1>Real Timeline shell · synthetic project</h1><div data-test-timeline style={{width,height,marginTop:16}}><Timeline/></div></main></TooltipProvider>;
    }
    createRoot(document.getElementById("root")).render(<Fixture/>);
    window.__ready=true;
  `,
};
