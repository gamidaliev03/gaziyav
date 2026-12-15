"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { DEMO } from "@/demo/flag";
import { studioCatalog } from "@/demo/media-catalog";
import { useLang, useT } from "@/i18n";
import { listModels } from "@/web/wave-api";
import type { PointStatus } from "@/cloud/client";
import { lenses, moves } from "./camera";
import { changeModel, compose, group, models, openDraft, type Draft, type Library } from "./draft";
import { Files, ModelPicker, Setting } from "./fields";
import { Mark } from "./icon";
import { isPicture, modes, videoModes, type CreationIntent, type CreationMode } from "./intent";
import { checkShot, routeFor, mapReferences, type Model, type Route } from "./models";
import { resultScope } from "@/web/result-scope";
import { studioUrl } from "./samples";
import { boardShots, savedPlan, type Board, type Story } from "./story";
import { circusBoard, StoryEditor, StoryPreview } from "./story-editor";
import { problemText, useRun, type Order } from "./use-run";
import { Viewer } from "./viewer";
import "./studio.css";

interface Props { scope:string; intent:CreationIntent; close:()=>void }
const tabs=[
	["text","Video","video"],["picture","Image","image"],["speech","Voice","audio"],["sync","Lip sync","layers"],["product","Product film","camera"],
] as const;
async function connection() {
	if (DEMO) return;
	try {
		const r=await fetch("/api/cloud/status?check=0",{ headers:{"X-Studio":"1"},signal:AbortSignal.timeout(4000) });
		if (r.ok) {
			const status:PointStatus=await r.json();
			if (status.configured) return status.backend;
		}
	} catch {}
}

export default function Studio(props:Props) {
	const t=useT();
	const editor=useEditor();
	const [ready,set]=useState<{lib:Library;draft:Draft}>();
	const [error,fail]=useState(false);
	const [attempt,retry]=useState(0);
	useEffect(()=>{
		let current=true;
		void Promise.all([studioCatalog(),connection()]).then(([catalog,backend])=>{
			if (!current) return;
			const lib={backend,wavespeed:catalog.wsCatalog("wavespeed"),modal:catalog.wsCatalog("modal")};
			const draft=openDraft(props.intent,editor.media.getAssets(),lib);
			if (!draft) throw Error("model");
			set({lib,draft});
		}).catch(()=>{ if (current) fail(true); });
		return ()=>{current=false;};
	},[editor,props.intent,attempt]);
	if (!ready) return <div className="gz-creation-start">
		<span role="status">{error?t("Could not load the models."):t("Opening studio…")}</span>
		{error && <button type="button" onClick={()=>{ fail(false); retry(n=>n+1); }}>{t("Try again")}</button>}
		<button type="button" data-leave-studio="" onClick={props.close}>{t("Back to editor")}</button>
	</div>;
	return <Workspace {...props} initial={ready} />;
}

