import { openCutDirector } from "@/agent/director/open";

type Request = { project: string; brief: string; ids: string[] };
let pending: Request | null = null;

export function queuePlan(request: Request | null) {
	pending = request;
}

/** Hand off once, only after the matching editor subscribes. Never persist a prompt here. */
export function presentPlan(project: string) {
	if (pending?.project !== project) return;
	const { brief, ids } = pending;
	pending = null;
	openCutDirector(ids, brief);
}
