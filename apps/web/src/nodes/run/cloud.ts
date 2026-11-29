// Picture and Video nodes in «generate» mode: the AI image / AI video generators' own calls (src/cloud/client.ts) —
// pointModels for the list, quotePoint for the price on the button, pointUpload for each wired picture / clip / sound,
// usePoint.start for the run (it lands in the job list like the panel's), resultToMedia when it is done. A model's own
// schema settings go as `fields` (the server joins them over Gaziyav's words: cloud/server.ts wsRequest), so the node's
// form can be the panel's schema form.
//   params (params.ts): model (a model id of that kind; "" = the list's default), prompt (the words when nothing is
//           wired into «Prompt»), fields (the model's schema values, by its own names), aspect, duration, quality;
//           also read: generate_audio, negative_prompt, seed, mode (video: overrides the mode the wires give)
// The video mode follows the wires, as the panel's tabs: nothing → text; first frame → image; first + last → frames;
// references → reference; first frame + video → motion; video → edit; first frame + sound → avatar.
import { type Kind, type PointInput, type PointJob, type PointModel, pointModels, pointUpload, quotePoint, resultToMedia, usePoint } from "@/cloud/client";
import type { VideoMode } from "@/fal/video";
import { rowService } from "@/settings/jobs";
import { useServices } from "@/settings/services-store";
import type { BoardNode, NodeInputs, NodeJob, NodeOutput } from "../model";
import { type NodeService, nodeService, PARAM } from "../params";
import type { NodeRunner, PriceQuote, RunCtl } from "../types";
import { aborted, activeIs, assetOf, num, outputOf, secondsOf, str, toMedia } from "./common";

const VIDEO_MODES: readonly VideoMode[] = ["text", "image", "frames", "reference", "motion", "edit", "avatar", "extend"];

/** The video mode the wires ask for (the node's own pick wins); the same rule as the window's tab (params.ts). */
export function videoModeOf(node: Pick<BoardNode, "params">, inputs: NodeInputs): VideoMode {
	const picked = str(node.params.mode) as VideoMode;
	if (VIDEO_MODES.includes(picked)) return picked;
	const has = (p: string) => inputs[p] !== undefined;
	if (has("clip")) return has("start") ? "motion" : "edit";
	if (has("start") && has("sound")) return "avatar";
	if (has("start") && has("end")) return "frames";
	if (has("refs")) return "reference";
	if (has("start")) return "image";
	return "text";
}

const lists = new Map<string, { at: number; rows: Promise<PointModel[]> }>();
/** The service the job runs on now (the project's pick, else Settings'), as the page's services list says. */
const serviceNow = (kind: Kind): string => {
	const row = useServices.getState().state?.jobs?.find((r) => r.id === (kind === "image" ? "image" : "video"));
	return row ? rowService(row) : "";
};
/**
 * The list a panel shows for this kind and mode (kept a minute, per service: another service is another list); with
 * `service`, the list of that service — a node's own (the server's models(kind, mode, q, service)).
 */
export function modelsFor(kind: Kind, mode?: VideoMode, service?: NodeService): Promise<PointModel[]> {
	const key = `${kind}:${mode ?? ""}:${service ?? serviceNow(kind)}`;
	const hit = lists.get(key);
	if (hit && Date.now() - hit.at < 60_000) return hit.rows;
	const rows = service ? serviceModels(kind, mode, service) : pointModels(kind, mode);
	lists.set(key, { at: Date.now(), rows });
	rows.catch(() => lists.delete(key));
	return rows;
}

/** One service's models (a node's own service), as pointModels reads the job's. */
async function serviceModels(kind: Kind, mode: VideoMode | undefined, service: NodeService): Promise<PointModel[]> {
	const q = new URLSearchParams({ ...(mode ? { mode } : {}), service });
	const res = await fetch(`/api/cloud/models/${kind}?${q}`, { headers: { "X-Studio": "1" } });
	const data = (await res.json().catch(() => ({}))) as { models?: PointModel[]; error?: string };
	if (!res.ok) throw new Error(data.error || "The generator didn't answer. Check the internet connection.");
	return (data.models ?? []).filter((m) => m.kind === kind);
}

/**
 * The node's model: its pick while it is in the list of the job's service (Settings → Services, or the project's pick:
 * the server lists only that service's models), else the list's default — a node picked on another service follows the
 * service chosen now, as the panels do.
 */
async function modelOf(node: BoardNode, kind: Kind, mode?: VideoMode): Promise<string> {
	const picked = str(node.params.model);
	const rows = await modelsFor(kind, mode, nodeService(node.params));
	if (picked && rows.some((m) => m.id === picked)) return picked;
	const row = rows.find((m) => m.default) ?? rows[0];
	if (!row) throw new Error("There is no model for this here. Add a key in Settings → Services");
	return row.id;
}

