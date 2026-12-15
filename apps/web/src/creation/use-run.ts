"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { t } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { generateUUID } from "@/utils/id";
import { quote as wavePrice, WaveError } from "@/web/wave-api";
import { checkSession, dispatch, offerAge, prepare, receive, saveTake, type Offer, type Update } from "./generation";
import { checkShot, type Route, type Shot } from "./models";
import { pendingStore, type Batch, type Ticket } from "./receipts";
import { awaitScript, writer, writerInput, type Board, type ScriptOrder } from "./story";
import { recipeFor, type Recipe } from "./recipe";

interface Activity { operation:string; fraction?:number }
export type Order = {route:Route;shots:Shot[];script?:ScriptOrder};
type ApprovedInput = { offers:Offer[]; order:Order; usd:number; at:number };
export function problemText(problem:ReturnType<typeof checkShot>) {
	if (!problem) return "";
	const vars = problem.vars;
	return t(problem.text,vars && typeof vars.name === "string" ? { ...vars, name:t(vars.name) } : vars);
}

const errors:Record<string,string> = {
	script:"The writer returned an incomplete plan. Your brief is still here. You can write the shots yourself.",
	input:"The model rejected these inputs. Check the files, duration and prompt.",
	key:"Check your WaveSpeed API key and access to this model.", balance:"Not enough credit on WaveSpeed.",
	missing:"This model or result is unavailable. Check your WaveSpeed history.",
	limit:"Too many requests. Wait a little and try again.",
	expired:"The price expired. Get a fresh quote.",
	model:"Choose another model.", storage:"Free up space to save the result.",
	stale:"The project changed. Nothing was added to the current edit.", removed:"A reference was removed. Choose it again.",
	codec:"This browser cannot encode this video. Try another browser.",
	audioCodec:"This device could not encode sound. Turn sound off to make a silent video.",
	subject:"No clear subject. Choose a photo with a distinct background.",
	photo:"Choose a smaller photo in JPEG, PNG or WebP.", limitPhoto:"Choose a photo under 24 MB and 24 MP.",
	pixels:"Choose a photo under 24 MB and 24 MP.", failed:"The provider could not finish this job. Check its history before trying again.",
	format:"The result could not be opened as media.", wait:"No response yet. Check the same job again.",
};
async function getPrices(order:Order,key:string,signal:AbortSignal,update:Update):Promise<ApprovedInput> {
	const offers:Offer[]=[];
	const {script,shots,route}=order;
	const at=Date.now();
	if (script) {
		const quote=await wavePrice(writer,writerInput(script),key,signal);
		offers.push({route:"direct",quote,usd:quote.usd,at});
	} else {
		if (!shots.length || shots.length>5) throw Error("input");
		const cache=new Map<File,string>();
		for (const shot of shots) offers.push(await prepare(shot,route,key,signal,update,cache));
	}
	return {offers,order,usd:offers.reduce((sum,o)=>sum+o.usd,0),at};
}

