// Picture and Video nodes in «generate» mode use the AI generators' public cloud contract and current catalog:
// pointModels, quotePoint, pointUpload and usePoint.start. The server runs the typed request on the selected service; the node keeps
// its job id for cancel/reattach and imports the finished file into the project that started it.
//   params (params.ts): model (a model id of that kind; "" = the list's default), prompt (the words when nothing is
//           wired into «Prompt»), fields (the model's schema values, by its own names), aspect, duration, quality;
//           also read: generate_audio, negative_prompt, seed, mode (video: overrides the mode the wires give)
// The video mode follows the wires, as the panel's tabs: nothing → text; first frame → image; first + last → frames;
// references → reference; first frame + video → motion; video → edit; first frame + sound → avatar.
import { activePointBackend, type Kind, type PointInput, type PointJob, type PointModel, pointModels, pointUpload, quotePoint, readPointJob, resultToMedia, usePoint } from "@/cloud/client";
import { approveSpend } from "@/cloud/spend";
import type { GenerationBackend } from "@/ai/generation-backend";
import type { VideoMode } from "@/fal/video";
import type { StepCtl } from "../engine";
import { outputKey, type BoardNode, type NodeInputs, type NodeJob, type NodeOutput } from "../model";
import { generationFilePorts, generationInput, generationTextProblem, imageReferenceProblem, modelInMode } from "../generation";
import { unsupportedNodeModel, videoModeForPorts } from "../params";
import { onCancel, type NodeRunner, type PriceQuote, type RunCtl } from "../types";
import { aborted, assetInProject, budgetOf, editor, outputOf, secondsOf, str, verifyRun } from "./common";
import { forgetFinishedCanvasVariant, pendingCanvasVariant, withCanvasVariant } from "./cloud-variant";

export { generationFilePorts, generationInput, modelInMode };

/** The video mode the wires ask for (the node's own pick wins); the same rule as the window's tab (params.ts). */
export function videoModeOf(node: Pick<BoardNode, "params">, inputs: NodeInputs): VideoMode {
	return videoModeForPorts(node.params.mode, Object.keys(inputs));
}

const lists = new Map<string, { at: number; rows: Promise<PointModel[]> }>();

/** The selected service's list for this kind and video mode, kept for a minute. */
export function modelsFor(kind: Kind, mode?: VideoMode, backend = activePointBackend()): Promise<PointModel[]> {
	const key = `${backend}:${kind}:${mode ?? ""}`;
	const hit = lists.get(key);
	if (hit && Date.now() - hit.at < 60_000) return hit.rows;
	const rows = pointModels(kind, mode, backend);
	lists.set(key, { at: Date.now(), rows });
	rows.catch(() => lists.delete(key));
	return rows;
}

/** An absent pick uses the catalog default; an unsupported saved pick is never replaced silently. */
async function modelOf(node: BoardNode, kind: Kind, mode: VideoMode | undefined, backend: GenerationBackend): Promise<PointModel> {
	const picked = str(node.params.model);
	const rows = await modelsFor(kind, mode, backend);
	if (picked) {
		const valid = modelInMode(picked, kind, mode, rows);
		const row = rows.find((m) => m.id === valid);
		if (!row) throw new Error(unsupportedNodeModel(picked));
		return row;
	}
	const row = rows.find((m) => m.default) ?? rows[0];
	if (!row) throw new Error(`There is no ${backend === "wavespeed" ? "WaveSpeed" : "Modal"} model for ${kind === "image" ? "this picture" : `this ${mode ?? "video"} mode`}.`);
	return row;
}

/** The words: the wired text, else the node's own. undefined while a wired text is not made yet. */
function promptOf(node: BoardNode, inputs: NodeInputs): string | undefined {
	if (inputs.prompt) return inputs.prompt[0] ? (inputs.prompt[0].text ?? "") : undefined;
	return str(node.params.prompt);
}

const count = (inputs: NodeInputs, ...ports: string[]) => ports.reduce((n, p) => n + (inputs[p]?.length || (inputs[p] ? 1 : 0)), 0);
const portraitCanvas = () => {
	const size = editor().project.getActiveOrNull()?.settings.canvasSize;
	return !size || size.height >= size.width;
};
const variantSource = (node: BoardNode, projectId: string) => ({ projectId, nodeId: node.id, previousOutput: outputKey(node.output) });