const defaultPrompt:Partial<Record<CreationMode,string>>={
	text:"Describe what happens in the shot.", image:"Describe the movement in this shot…",
	frames:"How should the first frame lead into the last?",reference:"Describe the action and the role of each reference.",
	motion:"Which details should the character keep?", edit:"What should change in this video?",extend:"What happens next?",
	picture:"Describe the image.",retouch:"What should change in this picture?",
	avatar:"Describe the expression and movement.",speech:"Write the words to be spoken…",product:"A short title, if needed",
};
const mainSetting = new Set(["resolution","duration","aspect","size","sound"]);
function Workspace({scope,intent,close,initial}:{ initial:{lib:Library;draft:Draft} } & Props) {
	const t=useT();
	const editor=useEditor();
	const pool=useEditor(e=>e.media.getAssets(),["media"]);
	const [lib,catalog]=useState(initial.lib);
	const [draft,set]=useState(initial.draft);
	const language=useLang(s=>s.lang);
	const [prior]=useState(()=>savedPlan(editor.project.getActiveOrNull()?.settings.filmPlan));
	const [story,showStory]=useState<Story|undefined>(()=>intent.story==="circus" ? {count:3,board:circusBoard(t)} :
		intent.story ? {count:3}:undefined);
	const [savedStory,saveStory]=useState<Story|undefined>(prior?.story);
	const storyIdea=useRef(prior?.idea);
	const toSave=useRef<{idea:string;board:Board}|undefined>(undefined);
	const [sample,markSample]=useState(intent.story==="circus");
	function flushStoryboard() {
		const current=toSave.current;
		if(!current || resultScope(editor)!==scope) return;
		toSave.current=undefined;
		const filmPlan={idea:current.idea,continuity:current.board.continuity,shots:current.board.shots};
		if(JSON.stringify(editor.project.getActiveOrNull()?.settings.filmPlan)===JSON.stringify(filmPlan))return;
		void editor.project.updateSettings({settings:{filmPlan},pushHistory:false}).catch(()=>{
			if(resultScope(editor)===scope)note(t("Could not save the storyboard. Download the text before leaving."));
		});
	}
	useLayoutEffect(()=>{
		if (!story?.board) { flushStoryboard();return; }
		const board=story.board;
		toSave.current={idea:draft.prompt,board};
		const timer=setTimeout(flushStoryboard,320);
		return ()=>clearTimeout(timer);
	},[story,draft.prompt]);
	useLayoutEffect(()=>()=>flushStoryboard(),[scope]);
	const [sequence,setSequence]=useState<string[]>([]);
	const [selected,select]=useState<string>();
	const [message,note]=useState("");
	const [settings,configure]=useState(false);
	const [manual,manualRoute]=useState(false);
	const [working,loading]=useState(false);
	const [present,entered]=useState(false);
	const [confirmLeave,askLeave]=useState(false);
	const [clearReceipt,checkReceipt]=useState(false);
	const [armed,arm]=useState(false);
	const [custom,setCustom]=useState(false);
	const drafts=useRef(new Map<CreationMode,Draft>());
	const form=useRef<HTMLDivElement>(null);
	const secret=useRef("");
	const password=useRef<HTMLInputElement>(null);
	const text=useRef<HTMLTextAreaElement>(null);
	const viewport=useRef<HTMLDivElement>(null);
	const refreshing=useRef<AbortController|null>(null);
	const runner=useRun(scope,assets=>{
		const first=assets[0];
		if (first) select(first.id);
		setSequence(assets.length>1?assets.map(a=>a.id):[]);
		configure(false);
	},receivePlan);
	function receivePlan(board:Board,example=false) {
		markSample(example);
		if(mode!=="text") {
			const base=openDraft({mode:"text",shape:intent.shape},pool,lib);
			if(base) set(base);
		}
		showStory({count:board.shots.length,board});
		select(undefined); configure(false);top();
	}
	const {work,offer,receipt}=runner;
	useLayoutEffect(()=>{
		if (selected) viewport.current?.querySelector<HTMLElement>(".cs-viewer")?.scrollIntoView({block:"start"});
	},[selected]);
	const {model,mode,prompt,values,refs,move,lens,route}=draft;
	const referenceModel=useMemo(()=>story?.board && models(lib,"reference",route).find(m=>m.fields.some(f=>f.media==="image")),[lib,story?.board,route]);
	const choices=useMemo(()=>models(lib,mode,route),[lib,mode,route]);
	const shot=useMemo(()=>compose(draft),[draft]);
	const category=group(mode);
	const planning=!!story && !story.board;
	const order=useMemo<Order>(()=>story && !story.board ?
		{route:"direct",shots:[],script:{idea:prompt,count:story.count,language}} :
		{route,shots:story?.board ? boardShots(shot,story.board) : [shot]},[route,story,shot,prompt,language]);
	const local=model.id.startsWith("local/");
	const canMove=!story && category==="video" && model.fields.some(f=>f.role==="prompt");
	const promptField=model.fields.find(f=>f.role==="prompt");
	const inputs=model.fields.filter(f=>f.media);
	const main=inputs.filter(f=>f.required || mode==="reference" || f.role==="lastImage" || refs[f.name]?.length);
	const extra=inputs.filter(f=>!main.includes(f));
	const fields=model.fields.filter(f=>!f.media && f.role!=="prompt");
	const basic=fields.filter(f=>mainSetting.has(f.role) || f.required || mode==="product");
	const advanced=fields.filter(f=>!basic.includes(f));
	const busy=!!work || working;
	const locked=busy || !!receipt;
	const direct=receipt ? receipt.route==="direct" : planning || !local && route==="direct";
	const problem=planning ? (!prompt.trim() ? {text:"Describe your idea first."} : null) :
		story && order.shots.some(s=>!s.prompt.trim()) ? {text:"Write a description for every shot."} :
		order.shots.map(checkShot).find(Boolean);
	const service=!planning && route==="modal" ? "Modal" : "WaveSpeed";
	const hasInput=Object.values(refs).some(r=>r.length>0);
	const currentOffer=offer?.order===order ? offer : undefined;
	const native=routeFor(mode,lib.backend);
	const allowNative=native!=="direct" && models(lib,mode,native).length>0;
	const fromProject = editor.project.getActiveOrNull()?.metadata.name ?? "";
	useLayoutEffect(()=>{
		if (!matchMedia("(pointer:coarse)").matches) text.current?.focus({preventScroll:true});
		return ()=>{ secret.current=""; refreshing.current?.abort(); };
	},[]);
	useEffect(()=>{
		if (!currentOffer) { arm(false); return; }
		// A fast quote cannot turn the second half of a double-click into a purchase.
		const timer=setTimeout(()=>arm(true),650);
		return ()=>clearTimeout(timer);
	},[currentOffer]);
	function update(next:Draft) {
		if (locked) return;
		runner.reset();note(""); set(next);
	}
	function editPlan(next:Story) {
		if(locked)return;
		if(story?.board && !next.board) saveStory(story);
		if(!next.board && mode==="reference") storyModel("text");
		showStory(next);runner.reset();note("");select(undefined);
		if(!!story?.board!==!!next.board)top();
	}
	function leaveStory() {
		if(story) { saveStory(story); storyIdea.current=prompt; }
		showStory(undefined);
	}
	function openStory() {
		if(locked || story) return;
		if(mode!=="text") {
			const base=openDraft({mode:"text",prompt:storyIdea.current??(["sync","speech","product"].includes(mode)?"":prompt),shape:intent.shape},pool,lib, manual?"direct":undefined);
			if(!base)return;
			drafts.current.set(mode,draft);set(base);
		} else if(storyIdea.current!==undefined) set({...draft,prompt:storyIdea.current});
		showStory(savedStory??{count:3});
		select(undefined); configure(false); note("");runner.reset();top();
	}
	function top() { form.current?.scrollTo({top:0}); viewport.current?.scrollTo({top:0}); }
	function start(next:CreationIntent,via?:Route) {
		if (locked) return;
		const fresh=openDraft(next,pool,lib,via ?? (manual?"direct":undefined));
		if (!fresh) { note(t("No matching models in this mode."));return; }
		drafts.current.set(mode,draft);
		leaveStory(); select(undefined); update(fresh); top();
		configure(false);
	}
	function switchTo(next:CreationMode) {
		if(locked) return;
		if (next===mode) {
			if (story) { leaveStory(); select(undefined); configure(false);runner.reset();note("");top(); }
			return;
		}
		leaveStory();
		const previous=drafts.current.get(next);
		drafts.current.set(mode,draft);
		if (previous && !custom) {
			update(previous); top(); configure(false); select(undefined);
		} else {
			const words=["sync","speech","product"].includes(mode)||["sync","speech","product"].includes(next)?"":prompt;
			start({mode:next,prompt:words,shape:intent.shape});
		}
	}
	function storyModel(next:"text"|"reference", file?:File) {
		const choice=next==="text" ? models(lib,"text",route)[0] : referenceModel;
		if (!choice) { note(t("No matching models in this mode."));return; }
		const after=changeModel({...draft,mode:next},choice,route);
		if(file)after.refs=mapReferences(choice,{image:[{file}]});
		update(after);
	}
	async function useKitchenFrame(){
		if(locked || refreshing.current)return;
		const c=new AbortController();
		refreshing.current=c;loading(true);note("");runner.reset();
		try {
			const r=await fetch(studioUrl("circus.webp"),{signal:AbortSignal.any([c.signal,AbortSignal.timeout(15000)])});
			if(!r.ok)throw Error("example");
			const blob=await r.blob();
			if(!blob.size || !blob.type.startsWith("image/"))throw Error("example");
			c.signal.throwIfAborted();
			storyModel("reference",new File([blob],"circus.webp",{type:blob.type}));
		}catch{
			if(!c.signal.aborted)note(t("Could not open this example. Try your own photo."));
		}finally{
			if(refreshing.current===c){refreshing.current=null;loading(false);}
		}
	}
	function modelChanged(next:Model,via=route) {
		const after=changeModel(draft,next,via);
		update(after);
		if (Object.values(after.refs).flat().length<Object.values(refs).flat().length)
			note(t("Some references did not fit this model. Check the inputs before running."));
	}
	function changeRoute(value:Route) {
		const list=models(lib,mode,value);
		if (!list.length) return;
		manualRoute(value==="direct");
		modelChanged(list.find(m=>m.id===model.id) ?? list[0],value);
	}
	function keyChanged(key:string) {
		secret.current=key.trim();
		entered(!!secret.current);
		runner.reset(); note("");
	}
	async function refresh() {
		if (!secret.current || locked || refreshing.current) return;
		const c=new AbortController();
		refreshing.current=c; loading(true); note(""); runner.reset();
		try {
			const [rows,{wsBuild}]=await Promise.all([listModels(secret.current,c.signal),studioCatalog()]);
			c.signal.throwIfAborted();
			const latest=wsBuild(rows);
			const newLib={...lib,wavespeed:latest};
			const choice=models(newLib,mode,"direct");
			if (!choice.length) throw Error("models");
			const matching=choice.find(m=>m.id===model.id);
			catalog(newLib); setCustom(true); drafts.current.clear();
			set(changeModel(draft,matching ?? choice[0],"direct"));
			note(t(matching ? "Catalog updated. Check the settings." : "Your model is not listed. Check the new selection."));
		} catch {
			if (!c.signal.aborted) note(t("Could not update the catalog. Your current list is still available."));
		} finally {
			if (refreshing.current===c) { refreshing.current=null;loading(false); }
		}
	}
	function stop() {
		if (refreshing.current) { refreshing.current.abort();refreshing.current=null;loading(false); }
		else runner.stop();
	}
	function leave() {
		if (settings) { configure(false);return; }
		if (busy) { askLeave(true);return; }
		close();
	}
	function go() {
		if (busy || (currentOffer && !armed)) return;
		if (!receipt && problem) {
			note(problemText(problem));
			if (planning || (promptField?.required && !prompt.trim() && !story)) text.current?.focus();
			else if (story) Array.from(form.current?.querySelectorAll<HTMLTextAreaElement>("[data-story-shot]")??[]).find(el=>!el.value.trim())?.focus();
			else form.current?.querySelector<HTMLElement>(".cs-files button")?.focus();
			return;
		}
		if (direct && !secret.current) {
			configure(true);
			requestAnimationFrame(()=>password.current?.focus());
			return;
		}
		configure(false);note("");
		void runner.run(order,secret.current);
	}
	const fileInput=(field:typeof inputs[number])=><Files key={model.id+field.name} field={field} model={model} items={refs[field.name]??[]} pool={pool}
		change={items=>{select(undefined);update({...draft,refs:{...refs,[field.name]:items}});}}/>;
	const control=(field:typeof fields[number])=><Setting key={field.name} field={field} model={model} values={values}
		change={v=>update({...draft,values:{...values,[field.name]:v}})}/>;
	const price=currentOffer ? "$"+Number((Math.ceil(Number(currentOffer.usd.toPrecision(14))*1e8)/1e8).toFixed(8)) : "";
	const estimate=currentOffer?.order.route!=="modal";
	const writerTitle="DeepSeek V4.1 Flash";
	return <div className="cs" data-creating={busy?"":undefined} data-native={!DEMO?"":undefined}>
		<header className="cs-head">
			<button type="button" data-leave-studio="" onClick={leave}><Mark name="back" size={18}/>{t("Editor")}</button>
			<h2>{t("Generation studio")}</h2>
			<span translate="no">{fromProject}</span>
			{direct ? <button type="button" data-edit-key="" disabled={busy} aria-expanded={settings} onClick={()=>{
				configure(!settings); if (!settings) requestAnimationFrame(()=>password.current?.focus());
			}}><Mark name="key" size={16}/>{present ? "WaveSpeed" : t("API key")}</button> :
				<small>{local ? t("On this device") : service}</small>}
		</header>
		<div className="cs-body" ref={viewport}>
			<section className="cs-compose" aria-label={t("Shot settings")}>
				<div className="cs-categories" role="group" aria-label={t("Create")}>
					{tabs.map(([value,title,icon])=><button type="button" key={value} data-mode={value}
						aria-pressed={category===group(value)} disabled={locked} onClick={()=>{if(category!==group(value))switchTo(value);}}>
						<Mark name={icon} size={18}/>{t(title)}
					</button>)}
				</div>
				<div className="cs-form" ref={form}>
					<fieldset disabled={locked}>
						{(category==="video" || isPicture(mode)) && <div className="cs-modes" role="group" aria-label={t("Source")}>
							{(category==="video" ? videoModes : ["picture","retouch"] as const).map(value=>
								<span key={value} className="cs-source">
								<button type="button" data-source={value} aria-pressed={mode===value&&!story} onClick={()=>switchTo(value)}>{t(modes[value])}</button>
								{value==="text" && <button type="button" data-source="story" aria-pressed={!!story} onClick={openStory}>{t("Film story")}</button>}
								</span>)}
						</div>}
						{story && <StoryEditor story={story} idea={prompt} area={text} write={prompt=>update({...draft,prompt})} edit={editPlan}/>}
						{story?.board && <>
							<p>{t(mode==="reference" ? "The storyboard text stays in this project. Reattach reference files when reopening." : "The storyboard text stays in this project.")}</p>
							{referenceModel && <div className="cs-actions">
								<button type="button" data-story-references="" aria-pressed={mode==="reference"} onClick={()=>storyModel(mode==="reference"?"text":"reference")}>
									<Mark name={mode==="reference"?"checked":"image"} size={14}/>{t(mode==="reference"?"Text alone":"Shared references")}
								</button>
								{sample && !hasInput && <button type="button" data-circus-frame="" onClick={()=>void useKitchenFrame()}>{t("Use the kitchen photo")}</button>}
							</div>}
						</>}
						{planning && savedStory?.board && <button type="button" className="cs-link" onClick={()=>editPlan(savedStory)}>{t("Restore previous shots")}</button>}
						{!planning && <>
						{!local && allowNative && <div className="cs-service">
							<select aria-label={t("Service")} value={route} onChange={e=>changeRoute(e.target.value as Route)}>
								<option value={native}>{native==="modal"?"Modal":"WaveSpeed"} · {t("Mac connection")}</option>
								<option value="direct">{t("WaveSpeed · temporary key")}</option>
							</select>
						</div>}
						{mode!=="product" && <ModelPicker current={model} models={choices} change={m=>modelChanged(m)}/>}
						{mode==="product" && <p>{t("Choose one object against a clear background. Gaziyav cuts it out and renders a title, light and sound on this device.")}</p>}
						{main.length>0 && <div className="cs-inputs">{main.map(fileInput)}</div>}
						{!story && promptField && <label className="cs-prompt">
							<span>{t(mode==="speech"?"Voice-over text":mode==="product"?"Title":"Prompt")}</span>
							<textarea data-studio-prompt="" value={prompt} ref={text} rows={mode==="product"?2:4}
								placeholder={t(defaultPrompt[mode]??"Describe the shot.")}
								onChange={e=>update({...draft,prompt:e.target.value})}
								onKeyDown={e=>{
									if (e.key==="Enter" && (e.ctrlKey||e.metaKey) && !e.nativeEvent.isComposing && !currentOffer && !receipt) { e.preventDefault(); go(); }
								}}/>
						</label>}
						{canMove && <div className="cs-grid cs-optics">
							<label className="cs-setting"><span>{t("Camera")}</span>
								<select data-camera="" value={move} onChange={e=>update({...draft,move:e.target.value as Draft["move"]})}>
									{Object.entries(moves).map(([id,[title]])=><option key={id} value={id}>{t(title)}</option>)}
								</select></label>
							<label className="cs-setting"><span>{t("Lens")}</span>
								<select data-lens="" value={lens} onChange={e=>update({...draft,lens:e.target.value as Draft["lens"]})}>
									{Object.entries(lenses).map(([id,[title]])=><option key={id} value={id}>{t(title)}</option>)}
								</select></label>
						</div>}
						{canMove && (move!=="auto" || lens!=="auto") && <details className="cs-final"><summary>{t("View prompt with camera directions")}</summary><p translate="no" dir="auto">{shot.prompt || t("Describe what happens in the shot.")}</p></details>}
						{basic.length>0 && <div className="cs-grid">{basic.map(control)}</div>}
						{extra.length>0 && <details key={"refs"+model.id}><summary>{t("Add references")}</summary><div className="cs-inputs">{extra.map(fileInput)}</div></details>}
						{advanced.length>0 && <details key={"more"+model.id}><summary>{t("More settings")}</summary><div className="cs-grid">{advanced.map(control)}</div></details>}
					</>}
					</fieldset>
				</div>
				<div className="cs-run">
					{direct && settings && <div className="cs-key">
						<div className="cs-view-head"><strong>WaveSpeed API</strong><button type="button" aria-label={t("Close")} onClick={()=>configure(false)}><Mark name="close" /></button></div>
						<input type="password" data-wave-key="" ref={password} placeholder={t("Your WaveSpeed API key")} aria-label="WaveSpeed API key"
							spellCheck={false} autoComplete="off" autoCapitalize="none" defaultValue={secret.current}
							onChange={e=>keyChanged(e.target.value)} disabled={busy} />
						<p>{t("The key stays in memory until you close Studio. Use a trusted device.")}</p>
						<div className="cs-actions">
							<a target="_blank" rel="noreferrer noopener" href="https://wavespeed.ai/accesskey">{t("Get a key")} ↗</a>
							{present && !receipt && !planning && model.visual && <button type="button" disabled={busy} onClick={()=>void refresh()}>{t("Update models")}</button>}
							{present && <button type="button" disabled={busy} onClick={()=>{ if(password.current) password.current.value="";keyChanged(""); }}>
								{t("Clear key")}</button>}
						</div>
					</div>}
					{(message||runner.error) && <p role="alert">{message||runner.error}</p>}
					{work || working ? <div className="cs-progress" role="status">
						<span>{t(work?.operation ?? "Loading models…")}</span>
						{work?.fraction!=null && <b>{Math.floor(work.fraction*100)}%</b>}
						<progress value={work?.fraction} max={1}></progress>
						<button type="button" data-stop-generation="" onClick={stop}>{t(receipt?"Stop waiting":"Cancel")}</button>
					</div> : receipt ? <>
						<p>{receipt.route==="modal" ? "Modal" : "WaveSpeed"} · {receipt.jobs.map(job=><bdi key={job.token}>{job.id ?? t("Submission unconfirmed")} </bdi>)}</p>
						{runner.links.map((url,i)=><a key={url} target="_blank" rel="noreferrer noopener" href={url}>{t("Download from provider")} {i+1} ↗</a>)}
						{receipt.jobs.some(job=>job.id) && <button type="button" className="cs-go" data-check-job="" onClick={go}>{t("Check without resubmitting")}</button>}
						{clearReceipt ? <><p>{t("This only removes the receipt. The provider may still charge for this job.")}</p>
							<div className="cs-actions">
								<button type="button" onClick={()=>checkReceipt(false)}>{t("Keep")}</button>
								<button type="button" onClick={()=>{runner.forget();checkReceipt(false);}}>{t("Forget receipt")}</button>
							</div></> : <button type="button" className="cs-link" onClick={()=>checkReceipt(true)}>{t("I checked the provider history")}</button>}
					</> : currentOffer ? <>
						<p><b>{planning?writerTitle:model.title}</b> · {planning ? t("Storyboard only")+" · " : story?t("{count} videos",{count:order.shots.length})+" · ":null}{estimate ? t("Estimated price") : t("Maximum charge")} {price}</p>
						<div className="cs-approve">
							<button type="button" className="cs-link" onClick={runner.reset}>{t("Cancel")}</button>
							<button type="button" data-wave-run="" className="cs-go" disabled={!armed} onClick={go}>{planning ? t("Write storyboard") : story?t("Generate {n} shots",{n:order.shots.length}):t("Generate")} · {estimate ? "≈ " : "≤ "}{price}</button>
						</div>
					</> : <>
						<p>{local ? t(mode==="speech"?"Russian only. First use downloads up to 44 MB.":"On this device · No key") :
							t(hasInput && !planning ? "Pricing sends the prompt and selected files to {service}. Only use media you have permission to share." : "Pricing sends the prompt to {service}. You confirm the charge separately.",{service})}</p>
						<button type="button" data-wave-price={local?undefined:""} data-local-run={local?"":undefined} className="cs-go" onClick={go}>
							{t(local ? mode==="product" ? "Make film" : "Generate voice" : direct && !present && !settings ? "Connect WaveSpeed" : "Get price")}<Mark name="next"/>
						</button>
					</>}
				</div>
			</section>
			<Viewer sequence={sequence} story={story ? <StoryPreview story={story} shot={shot} open={board=>receivePlan(board,true)} disabled={locked}/> : undefined} scope={scope} shot={shot} intent={intent} pool={pool} selected={selected} select={select} start={start} close={close} busy={locked}/>
		</div>
		{confirmLeave && <div className="cs-confirm" role="alertdialog" aria-label={t("Stop waiting")}>
			<div><p>{t(receipt?"Waiting will stop. The provider may still complete and charge for this job.":"Stop this operation and leave Studio?")}</p>
				<div className="cs-actions"><button type="button" onClick={()=>askLeave(false)}>{t("Stay")}</button>
					<button type="button" onClick={()=>{stop();close();}}>{t("Stop and leave")}</button></div>
			</div>
		</div>}
	</div>;
}
