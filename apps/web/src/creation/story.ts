import { jobId, prediction, WaveError } from "@/web/wave-api";
import type { Shot } from "./models";

export const writer="wavespeed-ai/any-llm";
export const writerModel="deepseek/deepseek-v4.1-flash";
export const exampleStory = "A family of wooden stools hears that new chairs arrive tomorrow. Overnight, they turn the kitchen into a circus.";
export type Board = { continuity:string; shots:string[] };
export type Story = { count:number; board?:Board };
export interface ScriptOrder { idea:string; count:number; language:"ru"|"en" }

export function writerInput({idea,count,language}:ScriptOrder) {
	if (!Number.isInteger(count) || count<2 || count>5 || !idea.trim() || idea.length>12000) throw Error("input");
	return {
		model:writerModel, prompt:idea.trim(), temperature:.65,max_tokens:2600,
		system_prompt:[
			"You direct short films. Write a shootable story from the user's brief, respecting their format and audience.",
			"Return ONLY JSON with this shape: {\"continuity\":\"...\",\"shots\":[\"...\",\"...\"]}.",
			`Write in ${language==="ru"?"Russian":"English"}. Exactly ${count} shots in chronological order.`,
			"Continuity is a visual reference for every shot. Specify the characters' invariant features, their relative sizes, wardrobe, set, light and an intentional visual medium. Under 400 characters.",
			"Each string in shots is a standalone five-second video prompt, under 580 characters. One camera setup, one concrete movement, a clear spatial relation and a final pose or event that motivates the next cut. No timestamps.",
			"Open on a visible action. Advance the story in every shot. End with a visual payoff. Vary shot size and camera position and keep screen direction consistent. If requested, include one short spoken line per shot in its original language. Specify diegetic sound.",
			"Use specific nouns and verbs. No captions, URLs, placeholders, production notes, preambles or explanations. Preserve details requested in the brief.",
		].join("\n"),
	};
}

export function readBoard(value:unknown,count:number):Board {
	let data=value;
	if (typeof data==="object" && data!==null && "text" in data) data=data.text;
	if (typeof data==="string" && data.length<=50000) {
		const first=data.indexOf("{");
		const last=data.lastIndexOf("}");
		if (first<0 || last<=first) throw Error("script");
		try {data=JSON.parse(data.slice(first,last+1));} catch {throw Error("script");}
	}
	if (!data || typeof data!=="object" || !("continuity" in data) || typeof data.continuity!=="string" ||
		data.continuity.length>1200 || !("shots" in data) || !Array.isArray(data.shots) ||
		data.shots.length!==count || count<2 || count>5 ||
		data.shots.some(text=>typeof text!=="string" || !text.trim() || text.length>2000)) throw Error("script");
	// Only these text fields make it back to the form. A model can never select
	// an endpoint, initiate a generation or change the number of paid requests.
	return {continuity:data.continuity.trim(),shots:data.shots.map(text=>text.trim())};
}

export function planFromLines(brief:string,count:number):Board {
	const lines=brief.split(/\n+/).map(s=>s.trim()).filter(Boolean);
	if (lines.length>=2 && lines.length<=5) return {continuity:"",shots:lines};
	return {continuity:brief.trim(),shots:Array.from({length:count},()=> "")};
}

export function boardShots(shot:Shot,board:Board):Shot[] {
	if (board.shots.length<2 || board.shots.length>5) return [];
	return board.shots.map(text=>({...shot,prompt:text.trim()?[board.continuity.trim(),text.trim()].filter(Boolean).join("\n"):""}));
}

export async function awaitScript(id:string,count:number,key:string,signal:AbortSignal):Promise<Board> {
	if (!jobId(id)) throw new WaveError("job");
	for (let attempt=0;attempt<80;attempt++) {
		signal.throwIfAborted();
		const job=await prediction(id,key,signal);
		if (job.status==="completed") return readBoard(job.outputs?.[0],count);
		await new Promise<void>((resolve,reject)=>{
			const stop=()=>{clearTimeout(timer);reject(signal.reason);};
			const timer=setTimeout(()=>{signal.removeEventListener("abort",stop);resolve();},attempt<12?2000:5000);
			signal.addEventListener("abort",stop,{once:true});
		});
	}
	throw Error("wait");
}

export function savedPlan(plan?:{idea:string;continuity:string;shots:string[]}) {
	if (!plan || typeof plan.idea!=="string" || typeof plan.continuity!=="string" ||
		!Array.isArray(plan.shots) || plan.shots.length<2 || plan.shots.length>5 ||
		[plan.idea,plan.continuity,...plan.shots].some(s=>typeof s!=="string" || s.length>12000)) return;
	return {idea:plan.idea,story:{count:plan.shots.length,board:{continuity:plan.continuity,shots:plan.shots.slice()}}};
}
