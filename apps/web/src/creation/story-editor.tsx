"use client";

import type { RefObject } from "react";
import { useT } from "@/i18n";
import { downloadBlob } from "@/utils/browser";
import { Mark } from "./icon";
import type { Shot } from "./models";
import { studioUrl } from "./samples";
import { exampleStory, planFromLines, type Board, type Story } from "./story";

interface StoryProps {
	story: Story;
	idea: string;
	area: RefObject<HTMLTextAreaElement | null>;
	write: (text:string)=>void;
	edit: (story:Story)=>void;
}
export function StoryEditor({story,idea,area,write,edit}:StoryProps) {
	const t=useT();
	const {board,count}=story;
	if (!board) return <>
		<label className="cs-prompt">
			<span>{t("Your idea")}</span>
			<textarea data-studio-prompt="" ref={area} rows={4} value={idea} maxLength={12000}
				placeholder={t(exampleStory)} onChange={event=>write(event.target.value)}/>
		</label>
		<div className="cs-view-head cs-count">
			<span>{t("Number of shots")}</span>
			<div role="group" aria-label={t("Number of shots")}>
				{[2,3,4,5].map(n=><button key={n} type="button" aria-pressed={count===n} data-count={n} onClick={()=>edit({count:n})}>{n}</button>)}
			</div>
		</div>
		<div className="cs-plan-info">
			<b>DeepSeek V4.1 Flash · WaveSpeed</b>
			<p>{t("The writer plans the scenes and camera moves. Review each shot before paying for video.")}</p>
		</div>
		<div className="cs-actions">
			<button type="button" data-write-shots="" onClick={()=>{
				const board=planFromLines(idea,count);
				edit({board,count:board.shots.length});
			}}>{t("Write the shots myself")}</button>
			{!idea && <button type="button" data-story-example="" onClick={()=>write(t(exampleStory))}>{t("Use the example")}</button>}
		</div>
	</>;
	const update=(shots:string[])=>edit({board:{...board,shots},count:shots.length});
	const swap=(i:number,delta:number)=>{
		const next=board.shots.slice();
		[next[i],next[i+delta]]=[next[i+delta],next[i]];
		update(next);
	};
	return <>
		<div className="cs-view-head"><strong>{t("Storyboard")} · {count}</strong>
			<button type="button" data-story-back="" onClick={()=>edit({count})}>{t("Back to idea")}</button>
		</div>
		<label className="cs-prompt">
			<span>{t("Keep in every shot")}</span>
			<textarea data-continuity="" maxLength={12000} rows={3} dir="auto" value={board.continuity}
				placeholder={t("Character, location, light and style")} onChange={event=>edit({count,board:{...board,continuity:event.target.value}})}/>
		</label>
		{board.shots.map((shot,i)=><div className="cs-shot" key={i}>
			<div className="cs-view-head">
				<label htmlFor={"gz-shot-"+i}>{t("Shot {n}",{n:i+1})}</label>
				<div>
					<button type="button" aria-label={t("Move shot {n} up",{n:i+1})} disabled={i===0} onClick={()=>swap(i,-1)}><Mark name="up" size={16}/></button>
					<button type="button" aria-label={t("Move shot {n} down",{n:i+1})} disabled={i===count-1} onClick={()=>swap(i,1)}><Mark name="down" size={16}/></button>
					{count>2 && <button type="button" aria-label={t("Remove shot {n}",{n:i+1})} onClick={()=>update(board.shots.filter((_,index)=>index!==i))}><Mark name="close" size={16}/></button>}
				</div>
			</div>
			<textarea id={"gz-shot-"+i} rows={3} dir="auto" data-story-shot={i} maxLength={12000} value={shot} placeholder={t("Describe what happens in the shot.")}
				onChange={event=>update(board.shots.map((s,index)=>index===i?event.target.value:s))}/>
		</div>)}
		{count<5 && <div className="cs-actions"><button type="button" data-add-shot="" onClick={()=>update([...board.shots,""])}><Mark name="plus" size={15}/>{t("Add shot")}</button></div>}
	</>;
}

export function StoryPreview({story,shot,open,disabled}:{story:Story;shot:Shot;open:(board:Board)=>void;disabled:boolean}) {
	const t=useT();
	if (!story.board) return <div className="cs-circus">
		<img src={studioUrl("circus.webp")} alt={t("Three wooden stools in a kitchen")} />
		<div className="cs-view-head"><strong>{t("Kitchen Circus")}</strong>
			<button type="button" data-circus="" disabled={disabled} onClick={()=>open(circusBoard(t))}>
				{t("Open the sample storyboard")} <Mark name="next" size={16}/>
			</button>
		</div>
		<p>{t("Sample frame and three written shots. You can change the story before generating.")}</p>
	</div>;
	const {continuity,shots}=story.board;
	const durationField=shot.model.fields.find(f=>f.role==="duration");
	const seconds=durationField && Number.parseFloat(String(shot.values[durationField.name]));
	function save() {
		const body=[continuity,...shots.map((text,i)=>t("Shot {n}",{n:i+1})+"\n"+text)].join("\n\n");
		downloadBlob({blob:new Blob([body],{type:"text/plain;charset=utf-8"}),filename:"Gaziyav-story.txt"});
	}
	return <div className="cs-cues">
		<div className="cs-view-head"><strong>
			{seconds && Number.isFinite(seconds) && seconds>0 ? t("{count} shots · {n} s",{count:shots.length,n:seconds*shots.length}) : t("Shot list")}
		</strong><button type="button" data-export-plan="" onClick={save}><Mark name="save" size={16}/>{t("Save text")}</button></div>
		{continuity && <div dir="auto" translate="no">{continuity}</div>}
		<ol>{shots.map((text,i)=><li key={i}>
			<span>{String(i+1).padStart(2,"0")}</span><div dir="auto" translate="no">{text || "…"}</div>
		</li>)}</ol>
		<p>{t("Each shot is a separate generation. Character details may vary.")}</p>
	</div>;
}

// A written sample is available without credentials, even offline.
export function circusBoard(t:ReturnType<typeof useT>):Board {
	return {continuity:t(circus.continuity),shots:circus.shots.map(line=>t(line))};
}
const circus:Board={
		continuity:"Handmade stop motion. A worn kitchen at midnight, checkerboard tiles, warm light from a hanging lamp. Three round stools with no faces. Tall oak, medium teal, tiny red.",
		shots:[
			"Floor level. A flyer with a drawing of three new chairs slides under the door. The red stool backs away and bumps into a ball of wool. It rolls right.",
			"Overhead. The teal stool nudges the ball around the oak stool. A red thread traces a circus ring on the kitchen tiles. A spoon taps a cup off screen.",
			"Low wide shot. The red stool jumps onto the oak stool and balances on one leg. The teal stool clatters in applause. A coin rolls under the door.",
		],
};
