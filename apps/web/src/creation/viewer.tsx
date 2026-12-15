"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "@/i18n";
import { DEMO } from "@/demo/flag";
import { useEditor } from "@/editor/use-editor";
import type { MediaAsset } from "@/media/types";
import { frameFile } from "@/cloud/components/source-pick";
import { placeAssetsInRow } from "@/timeline/placement/row-place";
import { invokeAction } from "@/actions";
import { downloadBlob } from "@/utils/browser";
import { resultScope } from "@/web/result-scope";
import type { CreationIntent } from "./intent";
import { Mark } from "./icon";
import { useObjectUrl } from "./launch";
import { recipeOf } from "./recipe";
import type { Shot } from "./models";
import { sampleIntent, studioSamples, studioUrl } from "./samples";

export function Preview({ file,poster }: { file:File; poster?:string }) {
	const url=useObjectUrl(file);
	if (!url) return null;
	if (file.type.startsWith("audio/")) return <div className="cs-listen"><Mark name="audio" size={48}/><audio controls src={url}/></div>;
	if (file.type.startsWith("video/")) return <video src={url+"#t=0.01"} poster={poster && /^(data:image\/|blob:)/.test(poster)?poster:undefined} controls playsInline preload="metadata" aria-label={file.name}/>;
	return <img src={url} alt={file.name}/>;
}
function Thumb({asset}:{asset:MediaAsset}) {
	const image=asset.thumbnailUrl;
	if (image && /^(data:image\/|blob:)/.test(image)) return <img loading="lazy" alt="" src={image}/>;
	return <Mark name={asset.type} size={21}/>;
}