export function useRun(scope:string,done:(assets:MediaAsset[])=>void,planned:(board:Board)=>void) {
	const editor=useEditor();
	const projectId=editor.project.getActiveOrNull()!.metadata.id;
	const sceneId=editor.scenes.getActiveSceneOrNull()!.id;
	const store=useMemo(()=>pendingStore(projectId,sceneId),[projectId,sceneId]);
	const [receipt,remember]=useState<Batch|undefined>(()=>store.read());
	const [offer,quote]=useState<ApprovedInput>();
	const [error,warn]=useState("");
	const [work,stage]=useState<Activity>();
	const [links,list]=useState<string[]>([]);
	const controller=useRef<AbortController|null>(null);
	const recipes=useRef(new Map<string,Recipe>());
	const active=useRef(true);
	useLayoutEffect(()=>{
		active.current=true;
		return ()=>{ active.current=false; controller.current?.abort(); controller.current=null; };
	},[]);
	useEffect(()=>{
		if (!offer) return;
		const timer=setTimeout(()=>{
			quote(current=>current===offer?undefined:current);
		},Math.max(0,offerAge-(Date.now()-offer.at)));
		return ()=>clearTimeout(timer);
	},[offer]);

	function reset() {
		quote(undefined);warn("");
		if (!receipt) list([]);
	}
	function persist(batch:Batch) {
		if (batch.jobs.length) store.write(batch);
		else store.remove(batch);
		if (active.current) remember(batch.jobs.length ? batch : undefined);
	}
	function stop() {
		controller.current?.abort();controller.current=null;stage(undefined);quote(undefined);
		warn(receipt?t("Waiting stopped. The provider may still complete and charge for this job."):t("Stopped."));
	}
	function forget() {
		if (controller.current || !receipt) return;
		persist({...receipt,jobs:[]});recipes.current.clear();warn("");list([]);
	}
	async function run(order:Order,key:string) {
		if (controller.current || (receipt && !receipt.jobs.some(j=>j.id))) return;
		const current=new AbortController();
		const {signal}=current;
		controller.current=current;warn("");list([]);
		const update:Update=(operation,fraction)=>{
			if(controller.current===current)stage({operation,fraction});
		};
		const {shots,script,route}=order;
		const first=shots[0];
		const local=!receipt && !script && first?.model.id.startsWith("local/");
		let batch=receipt;
		let target:Ticket|undefined;
		try {
			checkSession(editor,scope,signal);
			if (!batch) {
				for(const shot of shots) {
					checkSession(editor,scope,signal,shot);
					const issue=checkShot(shot);
					if(issue){warn(problemText(issue));return;}
				}
				if (local) {
					update("Preparing the model…");
					let file:File;
					if (first.mode==="product") {
						const {productFilm}=await import("./product/render");
						file=await productFilm(first,signal,update);
					} else {
						const {speakLocal}=await import("@/web/local/tts");
						const blob=await speakLocal(first.prompt,{signal,speaker:first.values.voice==="male"?1:0,progress:n=>update("Generating voice on this device…",n)});
						file=new File([blob],"Gaziyav.wav",{type:"audio/wav"});
					}
					checkSession(editor,scope,signal,first);
					update("Saving to this project…");
					const saved=await saveTake(editor,scope,signal,file,first.model.kind,recipeFor(first));
					checkSession(editor,scope,signal);
					done([saved]);return;
				}
				if (offer?.order!==order) {
					update("Checking price…");quote(undefined);
					const next=await getPrices(order,key,signal,update);
					checkSession(editor,scope,signal);
					quote(next);return;
				}
				quote(undefined);
				// One consent covers this list and exact total. Save each receipt before
				// sending the next shot. A stop, ambiguous submission or expired price
				// prevents all remaining POSTs, including on reload.
				batch={token:generateUUID(),route,jobs:[],total:offer.offers.length};
				for (const [i,item] of offer.offers.entries()) {
					const shot=shots[i];
					checkSession(editor,scope,signal,shot);
					const token=generateUUID();
					update(offer.offers.length>1?t("Sending shot {n} of {total}…",{n:i+1,total:offer.offers.length}):"Sending one request…");
					target=script ? {route:"direct",model:writer,mode:"text",kind:"script",count:script.count,token,at:Date.now()} :
						{route,model:shot.model.id,mode:shot.mode,kind:shot.model.kind,token,at:Date.now()};
					if (shot) recipes.current.set(token,recipeFor(shot));
					batch={...batch,jobs:[...batch.jobs,target]};
					persist(batch);
					const id=await dispatch(item,key,projectId,sceneId,signal,(lateId,prevented)=>{
						const stored=store.read();
						if (!stored || !stored.jobs.some(j=>j.token===token)) return;
						persist({...stored,jobs:stored.jobs.flatMap(j=>j.token!==token?[j]:prevented?[]:[{...j,id:lateId}])});
					});
					batch={...batch,jobs:batch.jobs.map(j=>j.token===token?{...j,id}:j)};
					persist(batch);target=undefined;
				}
			}
			checkSession(editor,scope,signal);
			const assets:MediaAsset[]=[];
			for(const task of batch.jobs) {
				if(!task.id) continue;
				target=task;
				if (task.kind==="script") {
					update("Writing the storyboard…");
					const board=await awaitScript(task.id,task.count,key,signal);
					checkSession(editor,scope,signal);
					planned(board);
				} else {
					const creation=recipes.current.get(task.token) ?? {mode:task.mode,modelId:task.model,prompt:"",settings:{},at:task.at};
					const result=await receive({editor,scope,receipt:task,key,signal,update,links:urls=>{if(!signal.aborted)list(urls);},creation});
					assets.push(...result);
				}
				checkSession(editor,scope,signal);
				batch={...batch,jobs:batch.jobs.filter(j=>j.token!==task.token)};
				persist(batch);
				recipes.current.delete(task.token);
				list([]);target=undefined;
			}
			if (assets.length) done(assets);
		} catch(e) {
			if(signal.aborted)return;
			const code=e instanceof Error?e.message:"";
			const rejected=e instanceof WaveError && e.rejected && !target?.id;
			if(batch && target && (rejected || code==="failed" || code==="script")) {
				batch={...batch,jobs:batch.jobs.filter(j=>j.token!==target?.token)};
				recipes.current.delete(target.token);persist(batch);
			}
			const fallback=batch&&!rejected ? target?.id?"Check this job again or download the file from the provider.":
				"Submission unconfirmed. Check the provider history before sending another request." :
				local?first.mode==="product"?"Could not make the film. Check the photo and the model download.":
					"Check the model download and use Russian text. Spell out numbers.":
					"No quote available. Generation did not start.";
			warn(t(errors[local && code==="limit"?"limitPhoto":code]||fallback));
		} finally {
			if(controller.current===current){controller.current=null;stage(undefined);}
		}
	}
	return {receipt,offer,error,work,links,reset,stop,forget,run};
}