/** Sends each wired file up (as the panel's form does) and puts the ids where Gaziyav's words have them. */
async function withFiles(input: PointInput, inputs: NodeInputs, ctl: Pick<RunCtl, "signal" | "onStage" | "projectId">): Promise<PointInput> {
	const send = async (o: NodeOutput, as: Kind) => {
		aborted(ctl.signal);
		const asset = await assetInProject(ctl.projectId, o.mediaId);
		aborted(ctl.signal);
		return pointUpload(asset.file, as, as === "image" ? undefined : o.trim, ctl.signal);
	};
	const out: PointInput = { ...input };
	const wanted = new Set(generationFilePorts(input.kind, input.mode));
	if (!wanted.size) return out;
	ctl.onStage("Sending the files", 0);
	const ids = async (port: string, as: Kind) => (wanted.has(port) ? Promise.all((inputs[port] ?? []).map((o) => send(o, as))) : []);
	const start = await ids("start", "image");
	const end = await ids("end", "image");
	const refs = await ids("refs", "image");
	const clip = await ids("clip", "video");
	const sound = await ids("sound", "audio");
	if (input.kind === "image") {
		if (refs.length) out.image_asset_ids = refs.map((r) => r.id);
	} else {
		if (start.length && input.mode !== "reference") out.image_asset_ids = [start[0].id];
		if (end.length) out.end_image_asset_ids = [end[0].id];
		const references = input.mode === "reference" ? [...start, ...refs] : refs;
		if (references.length) out.reference_asset_ids = references.map((r) => r.id);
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

const FOREIGN_RECEIPT = "This generation belongs to another project. Open its original project to recover it.";

/** Legacy receipts without an owner still use their saved node, but an explicit different owner
 *  must never be polled, retried, cancelled or imported by an old project copy. */
function requireReceiptOwner(job: Pick<PointJob, "projectId"> | undefined, projectId: string): void {
	if (job?.projectId && job.projectId !== projectId) throw new Error(FOREIGN_RECEIPT);
}

/** A finished generation into Media of the press's project. */
async function cloudResult(job: PointJob, projectId: string, type: "picture" | "video"): Promise<NodeOutput> {
	requireReceiptOwner(job, projectId);
	requireReceiptOwner(usePoint.getState().jobs.find((current) => current.id === job.id), projectId);
	const asset = await resultToMedia({ ...job, projectId });
	return outputOf(type, asset, { ...(job.cost ? { costUsd: job.cost } : {}), model: job.title || job.model });
}

/** Follows a generation through the panel's store (its poll), with the node's Stop. */
async function followCloud(id: string, ctl: Pick<RunCtl, "signal" | "onStage" | "projectId">): Promise<PointJob> {
	const store = usePoint.getState;
	const current = () => store().jobs.find((job) => job.id === id);
	requireReceiptOwner(current(), ctl.projectId);
	const { promise: stopped, reject } = Promise.withResolvers<never>();
	const stop = () => {
		try {
			requireReceiptOwner(current(), ctl.projectId);
			void store().cancel(id).catch(() => {});
			reject(new DOMException("Cancelled", "AbortError"));
		} catch (error) { reject(error); }
	};
	const offCancel = onCancel(ctl.signal, stop);
	// The poll swallows a network error and writes it on the job; its state stays «running», so a node that only
	// watches the state would wait for ever. A few errors in a row end the wait with the error the poll gave.
	const follow = async () => {
		let errors = 0;
		for (;;) {
			aborted(ctl.signal);
			requireReceiptOwner(current(), ctl.projectId);
			await store().poll(id);
			aborted(ctl.signal);
			const job = current();
			if (!job) throw new Error("The previous job could not be verified. Retry follows the same job.");
			requireReceiptOwner(job, ctl.projectId);
			if (job.state === "succeeded") return job;
			if (job.state === "failed") throw new Error(job.error || "The generation failed");
			if (job.error) {
				errors++;
				if (errors >= 3) throw new Error(job.error);
			} else errors = 0;
			ctl.onStage(job.stage || (job.state === "queued" ? "Queued" : "Generating"), Math.max(0, Math.min(1, ((job.state === "queued" ? (job.startPct ?? job.progress) : job.progress) ?? 0) / 100)));
			await new Promise((resolve) => setTimeout(resolve, 1500));
		}
	};
	try {
		return await Promise.race([follow(), stopped]);
	} finally {
		offCancel();
	}
}

function cloudRunner(type: "picture" | "video"): NodeRunner {
	const kind: Kind = type === "picture" ? "image" : "video";
	const changedPrice = "The updated price exceeds the remaining canvas budget. Check the price and run again.";
	const changedAccount = "The generation account changed. Check the price and run again.";
	return {
		async price(node, inputs, options): Promise<PriceQuote> {
			const projectId = editor().project.getActiveOrNull()?.metadata.id;
			if (options?.again && projectId && pendingCanvasVariant(variantSource(node, projectId))) return { usd: 0, steps: 1, cached: true, recovering: true };
			const prompt = promptOf(node, inputs);
			const portrait = portraitCanvas();
			const mode = kind === "video" ? videoModeOf(node, inputs) : undefined;
			const backend = activePointBackend();
			let model: PointModel;
			try {
				model = await modelOf(node, kind, mode, backend);
			} catch (error) {
				return { usd: 0, steps: 1, blocking: (error as Error).message };
			}
			const wanted = new Set(generationFilePorts(kind, mode));
			const pictures = count(inputs, ...["start", "refs"].filter((port) => wanted.has(port)));
			const blocking = (prompt === undefined ? undefined : generationTextProblem(prompt, kind, model))
				?? (kind === "image" ? imageReferenceProblem(model.id, pictures, model) : undefined);
			if (blocking) return { usd: 0, steps: 1, blocking };
			const clip = wanted.has("clip") && inputs.clip ? (secondsOf(inputs.clip[0]) ?? 5) : undefined;
			const sound = wanted.has("sound") && inputs.sound ? (secondsOf(inputs.sound[0]) ?? 5) : undefined;
			const unmade = Object.entries(inputs).some(([port, list]) => (port === "prompt" || wanted.has(port)) && !list.length);
			const lastField = model.fields?.find((field) => field.role === "lastImage");
			const q = await quotePoint({
				...generationInput(node, kind, model.id, prompt ?? "…", mode, portrait, model),
				backend,
				...(pictures ? { reference_count: pictures } : {}),
				...(clip !== undefined ? { reference_video_duration_seconds: Math.ceil(clip) } : {}),
				...(sound !== undefined ? { reference_audio_duration_seconds: Math.ceil(sound) } : {}),
				...(lastField && wanted.has("end") && inputs.end ? { media_counts: { [lastField.name]: 1 } } : {}),
			}, true);
			const usd = Math.ceil(q.cost * 1e4 - 1e-9) / 1e4;
			return { usd, account: q.account, steps: 1, ...((!q.exact || unmade || prompt === undefined) && { estimated: true }) };
		},
		async run(node, inputs, ctl) {
			const source = variantSource(node, ctl.projectId);
			const { budgetAccount, quotedUsd } = ctl as StepCtl;
			const prepare = async () => {
				const mode = kind === "video" ? videoModeOf(node, inputs) : undefined;
				const portrait = portraitCanvas();
				const sceneId = editor().scenes.getActiveSceneOrNull()?.id;
				const backend = activePointBackend();
				let allowed = budgetOf(ctl);
				let account = budgetAccount;
				if (backend === "modal") {
					if (!budgetAccount || quotedUsd === undefined) throw new Error("The generation price is unavailable.");
					allowed = Math.min(allowed ?? Number.POSITIVE_INFINITY, quotedUsd);
				}
				const model = await modelOf(node, kind, mode, backend);
				const prompt = promptOf(node, inputs) ?? "";
				const blocking = generationTextProblem(prompt, kind, model) ?? (kind === "image" ? imageReferenceProblem(model.id, count(inputs, "refs"), model) : undefined);
				if (blocking) throw new Error(blocking);
				const input = await withFiles({ ...generationInput(node, kind, model.id, prompt, mode, portrait, model), backend }, inputs, ctl);
				if (backend === "wavespeed") {
					const exact = await quotePoint(input, true, ctl.signal);
					verifyRun(ctl);
					if (!exact.account || !exact.exact) throw new Error("The generation price is unavailable.");
					if (budgetAccount && exact.account !== budgetAccount) throw new Error(changedAccount);
					account = exact.account;
					if (allowed !== undefined && exact.cost > allowed + 1e-9) {
						throw new Error(changedPrice);
					}
					if (allowed === undefined) {
						const consent = await approveSpend(`WaveSpeed · ${model.title}`, exact.cost, prompt, true, { scope: { backend, account } });
						if (!consent) throw new DOMException("Cancelled", "AbortError");
						allowed = consent.usd ?? exact.cost;
					}
				}
				verifyRun(ctl);
				return { input, sceneId, allowed, account };
			};
			const submit = (input: PointInput, sceneId?: string, allowed?: number, take?: string, resuming = false, account?: string) => {
				verifyRun(ctl);
				ctl.onStage(resuming ? "Picking up" : "Starting", 0);
				const modalApproval = !resuming && input.backend === "modal";
				return usePoint.getState().start(input, {
					projectId: ctl.projectId, sceneId, once: true, allowed, take, signal: ctl.signal,
					onStoppedBeforeReceipt: (jobId, prevented) => {
						if (jobId) ctl.onJob?.({ api: "cloud", id: jobId, startedAt: Date.now(), sig: ctl.sig });
						else if (prevented && take && !resuming) forgetFinishedCanvasVariant(source, take);
					},
					...(resuming ? { retry: true, resumeOnly: true } : { again: !!take, retryStopped: !take }),
					...(modalApproval && {
						confirmModal: true,
						approvalAccount: account,
						checkModalApproval: async () => {
							// An approval reply means that this submission did not start a purchase.
							if (take) forgetFinishedCanvasVariant(source, take);
							throw new Error(changedPrice);
						},
					}),
					...(!resuming && input.backend === "wavespeed" && { approvalAccount: account }),
				});
			};
			const job = ctl.again
				? await withCanvasVariant(source, prepare, (request, resuming, allowed, account) => submit(request.input, request.sceneId, allowed, request.take, resuming, account))
				: await prepare().then(({ input, sceneId, allowed, account }) => submit(input, sceneId, allowed, undefined, false, account));
			requireReceiptOwner(job, ctl.projectId);
			ctl.onJob?.({ api: "cloud", id: job.id, startedAt: Date.now(), sig: ctl.sig });
			const done = await followCloud(job.id, ctl);
			ctl.onStage("Importing the result into Media…", 0.97);
			return cloudResult(done, ctl.projectId, type);
		},
		async reattach(node: BoardNode, job: NodeJob, ctl) {
			if (!job.id) return null;
			// the panel's store keeps its generations between launches; the server restores a finished one from disk
			let known = usePoint.getState().jobs.find((j) => j.id === job.id);
			requireReceiptOwner(known, ctl.projectId);
			if (!known) {
				const v = await readPointJob(job.id, AbortSignal.any([ctl.signal, AbortSignal.timeout(12_000)]));
				if (v.id !== job.id) throw new Error("The previous job could not be verified. Retry follows the same job.");
				requireReceiptOwner(v, ctl.projectId);
				// A local receipt could have appeared while the cold read was pending. Never
				// replace its known owner with the open copy's id, even if the read is ownerless.
				known = usePoint.getState().jobs.find((item) => item.id === job.id);
				requireReceiptOwner(known, ctl.projectId);
				if (!known) {
					known = { ...v, prompt: "", at: job.startedAt, projectId: ctl.projectId };
					usePoint.setState((s) => ({ jobs: [known as PointJob, ...s.jobs.filter((item) => item.id !== job.id)] }));
				}
			}
			aborted(ctl.signal);
			if (known.state === "queued" || known.state === "running") {
				await usePoint.getState().poll(known.id);
				known = usePoint.getState().jobs.find((item) => item.id === job.id) ?? known;
				requireReceiptOwner(known, ctl.projectId);
			}
			// Stop may have happened while the first status read was in flight.
			// Do not retry or import a late result until the user presses Retry.
			aborted(ctl.signal);
			if (known.state === "failed" && known.canResume) {
				if (!known.input) throw new Error("The previous job is saved, but its inputs are missing. Check the provider's history.");
				known = await usePoint.getState().retry(known.id, true, ctl.signal);
				if (known.id !== job.id) throw new Error("The previous job could not be verified. Retry follows the same job.");
				requireReceiptOwner(known, ctl.projectId);
				aborted(ctl.signal);
			}
			if (known.state === "failed") {
				if (!known.backend || /no longer known|interrupted|saved generation is missing/i.test(known.error ?? "")) {
					throw new Error(known.error ?? "The previous job could not be verified. Retry follows the same job.");
				}
					if (known.take && known.canResume === false) forgetFinishedCanvasVariant(variantSource(node, ctl.projectId), known.take);
				return null;
			}
			const done = known.state === "succeeded" ? known : await followCloud(known.id, ctl);
			ctl.onStage("Importing the result into Media…", 0.97);
			return cloudResult(done, ctl.projectId, type);
		},
	};
}

export const pictureGenerateRunner = cloudRunner("picture");
export const videoGenerateRunner = cloudRunner("video");

/** For the window's form: the current service's models for this node. */
export const nodeModels = (node: Pick<BoardNode, "kind" | "params">, inputs: NodeInputs): Promise<PointModel[]> =>
	node.kind === "picture" ? modelsFor("image") : modelsFor("video", videoModeOf(node, inputs));
