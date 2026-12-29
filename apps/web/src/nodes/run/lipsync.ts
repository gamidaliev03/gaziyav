// Lipsync node: a video (or a picture) + a sound → a video in Media. The Lipsync window's own server calls on files, not
// on a timeline clip: studioApi.preflight (the price, the cached result, what blocks) and studioApi.startLipsync with
// {video: Segment, audioFileId, model, fit, fresh, maxUsd}, as studio/client/actions.ts lipsync() sends them — but its
// result goes only into Media (that function lands it on the timeline, so it is not called from here).
//   params: model (a lipsync model id; "" = the one chosen in Settings), fit (LengthFit; "" = by the lengths)
// A picture is made a still clip first (the Photo-to-avatar conversion, convertForImport still:true, 15 s at most).
import { falChoice, unitPrice } from "@/fal/client";
import { falModel, price } from "@/fal/models";
import { convertForImport } from "@/media/convert";
import type { MediaAsset } from "@/media/types";
import { type Preflight, type Segment, studioApi, uploadOnce } from "@/studio/client/api";
import { FIT_TOLERANCE, type FitChoice, serverFit } from "@/studio/client/fit";
import { nextName } from "@/studio/client/editor-bridge";
import { getModel, LIPSYNC_TAIL_SECONDS, type LipsyncModel } from "@/studio/shared/models";
import type { BoardNode, NodeJob, NodeOutput } from "../model";
import { nodeLipModel } from "../params";
import type { NodeRunner, PriceQuote, RunCtl } from "../types";
import { aborted, activeIs, assetInProject, budgetOf, editor, followStudio, hasAsset, keyProblem, outputOf, secondsOf, soundFileId, str, studioFile, studioJobOrNull, studioMediaKey, studioResultToMedia, verifyRun } from "./common";
import { takeLipsyncSlot } from "./slot";

type ServerFit = ReturnType<typeof serverFit>;
const FITS: readonly string[] = ["loop", "speed", "pad", "pingpong", "freeze", "cut", "trim", "extend"];
/** The still clip a photo becomes (convert.ts STILL_SECONDS). */
const STILL_SECONDS = 15;

/** The node's Modal pick, or its default; an unknown saved pick is refused instead of replaced. */
export function lipModelOf(node: Pick<BoardNode, "params">): LipsyncModel {
	return nodeLipModel(node.params, falChoice("lipsync"));
}

/** How a sound and a video of different lengths are fitted: the node's pick, else as the Lipsync window proposes first. */
export function fitOf(node: Pick<BoardNode, "params">, sound: number | undefined, video: number | undefined, still: boolean): ServerFit {
	const picked = str(node.params.fit);
	if (FITS.includes(picked)) return serverFit(picked as FitChoice);
	if (still || !sound || !video) return "loop";
	// a longer sound: forward and back (no jump); a shorter one: the piece as long as the speech (the window's «trim»)
	return sound > video + FIT_TOLERANCE ? "pingpong" : "loop";
}

/** The list price of a lipsync of `seconds` of speech (the translator's formula: plus the tail after the last word). */
export function lipsyncListUsd(model: LipsyncModel, seconds: number): number {
	const m = falModel(model.id);
	if (!m) return 0;
	const bill = Math.min(m.maxSeconds ?? Number.POSITIVE_INFINITY, Math.max(1, seconds + LIPSYNC_TAIL_SECONDS));
	return price(m, bill, unitPrice(m));
}

const stills = new WeakMap<File, Promise<File>>();
/** A photo as the still clip a lipsync takes (once per photo). */
function stillOf(asset: MediaAsset, ctl: Pick<RunCtl, "signal" | "onStage">): Promise<File> {
	let p = stills.get(asset.file);
	if (!p) {
		ctl.onStage("Making the photo a clip", 0);
		p = convertForImport({ file: asset.file, kind: "video", still: true, signal: ctl.signal, onProgress: (v) => ctl.onStage("Making the photo a clip", v) }).then((blob) => new File([blob], `${asset.name.replace(/\.[^.]+$/, "")} · avatar.mp4`, { type: "video/mp4" }));
		stills.set(asset.file, p);
		p.catch(() => stills.delete(asset.file));
	}
	return p;
}

/** The face input as the Segment the server takes: a video's piece, or the photo's still clip. */
export async function faceSegment(face: NodeOutput, ctl: Pick<RunCtl, "signal" | "onStage" | "projectId">): Promise<{ video: Segment; seconds: number | undefined; still: boolean; asset: MediaAsset }> {
	const asset = await assetInProject(ctl.projectId, face.mediaId);
	if (face.type === "picture" || asset.type === "image") {
		const still = await stillOf(asset, ctl);
		const up = await uploadOnce(`node:still:${studioMediaKey(asset.file)}`, still, (p) => ctl.onStage("Sending the clip", p));
		return { video: { fileId: up.fileId, start: 0, length: null }, seconds: STILL_SECONDS, still: true, asset };
	}
	const up = await studioFile(asset, ctl);
	if (!up.hasVideo) throw new Error("The chosen clip has no video");
	return { video: { fileId: up.fileId, start: face.trim?.from ?? 0, length: face.trim?.length ?? null }, seconds: face.trim?.length ?? asset.duration, still: false, asset };
}