type Props = {
	scope:string; shot:Shot; intent:CreationIntent; pool:MediaAsset[];
	selected?:string; select:(id?:string)=>void; start:(intent:CreationIntent)=>void;
	close:()=>void; busy:boolean; sequence:string[]; story?:ReactNode;
};
export function Viewer({scope,shot,intent,pool,selected,select,start,close,busy,sequence,story}:Props) {
	const t=useT();
	const editor=useEditor();
	const [issue,warn]=useState("");
	const [watch,play]=useState(false);
	const [reading,setReading]=useState(false);
	const [ordered,order]=useState<string[]>(sequence);
	useEffect(()=>order(sequence),[sequence]);
	const active=useRef<AbortController | null>(null);
	useEffect(()=>()=>{ active.current?.abort(); },[]);
	const takes=pool.filter(a=>!!recipeOf(a)).sort((a,b)=>b.creation!.at-a.creation!.at);
	const chosen=selected && takes.find(a=>a.id===selected) || undefined;
	const recipe=chosen && recipeOf(chosen);
	const source=Object.values(shot.refs).flat()[0]?.file;
	const media=chosen?.file ?? source;
	const locked=reading || busy;
	const video=chosen?.type==="video";
	const image=chosen?.type==="image";
	const audio=chosen?.type==="audio";
	const batch=ordered.flatMap(id=>takes.find(a=>id===a.id) ?? []);
	useEffect(()=>{ warn(""); play(false); },[shot.mode,selected,source]);
	function place(assets:MediaAsset[]) {
		if (locked || !assets.length || scope!==resultScope(editor)) return;
		const scene=editor.scenes.getActiveSceneOrNull();
		const pool=editor.media.getAssets();
		if (!scene || assets.some(item=>!pool.some(a=>a.id===item.id && a.file===item.file))) { warn(t("A reference was removed. Choose it again."));return; }
		if (assets.some(a=>a.type!=="audio") && (scene.tracks.main.locked || scene.tracks.main.hidden)) {
			warn(t("Show and unlock the main track before adding a take.")); return;
		}
		const revision=editor.command.getRevision();
		try {
			placeAssetsInRow({editor,assets});
			if (editor.command.getRevision()===revision) throw Error("placement");
		} catch { warn(t("Could not place the take. It is still in Media."));return; }
		close();
		requestAnimationFrame(()=>{if (scope===resultScope(editor)) invokeAction("timeline-zoom-fit");});
	}
	async function openExample() {
		if (locked) return;
		const c=new AbortController();
		active.current=c; setReading(true); warn("");
		try {
			const example=await sampleIntent("coast",shot.prompt || t(studioSamples.coast.prompt),AbortSignal.any([c.signal,AbortSignal.timeout(15000)]));
			if(!c.signal.aborted) start(example);
		} catch { if(!c.signal.aborted) warn(t("Could not open this example. Try your own photo.")); }
		finally { if(!c.signal.aborted) setReading(false); }
	}
	async function nextFrame(asset:MediaAsset) {
		if (locked) return;
		const c=new AbortController();
		active.current=c; setReading(true); warn("");
		try {
			const at=Math.max(0,(asset.duration ?? 0) - .5/(asset.fps || 30));
			const frame=await frameFile({ from:"frame",mediaId:asset.id,name:"Frame.png",at },asset,"frame");
			if (!c.signal.aborted && resultScope(editor)===scope) start({ mode:"image",prompt:"",files:{image:[frame]} });
		} catch { if (!c.signal.aborted) warn(t("Could not read this frame.")); }
		finally { if (!c.signal.aborted) setReading(false); }
	}
	function reuse(asset:MediaAsset,mode:CreationIntent["mode"]) {
		start({mode,prompt:"",assets:{[asset.type]:[asset.id]}});
	}
	return <section className="cs-viewer" aria-label={t("Take preview")}>
		<div className="cs-view-head">
			<span>{chosen ? t("Saved in Media") : story ? t("Storyboard") : source ? t("Reference") : t("Example")}</span>
			{chosen && <button type="button" onClick={() => downloadBlob({blob:chosen.file,filename:chosen.name})}
				data-take-download=""><Mark name="save" size={15}/>{t("Download")}</button>}
			{!media && !story && <button type="button" data-demo-watch="" onClick={()=>play(!watch)}><Mark name={watch?"image":"play"} size={15}/>
				{watch?t("Reference frame"):t("Watch MiniMax H3")}</button>}
		</div>
		{!chosen && story ? story : <div className="cs-screen" data-preview-kind={chosen?"take":source?"input":"example"}>
			{media ? <Preview key={chosen?.id ?? "reference"} file={media} poster={chosen?.thumbnailUrl}/> :
				watch ? <video playsInline controls autoPlay muted src={DEMO ? "../h3-sample.mp4" : "/studio/h3-sample.mp4"}/> :
				<img src={studioUrl(shot.mode==="product"?"tape.webp":"coast.webp")} alt={t(shot.mode==="product"?"Cassette player":"Black sand")}/>}
		</div>}
		{chosen && recipe ? <div className="cs-view-actions">
			<div className="cs-actions">
				{intent.onTake && chosen.type===intent.outputType && <button type="button" className="cs-strong" disabled={locked}
					data-return-node="" onClick={()=>{ if (intent.onTake?.(chosen)) close(); else warn(t("The node changed. The take is still in Media.")); }}>
					{t("Send to node")}</button>}
				{!batch.length && <button type="button" disabled={locked} className={intent.onTake ? "" : "cs-strong"} data-take-place=""
					onClick={()=>place([chosen])}><Mark name="plus" size={16}/>{t("Add to timeline")}</button>}
				{image && <button type="button" disabled={locked} data-take-animate="" onClick={()=>reuse(chosen,"image")}>{t("Animate")}</button>}
				{image && <button type="button" disabled={locked} onClick={()=>reuse(chosen,"retouch")}>{t("Edit image")}</button>}
				{video && <button type="button" disabled={locked} data-take-next="" onClick={()=>void nextFrame(chosen)}>{t("Use last frame")}</button>}
				{video && <button type="button" disabled={locked} data-take-extend="" onClick={()=>reuse(chosen,"extend")}>{t("Extend")}</button>}
				{(video || audio) && <button type="button" disabled={locked} onClick={()=>reuse(chosen,"sync")}>{t("Lip sync")}</button>}
				{audio && <button type="button" disabled={locked} onClick={()=>reuse(chosen,"avatar")}>{t("Talking portrait")}</button>}
				<button type="button" data-take-replay="" disabled={locked} onClick={()=>start({...recipe})}>
					<Mark name="repeat" size={15}/>{t("Reuse settings")}
				</button>
			</div>
			<details><summary>{recipe.modelId==="local/product" ? t("Product film") : recipe.modelId==="local/voice" ? "Tiny Voca" : recipe.modelId}</summary>
				<p dir="auto" translate="no">{recipe.prompt}</p>
			</details>
		</div> : !media && !story &&
			<div className="cs-view-actions"><div className="cs-actions">
				{watch ? <span>{t("Previously generated clip · MiniMax H3")}</span> :
					shot.mode==="product" ? <button type="button" disabled={locked} onClick={async()=>{
						try { start(await sampleIntent("tape",shot.prompt || t("Side A"),AbortSignal.timeout(15000))); }
						catch { warn(t("Could not open this example. Try your own photo.")); }
					}}>{t("Use this photo")}</button> :
					<button type="button" disabled={locked} data-use-coast="" onClick={()=>void openExample()}>{t("Animate this frame")}<Mark name="next" size={16}/></button>}
			</div></div>}
		{reading && <p role="status">{t("Opening frame…")}</p>}
		{issue && <p role="alert">{issue}</p>}
		{!!takes.length && <div className="cs-takes" data-studio-takes="">
			<div className="cs-view-head">
				<b>{t("Takes")} · {takes.length}</b>
				{chosen && <button type="button" onClick={()=>select(undefined)}>{t("Back to input")}</button>}
				{batch.length>0 && <button type="button" onClick={()=>order([])}>{t("Clear selection")}</button>}
				{batch.length>0 && <button type="button" data-takes-place="" disabled={locked} className="cs-strong" onClick={()=>place(batch)}>
					{t("Add in order")} · {batch.length}
				</button>}
			</div>
			<div className="cs-strip">{takes.map((a,i) => {
				const pos=ordered.indexOf(a.id);
				return <div key={a.id} className="cs-strip-cell">
					<button type="button" data-take-id={a.id} aria-pressed={chosen?.id===a.id} onClick={()=>select(a.id)}
						aria-label={t("Take {n}",{n:takes.length-i})+" · "+a.name}>
						<Thumb asset={a}/><span>{String(takes.length-i).padStart(2,"0")}</span>
						{a.duration ? <small>{a.duration.toFixed(1)}s</small> : null}
					</button>
					{takes.length>1 && a.type!=="audio" && <button type="button" data-order="" aria-pressed={pos>=0}
						aria-label={t("Select take {n} for the sequence",{n:takes.length-i})} onClick={()=>order(prev=>pos<0 ? [...prev,a.id] : prev.filter(id=>id!==a.id))}>
						{pos>=0 ? pos+1 : <Mark name="plus" size={14}/>}
					</button>}
				</div>;
			})}</div>
		</div>}
	</section>;
}