/** The words: the wired text, else the node's own. undefined while a wired text is not made yet. */
function promptOf(node: BoardNode, inputs: NodeInputs): string | undefined {
	if (inputs.prompt) return inputs.prompt[0] ? (inputs.prompt[0].text ?? "") : undefined;
	return str(node.params.prompt);
}

/** Gaziyav's own words of a request (no files yet): what the node sets and what the model's form set. */
function baseInput(node: BoardNode, kind: Kind, model: string, prompt: string, mode?: VideoMode): PointInput {
	const p = node.params;
	// the window's names (params.ts: fields, aspect, duration) first, the older ones after
	const raw = p[PARAM.fields] ?? p.values;
	const values = raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length ? (raw as Record<string, unknown>) : undefined;
	const aspect = str(p[PARAM.aspect]) || str(p.aspect_ratio);
	const duration = num(p[PARAM.duration]) ?? num(p.duration_seconds);
	const own = nodeService(p);
	return {
		kind,
		model,
		// a node's own service: the server runs the model there, not on the job's service (cloud/server.ts serviceRoute)
		...(own ? ({ service: own } as Record<string, string>) : {}),
		prompt: prompt.trim(),
		...(mode ? { mode } : {}),
		...(aspect ? { aspect_ratio: aspect } : {}),
		...(duration ? { duration_seconds: duration } : {}),
		...(str(p[PARAM.quality]) ? { quality: str(p[PARAM.quality]) } : {}),
		...(typeof p.generate_audio === "boolean" ? { generate_audio: p.generate_audio } : {}),
		...(str(p.negative_prompt) ? { negative_prompt: str(p.negative_prompt) } : {}),
		...(num(p.seed) !== undefined ? { seed: num(p.seed) } : {}),
		...(values ? { fields: values } : {}),
	};
}

const count = (inputs: NodeInputs, ...ports: string[]) => ports.reduce((n, p) => n + (inputs[p]?.length || (inputs[p] ? 1 : 0)), 0);

/** Sends each wired file up (as the panel's form does) and puts the ids where Gaziyav's words have them. */
async function withFiles(input: PointInput, inputs: NodeInputs, ctl: Pick<RunCtl, "signal" | "onStage">): Promise<PointInput> {
	const send = async (o: NodeOutput, as: Kind) => {
		aborted(ctl.signal);
		const asset = assetOf(o.mediaId);
		return pointUpload(asset.file, as, as === "image" ? undefined : o.trim);
	};
	const out: PointInput = { ...input };
	ctl.onStage("Sending the files", 0);
	const ids = async (port: string, as: Kind) => Promise.all((inputs[port] ?? []).map((o) => send(o, as)));
	const start = await ids("start", "image");
	const end = await ids("end", "image");
	const refs = await ids("refs", "image");
	const clip = await ids("clip", "video");
	const sound = await ids("sound", "audio");
	if (input.kind === "image") {
		if (refs.length) out.image_asset_ids = refs.map((r) => r.id);
	} else {
		if (start.length) out.image_asset_ids = [start[0].id];
		if (end.length) out.end_image_asset_ids = [end[0].id];
		if (refs.length) out.reference_asset_ids = refs.map((r) => r.id);
		if (clip.length) {
			out.video_asset_ids = [clip[0].id];
			if (clip[0].seconds) out.reference_video_duration_seconds = Math.ceil(clip[0].seconds);
		}
		if (sound.length) {
			out.audio_asset_ids = [sound[0].id];
			if (sound[0].seconds) out.reference_audio_duration_seconds = Math.ceil(sound[0].seconds);
		}
	}
	return out;
}

/** A finished generation into Media of the press's project (resultToMedia imports into the open one: used only then). */
async function cloudResult(job: PointJob, projectId: string, type: "picture" | "video"): Promise<NodeOutput> {
	let asset;
	if (activeIs(projectId)) asset = await resultToMedia(job);
	else {
		const f = job.files[0];
		if (!f) throw new Error("This result has no file.");
		const res = await fetch(`/api/cloud/file/${job.id}/0`, { headers: { "X-Studio": "1" } });
		if (!res.ok) throw new Error("The result is no longer on this Mac. Generate it again.");
		const blob = await res.blob();
		asset = await toMedia(new File([blob], f.name, { type: blob.type }), projectId);
	}
	// the own card is paid by its time: no per-result price on the canvas either (WISHES: «цены — это платный API»)
	const own = String(job.model ?? "").startsWith("own/");
	return outputOf(type, asset, { ...(job.cost && !own ? { costUsd: job.cost } : {}), model: job.title || job.model });
}

