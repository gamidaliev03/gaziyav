// Lipsync node: a video (or a picture) + a sound → a video in Media. The Lipsync window's own server calls on files, not
// on a timeline clip: studioApi.preflight (the price, the cached result, what blocks) and studioApi.startLipsync with
// {video: Segment, audioFileId, model, fit, fresh, maxUsd}, as studio/client/actions.ts lipsync() sends them — but its
// result goes only into Media (that function lands it on the timeline, so it is not called from here).
//   params: model (a lipsync model id; "" = the one chosen in Settings), fit (LengthFit; "" = by the lengths)
// A picture is made a still clip first (the Photo-to-avatar conversion, convertForImport still:true, 15 s at most).
import { falChoice, keysOf, unitPrice, useFal } from "@/fal/client";
import { apiOf, byPrice, comparable, falModel, modelsFor, price } from "@/fal/models";
import { convertForImport } from "@/media/convert";
import type { MediaAsset } from "@/media/types";
import { type Preflight, type Segment, studioApi, uploadOnce } from "@/studio/client/api";
import { FIT_TOLERANCE, type FitChoice, serverFit } from "@/studio/client/fit";
import { takeSlot } from "@/studio/client/actions";
import { nextName } from "@/studio/client/editor-bridge";
import { getModel, LIPSYNC_TAIL_SECONDS, type LipsyncModel } from "@/studio/shared/models";
import type { BoardNode, NodeJob, NodeOutput } from "../model";
import { nodeService } from "../params";
import type { NodeRunner, PriceQuote, RunCtl } from "../types";
import { aborted, activeIs, assetOf, budgetOf, editor, followStudio, hasAsset, keyProblem, outputOf, secondsOf, soundFileId, str, studioFile, studioJobOrNull, toMedia } from "./common";

type ServerFit = ReturnType<typeof serverFit>;
const FITS: readonly string[] = ["loop", "speed", "pad", "pingpong", "freeze", "cut", "trim", "extend"];
/** The still clip a photo becomes (convert.ts STILL_SECONDS). */
const STILL_SECONDS = 15;

/**
 * The lipsync model: the node's own pick when it is a lipsync model of the service chosen for Lipsync (Settings →
 * Services, or the project's pick), else the one chosen there.
 */
