import { scopedStorageKey } from "@/demo/flag";
import { jobId } from "@/web/wave-api";
import { modes, type CreationMode } from "./intent";
import { modelPath, type Route } from "./models";
import type { MediaType } from "@/media/types";

export type Receipt = {
	route: Route; mode: CreationMode; model: string; kind: MediaType;
	id?: string; at: number; token: string;
};
export type Ticket = Receipt | (Omit<Receipt,"kind"> & {kind:"script";count:number});
export type Batch = { token:string; route:Route; jobs:Ticket[]; total:number };

// A refresh may recover existing predictions only. Keep credentials, prompts,
// reference URLs, file names and pending approvals out of browser storage.
export function pendingStore(project:string,scene:string,storage?:Storage) {
	const slot=scopedStorageKey("gz.shot."+JSON.stringify([project,scene]));
	const store=()=>storage??sessionStorage;
	const read=():Batch|undefined=>{
		try {
			const r:Batch=JSON.parse(store().getItem(slot)??"null");
			if (!r || !jobId(r.token) || !["direct","modal","wavespeed"].includes(r.route) ||
				!Number.isInteger(r.total) || r.total<1 || r.total>5 || !Array.isArray(r.jobs) ||
				!r.jobs.length || r.jobs.length>r.total) return;
			for(const j of r.jobs) {
				if (!j || !jobId(j.token) || j.id!==undefined && !jobId(j.id) ||
					j.route!==r.route || !Number.isFinite(j.at) || !Object.hasOwn(modes,j.mode) ||
					typeof j.model!=="string" || !modelPath(j.model) ||
					!["image","video","audio","script"].includes(j.kind)) return;
				if (j.kind==="script" && (r.route!=="direct" || r.total!==1 || !Number.isInteger(j.count) || j.count<2 || j.count>5)) return;
			}
			return r;
		} catch {}
	};
	return {
		read,
		write(r:Batch) {
			const prior=read();
			if (prior && prior.token!==r.token) return false;
			try { store().setItem(slot,JSON.stringify(r)); return true; } catch { return false; }
		},
		remove(r:Batch) {
			try { if(read()?.token===r.token) store().removeItem(slot); } catch {}
		},
	};
}