/** Follows a generation through the panel's store (its poll), with the node's Stop. */
async function followCloud(id: string, ctl: Pick<RunCtl, "signal" | "onStage">): Promise<PointJob> {
	const store = usePoint.getState;
	const stop = () => void store().cancel(id).catch(() => {});
	ctl.signal.addEventListener("abort", stop, { once: true });
	try {
		for (;;) {
			await new Promise((r) => setTimeout(r, 1500));
			aborted(ctl.signal);
			await store().poll();
			const job = store().jobs.find((j) => j.id === id);
			if (!job) throw new Error("Lost track of the generation. Generate it again.");
			if (job.state === "succeeded") return job;
			if (job.state === "failed") throw new Error(job.error || "The generation failed");
			// the own card's start (a queued job with its start percent): the node shows the card's start ring, as the panel's card
		const ownStart = job.state === "queued" && typeof job.startPct === "number" ? job.startPct : undefined;
		ctl.onStage(job.stage || (job.state === "queued" ? "Queued" : "Generating"), job.state === "queued" ? (job.startPct ?? 0) / 100 : Math.max(0, Math.min(1, (job.progress ?? 0) / 100)), { ownStart });
		}
	} finally {
		ctl.signal.removeEventListener("abort", stop);
	}
}

function cloudRunner(type: "picture" | "video"): NodeRunner {
	const kind: Kind = type === "picture" ? "image" : "video";
	return {
		async price(node, inputs): Promise<PriceQuote> {
			const prompt = promptOf(node, inputs);
			const mode = kind === "video" ? videoModeOf(node, inputs) : undefined;
			const model = await modelOf(node, kind, mode);
			const pictures = count(inputs, "start", "refs");
			const clip = inputs.clip ? (secondsOf(inputs.clip[0]) ?? 5) : undefined;
			const sound = inputs.sound ? (secondsOf(inputs.sound[0]) ?? 5) : undefined;
			const unmade = Object.values(inputs).some((list) => !list.length);
			const q = await quotePoint({
				...baseInput(node, kind, model, prompt ?? "", mode),
				...(pictures ? { reference_count: pictures } : {}),
				...(clip !== undefined ? { reference_video_duration_seconds: Math.ceil(clip) } : {}),
				...(sound !== undefined ? { reference_audio_duration_seconds: Math.ceil(sound) } : {}),
			});
			const blocking = prompt !== undefined && !prompt.trim() && !pictures && clip === undefined ? (kind === "image" ? "Describe what to generate." : "Describe what happens in the shot.") : undefined;
			// the own card is paid by its time, never a price on the canvas (the owner, 29.11)
			const own = String(model).startsWith("own/");
			return { usd: own ? 0 : q.cost, steps: 1, ...(!own && (!q.exact || unmade || prompt === undefined) && { estimated: true }), ...(blocking && { blocking }) };
		},
		async run(node, inputs, ctl) {
			const mode = kind === "video" ? videoModeOf(node, inputs) : undefined;
			const model = await modelOf(node, kind, mode);
			const input = await withFiles(baseInput(node, kind, model, promptOf(node, inputs) ?? "", mode), inputs, ctl);
			aborted(ctl.signal);
			ctl.onStage("Starting", 0);
			// once: the same request pressed again joins the job that runs it (never paid twice); again: a new take on purpose
			const job = await usePoint.getState().start(input, { once: true, ...(ctl.again ? { again: true } : {}) });
			ctl.onJob?.({ api: "cloud", id: job.id, startedAt: Date.now(), sig: ctl.sig });
			const done = await followCloud(job.id, ctl);
			ctl.onStage("Into Media", 1);
			return cloudResult(done, ctl.projectId, type);
		},
		async reattach(_node: BoardNode, job: NodeJob, ctl) {
			if (!job.id) return null;
			// the panel's store keeps its generations between launches; the server restores a finished one from disk
			let known = usePoint.getState().jobs.find((j) => j.id === job.id);
			if (!known) {
				const res = await fetch(`/api/cloud/job/${job.id}`, { headers: { "X-Studio": "1" } }).catch(() => null);
				const v = res?.ok ? ((await res.json().catch(() => null)) as Omit<PointJob, "prompt" | "at"> | null) : null;
				if (!v) return null;
				known = { ...v, prompt: "", at: job.startedAt, projectId: ctl.projectId };
				usePoint.setState((s) => ({ jobs: [known as PointJob, ...s.jobs].slice(0, 40) }));
			}
			if (known.state === "failed") return null;
			const done = known.state === "succeeded" ? known : await followCloud(known.id, ctl);
			return cloudResult(done, ctl.projectId, type);
		},
	};
}

export const pictureGenerateRunner = cloudRunner("picture");
export const videoGenerateRunner = cloudRunner("video");

/** For the window's form: the models a node of this kind lists now (the panel's list, cheapest first). */
export const nodeModels = (node: Pick<BoardNode, "kind" | "params">, inputs: NodeInputs): Promise<PointModel[]> =>
	node.kind === "picture" ? modelsFor("image", undefined, nodeService(node.params)) : modelsFor("video", videoModeOf(node, inputs), nodeService(node.params));