/** Lipsync of two Media inputs, result in Media. The heart of the Lipsync node and of the Dub node. */
export async function lipsyncFiles(o: { face: NodeOutput; sound: NodeOutput; model: LipsyncModel; fit?: string; ctl: RunCtl; name?: string; onDispatch?: () => void }): Promise<NodeOutput> {
	const { ctl } = o;
	const face = await faceSegment(o.face, ctl);
	aborted(ctl.signal);
	const sound = await soundFileId(o.sound, ctl);
	aborted(ctl.signal);
	const fit = fitOf({ params: { fit: o.fit } }, sound.seconds, face.seconds, face.still);
	// one of the panel's three lipsync slots, as a timeline lipsync takes (the node waits in the same queue). The key is
	// the run's own: two nodes with the same settings would otherwise share one slot key and slip past the limit.
	const release = await takeLipsyncSlot(ctl.sig, () => ctl.onStage("Waiting for a free slot"), ctl.signal);
	let done;
	try {
		verifyRun(ctl);
		ctl.onStage("Starting the lipsync", 0);
		const budget = budgetOf(ctl);
		o.onDispatch?.(); // after preparation, immediately before the paid request
		const job = await studioApi.startLipsync({ video: face.video, audioFileId: sound.fileId, model: o.model.id, fit, ...(ctl.again ? { fresh: true } : {}), ...(budget !== undefined ? { maxUsd: budget } : {}) });
		ctl.onJob?.({ api: "studio", id: job.id, startedAt: Date.now(), sig: ctl.sig, modelId: o.model.id });
		done = await followStudio(job, ctl, { title: "Lipsync", kind: "lipsync", typical: 60 });
	} finally {
		release();
	}
	return lipsyncResult(done.result, done.cost, ctl.projectId, o.name ?? `Lipsync · ${face.asset.name.replace(/\.[^.]+$/, "")}`, o.model.title, ctl.signal);
}

export async function lipsyncResult(result: unknown, cost: number | undefined, projectId: string, base: string, model?: string, signal?: AbortSignal): Promise<NodeOutput> {
	const r = result as { fileId?: string; name?: string; duration?: number; cached?: boolean } | undefined;
	if (!r?.fileId) throw new Error("The lipsync stopped");
	const name = activeIs(projectId) ? nextName(editor(), base, ".mp4") : `${base}.mp4`;
	const asset = await studioResultToMedia(r.fileId, name, "video/mp4", projectId, signal);
	return outputOf("video", asset, { ...(cost ? { costUsd: cost } : {}), ...(model ? { model } : {}), ...(r.duration ? { seconds: r.duration } : {}) });
}

export const lipsyncRunner: NodeRunner = {
	async price(node, inputs): Promise<PriceQuote> {
		let model: LipsyncModel;
		try {
			model = lipModelOf(node);
		} catch (error) {
			return { usd: 0, steps: 1, blocking: (error as Error).message };
		}
		const blocking = keyProblem(falModel(model.id) ?? { api: undefined });
		const face = inputs.face?.[0];
		const sound = inputs.sound?.[0];
		const seconds = secondsOf(sound);
		// both made and in Media: the pre-flight's own price (cached → free, a check that blocks says why)
		if (face?.mediaId && sound?.mediaId && hasAsset(face.mediaId) && hasAsset(sound.mediaId)) {
			try {
				const quiet = { signal: new AbortController().signal, onStage: () => {}, projectId: editor().project.getActiveOrNull()?.metadata.id ?? "" };
				const f = await faceSegment(face, quiet);
				const s = await soundFileId(sound, quiet);
				const pf: Preflight = await studioApi.preflight({ video: f.video, audioFileId: s.fileId, model: model.id, fit: fitOf(node, s.seconds, f.seconds, f.still) });
				const usd = pf.cached ? 0 : (pf.total ?? pf.usd ?? lipsyncListUsd(model, s.seconds));
				return { usd, steps: 1, ...(pf.cached && { cached: true }), ...(pf.estimated && { estimated: true }), ...((blocking ?? pf.blocking) && { blocking: blocking ?? pf.blocking }) };
			} catch {
				// the pre-flight could not be asked: the list price below
			}
		}
		// the sound is not made yet: priced on a guessed length (the voice's words read at the usual pace)
		return { usd: lipsyncListUsd(model, seconds ?? 8), steps: 1, ...(seconds === undefined && { estimated: true }), ...(blocking && { blocking }) };
	},
	run(node, inputs, ctl) {
		const face = inputs.face?.[0];
		const sound = inputs.sound?.[0];
		if (!face || !sound) throw new Error("Connect the inputs first");
		return lipsyncFiles({ face, sound, model: lipModelOf(node), fit: str(node.params.fit), ctl });
	},
	async reattach(node: BoardNode, job: NodeJob, ctl) {
		const s = await studioJobOrNull(job.id, ctl.signal);
		if (!s || s.status === "failed" || s.status === "cancelled") return null;
		const done = s.status === "running" ? await followStudio(s, ctl, { title: "Lipsync", kind: "lipsync", typical: 60 }) : s;
		return lipsyncResult(done.result, done.cost, ctl.projectId, "Lipsync", job.modelId ? getModel(job.modelId).title : lipModelOf(node).title, ctl.signal);
	},
};
