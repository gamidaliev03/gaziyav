import { describe, expect, test } from "bun:test";
import { wsCatalog } from "@/wavespeed/gen-catalog";
import { compose, openDraft, changeModel } from "../draft";
import { modes, type CreationMode } from "../intent";
import { checkShot, modelPath, modelsFor, wireInput } from "../models";
import { pendingStore, type Batch } from "../receipts";
import { recipeFor } from "../recipe";
import { boardShots, planFromLines, readBoard, savedPlan, writerInput } from "../story";

const lib={wavespeed:wsCatalog("wavespeed"),modal:wsCatalog("modal")};
const photo=new File(["frame"],"first.jpg",{type:"image/jpeg"});
const last=new File(["last"],"last.jpg",{type:"image/jpeg"});
const description="Свет маяка зажигается над морем.";
const make=(mode:CreationMode, files:Record<string,File[]>={})=>openDraft({mode,prompt:description,shape:"9:16",files},[],lib)!;

describe("the bundled generation catalog",()=>{
	test("each advertised mode has usable choices and unambiguous model ids",()=>{
		for(const mode of Object.keys(modes) as CreationMode[]) {
			const list=modelsFor(lib.wavespeed,mode);
			expect(list.length).toBeGreaterThan(0);
			expect(new Set(list.map(m=>m.id)).size).toBe(list.length);
			for(const m of list)expect(modelPath(m.id)).toBe(true);
		}
	});
	test("camera and lens change the real video prompt, a blank idea stays blank",()=>{
		const shot={...make("text"),move:"orbit" as const,lens:"wide" as const};
		const input=wireInput(compose(shot),{});
		expect(input.aspect_ratio).toBe("9:16");
		expect(input.prompt).toContain(description);
		expect(input.prompt).toContain("18mm");
		expect(input.prompt).toContain("arcs smoothly");
		expect(compose({...shot,prompt:" "}).prompt).toBe("");
		expect(checkShot(compose(shot))).toBeNull();
	});
	test("a first and last frame are distinct and there is no implicit second frame",()=>{
		const draft=make("frames",{image:[photo],lastImage:[last]});
		expect(draft.refs.image[0].file).toBe(photo);
		expect(draft.refs.last_image[0].file).toBe(last);
		expect(checkShot(draft)).toBeNull();
		expect(checkShot(make("frames",{image:[photo]}))).toBeTruthy();
		expect(wireInput(draft,{image:["A"],last_image:["B"]})).toMatchObject({image:"A",last_image:"B"});
	});
	test("reference models keep the supplied picture and require a source",()=>{
		expect(checkShot(make("reference"))).toBeTruthy();
		const draft=make("reference",{images:[photo,last]});
		expect(checkShot(draft)).toBeNull();
		expect(draft.refs.reference_images.map(x=>x.file)).toEqual([photo,last]);
		const recipe=JSON.stringify(recipeFor(draft));
		expect(recipe).not.toContain(photo.name);
		expect(recipe).not.toContain("reference_images");
		expect(recipe).not.toContain("blob:");
	});
	test("wrong source types cannot populate a motion control field",()=>{
		const bad=make("motion",{image:[photo],video:[photo]});
		expect(checkShot(bad)).toBeTruthy();
		expect(bad.refs.video).toBeUndefined();
		const old=make("frames",{image:[photo],lastImage:[last]});
		const next=changeModel(old,make("motion").model);
		expect(next.refs.image[0].file).toBe(photo);
		expect(next.refs.video).toBeUndefined();
	});
	test("a connected Mac and a temporary key use the same frame fields",()=>{
		const connected=openDraft({mode:"image",files:{image:[photo]}},[],{...lib,backend:"wavespeed"})!;
		expect(connected.route).toBe("wavespeed");
		expect(connected.model.id).toBe(make("image").model.id);
		expect(connected.refs.image[0].file).toBe(photo);
		expect(openDraft({mode:"image"},[],{...lib,backend:"wavespeed"},"direct")?.route).toBe("direct");
	});
});
describe("story review",()=>{
	const board={continuity:"Тёмная кухня.",shots:["Стук в дверь.","Табуретка бежит."]};
	test("the writer supplies text only, never a model or automatic approval",()=>{
		const output=JSON.stringify({...board,model_id:"external/run",execute:true,amount:0});
		expect(readBoard("~~~json\n"+output+"\n~~~",2)).toEqual(board);
		expect(readBoard({text:output},2)).toEqual(board);
		expect(()=>readBoard(output,3)).toThrow("script");
		expect(()=>readBoard({...board,shots:["",""]},2)).toThrow("script");
		expect(()=>readBoard({...board,shots:["x",{}]},2)).toThrow("script");
		expect(()=>writerInput({language:"ru",idea:description,count:10})).toThrow("input");
	});
	test("each ordered request includes continuity and can be edited before payment",()=>{
		const shot=make("text");
		const batch=boardShots(shot,board);
		expect(batch.map(x=>x.prompt)).toEqual(board.shots.map(text=>board.continuity+"\n"+text));
		expect(planFromLines("One\n\nTwo\nThree",2).shots).toEqual(["One","Two","Three"]);
		expect(savedPlan({...board,idea:description})?.story.board).toEqual(board);
		expect(savedPlan({...board,shots:["a"],idea:""})).toBeUndefined();
		expect(boardShots(shot,{...board,shots:[""]})).toEqual([]);
		expect(boardShots(shot,{...board,shots:["a",""]})[1].prompt).toBe("");
	});
});
describe("recoverable generation",()=>{
	test("keep receipts separate per project and scene, reject mismatched job counts",()=>{
		const map=new Map<string,string>();
		const storage={getItem:(key:string)=>map.get(key),setItem:(key:string,v:string)=>map.set(key,v), removeItem:(key:string)=>map.delete(key)} as unknown as Storage;
		const a=pendingStore("alice","main",storage);
		const b=pendingStore("bob","main",storage);
		const c=pendingStore("alice","extra",storage);
		const batch:Batch={token:"test-token",total:2,route:"direct",jobs:[
			{id:"first",token:"abc",route:"direct",kind:"video",mode:"text",model:"demo/video",at:12},
			{token:"def",route:"direct",kind:"video",mode:"text",model:"demo/video",at:15},
		]};
		expect(a.write(batch)).toBe(true);
		expect(b.read()).toBeUndefined();
		expect(c.read()).toBeUndefined();
		expect(a.read()).toEqual(batch);
		expect(a.write({...batch,token:"other"})).toBe(false);
		a.remove({...batch,token:"other"});
		expect(a.read()).toEqual(batch);
		a.write({...batch,total:1});
		expect(a.read()).toBeUndefined();
	});
});
