import type { MediaAsset } from "@/media/types";
import type { WsGenModel } from "@/wavespeed/schema";
import { direct, type Lens, type Move } from "./camera";
import { isPicture, type CreationIntent, type CreationMode, type Shape } from "./intent";
import { mapReferences, modelsFor, newValues, routeFor, type Model, type References, type Route, type Shot } from "./models";
import { replay } from "./recipe";

export type Draft = Shot & { move:Move; lens:Lens; route:Route };
export type Library = { wavespeed:WsGenModel[]; modal:WsGenModel[]; backend?: "modal" | "wavespeed" };
export function models(library:Library, mode:CreationMode, route:Route) {
	return modelsFor(route==="modal" ? library.modal : library.wavespeed,mode);
}
export function group(mode:CreationMode) {
	return isPicture(mode) ? "picture" : mode==="speech" || mode==="sync" || mode==="product" ? mode : "video";
}
export function compose(draft:Draft):Shot {
	const canDirect = group(draft.mode)==="video" && draft.model.fields.some(f=>f.role==="prompt");
	return { ...draft,prompt:canDirect?direct(draft.prompt,draft.move,draft.lens):draft.prompt.trim() };
}
export function openDraft(intent:CreationIntent,pool:MediaAsset[],lib:Library,preferred?:Route):Draft | null {
	const mode=intent.mode;
	const mac=routeFor(mode,lib.backend);
	let route=preferred==="direct" || (intent.modelId && !intent.modelId.startsWith("modal/") && mac==="modal") ? "direct" : mac;
	let choices=models(lib,mode,route);
	if (!choices.length && route==="modal") { route="direct"; choices=models(lib,mode,route); }
	const model=choices.find(m=>m.id===intent.modelId) ?? choices[0];
	if (!model) return null;
	const sources:References={};
	for (const [key,files] of Object.entries(intent.files??{})) sources[key]=files.map(file=>({file}));
	for (const [key,ids] of Object.entries(intent.assets??{})) for(const id of ids) {
		const asset=pool.find(a=>a.id===id);
		if (asset) (sources[key]??=[]).push({file:asset.file,assetId:id});
	}
	return { model,mode,prompt:intent.prompt??"",values:{...newValues(model,intent.shape),...replay(model,intent)},
		refs:mapReferences(model,sources),move:"auto",lens:"auto",route };
}
export function changeModel(before:Draft,model:Model,route=before.route):Draft {
	const aspect=before.model.fields.find(f=>f.role==="aspect");
	const shape=aspect ? before.values[aspect.name] as Shape|undefined : undefined;
	const values=newValues(model,shape);
	for (const field of model.fields) {
		if (!["duration","resolution","sound","negative","aspect"].includes(field.role)) continue;
		const old=before.model.fields.find(f=>f.role===field.role);
		const value=old && before.values[old.name];
		if (!old || old.type!==field.type || value==null || value==="") continue;
		if (field.options && !field.options.map(String).includes(String(value))) continue;
		if (field.min!==undefined && Number(value)<field.min || field.max!==undefined && Number(value)>field.max) continue;
		values[field.name]=value;
	}
	return {...before,route,model,values,refs:mapReferences(model,before.refs,before.model)};
}