export function lipModelOf(node: Pick<BoardNode, "params">): LipsyncModel {
	const picked = str(node.params.model);
	const chosen = falChoice("lipsync");
	const m = picked ? falModel(picked) : undefined;
	// the node's own service (marked on the node) over the job's: its pick when it is of that service, else its cheapest
	const own = nodeService(node.params);
	const service = own ?? String(apiOf(chosen));
	if (m?.task === "lipsync" && String(apiOf(m)) === service) return getModel(picked);
	if (!own) return getModel(chosen.id);
	const cheapest = byPrice(
		modelsFor("lipsync", keysOf(useFal.getState().status)).filter((x) => String(apiOf(x)) === own),
		(x) => comparable(x, unitPrice(x)),
	)[0];
	return getModel(cheapest?.id ?? chosen.id);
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

const stills = new Map<string, Promise<File>>();
/** A photo as the still clip a lipsync takes (once per photo). */
function stillOf(asset: MediaAsset, ctl: Pick<RunCtl, "signal" | "onStage">): Promise<File> {
	let p = stills.get(asset.id);
	if (!p) {
		ctl.onStage("Making the photo a clip", 0);
		p = convertForImport({ file: asset.file, kind: "video", still: true, signal: ctl.signal, onProgress: (v) => ctl.onStage("Making the photo a clip", v) }).then((blob) => new File([blob], `${asset.name.replace(/\.[^.]+$/, "")} · avatar.mp4`, { type: "video/mp4" }));
		stills.set(asset.id, p);
		p.catch(() => stills.delete(asset.id));
	}
	return p;
}

/** The face input as the Segment the server takes: a video's piece, or the photo's still clip. */
export async function faceSegment(face: NodeOutput, ctl: Pick<RunCtl, "signal" | "onStage">): Promise<{ video: Segment; seconds: number | undefined; still: boolean; asset: MediaAsset }> {
	const asset = assetOf(face.mediaId);
	if (face.type === "picture" || asset.type === "image") {
		const still = await stillOf(asset, ctl);
		const up = await uploadOnce(`still:${asset.id}`, still, (p) => ctl.onStage("Sending the clip", p));
		return { video: { fileId: up.fileId, start: 0, length: null }, seconds: STILL_SECONDS, still: true, asset };
	}
	const up = await studioFile(asset, ctl);
	if (!up.hasVideo) throw new Error("The chosen clip has no video");
	return { video: { fileId: up.fileId, start: face.trim?.from ?? 0, length: face.trim?.length ?? null }, seconds: face.trim?.length ?? asset.duration, still: false, asset };
}

/** Lipsync of two Media inputs, result in Media. The heart of the Lipsync node and of the Dub node. */
export async function lipsyncFiles(o: { face: NodeOutput; sound: NodeOutput; model: LipsyncModel; fit?: string; ctl: RunCtl; name?: string }): Promise<NodeOutput> {
	const { ctl } = o;
	const face = await faceSegment(o.face, ctl);
	aborted(ctl.signal);
	const sound = await soundFileId(o.sound, ctl);
	aborted(ctl.signal);
	const fit = fitOf({ params: { fit: o.fit } }, sound.seconds, face.seconds, face.still);
	// one of the panel's three lipsync slots, as a timeline lipsync takes (the node waits in the same queue)
	const release = await takeSlot(`node:${ctl.sig}`, () => ctl.onStage("Waiting for a free slot"), ctl.signal);
	let done;
	try {
		aborted(ctl.signal);
		ctl.onStage("Starting the lipsync", 0);
		const budget = budgetOf(ctl);
		const job = await studioApi.startLipsync({ video: face.video, audioFileId: sound.fileId, model: o.model.id, fit, ...(ctl.again ? { fresh: true } : {}), ...(budget !== undefined ? { maxUsd: budget } : {}) });
		ctl.onJob?.({ api: "studio", id: job.id, startedAt: Date.now(), sig: ctl.sig });
		done = await followStudio(job, ctl, { title: "Lipsync", kind: "lipsync", typical: 60 });
	} finally {
		release();
	}
	return lipsyncResult(done.result, done.cost, ctl.projectId, o.name ?? `Lipsync · ${face.asset.name.replace(/\.[^.]+$/, "")}`, o.model.title);
}

export async function lipsyncResult(result: unknown, cost: number | undefined, projectId: string, base: string, model?: string): Promise<NodeOutput> {
	const r = result as { fileId?: string; name?: string; duration?: number; cached?: boolean } | undefined;
	if (!r?.fileId) throw new Error("The lipsync stopped");
	const name = activeIs(projectId) ? nextName(editor(), base, ".mp4") : `${base}.mp4`;
	const file = await studioApi.fetchFile(r.fileId, name, "video/mp4");
	const asset = await toMedia(file, projectId);
	return outputOf("video", asset, { ...(cost ? { costUsd: cost } : {}), ...(model ? { model } : {}), ...(r.duration ? { seconds: r.duration } : {}) });
}

export const lipsyncRunner: NodeRunner = {
	async price(node, inputs): Promise<PriceQuote> {
		const model = lipModelOf(node);
		const blocking = keyProblem(falModel(model.id) ?? { api: undefined });
		const face = inputs.face?.[0];
		const sound = inputs.sound?.[0];
		const seconds = secondsOf(sound);
		// both made and in Media: the pre-flight's own price (cached → free, a check that blocks says why)
		if (face?.mediaId && sound?.mediaId && hasAsset(face.mediaId) && hasAsset(sound.mediaId)) {
			try {
				const quiet = { signal: new AbortController().signal, onStage: () => {} };
				const f = await faceSegment(face, quiet);
				const s = await soundFileId(sound, quiet);
				const pf: Preflight = await studioApi.preflight({ video: f.video, audioFileId: s.fileId, model: model.id, fit: fitOf(node, s.seconds, f.seconds, f.still) });
				const usd = pf.cached || String(model.id).startsWith("own/") ? 0 : (pf.total ?? pf.usd ?? lipsyncListUsd(model, s.seconds));
				return { usd, steps: 1, ...(pf.cached && { cached: true }), ...(pf.estimated && { estimated: true }), ...((blocking ?? pf.blocking) && { blocking: blocking ?? pf.blocking }) };
			} catch {
				// the pre-flight could not be asked: the list price below
			}
		}
		// the sound is not made yet: priced on a guessed length (the voice's words read at the usual pace)
		// the own card: no price (paid by its time)
		if (String(model.id).startsWith("own/")) return { usd: 0, steps: 1, ...(blocking && { blocking }) };
		return { usd: lipsyncListUsd(model, seconds ?? 8), steps: 1, ...(seconds === undefined && { estimated: true }), ...(blocking && { blocking }) };
	},
	run(node, inputs, ctl) {
		const face = inputs.face?.[0];
		const sound = inputs.sound?.[0];
		if (!face || !sound) throw new Error("Connect the inputs first");
		return lipsyncFiles({ face, sound, model: lipModelOf(node), fit: str(node.params.fit), ctl });
	},
	async reattach(node: BoardNode, job: NodeJob, ctl) {
		const s = await studioJobOrNull(job.id);
		if (!s || s.status === "failed" || s.status === "cancelled") return null;
		const done = s.status === "running" ? await followStudio(s, ctl, { title: "Lipsync", kind: "lipsync", typical: 60 }) : s;
		return lipsyncResult(done.result, done.cost, ctl.projectId, "Lipsync", lipModelOf(node).title);
	},
};
