// Modal lipsync: upload the prepared video and speech, then send their handles as direct `{video, audio}` inputs.
import { type Answer, provider } from "@/ai/provider";
import { quoteModalReservation } from "@/modal/provider";
import { acceptedModalLipsync, type AcceptedModalLipsync } from "@/modal/lipsync-recovery";
import { modalBaseId, modalRawModel } from "@/modal/models";
import { StudioError } from "@/studio/server/errors";
import { probe } from "@/studio/server/media";
import type { VolcengineOptions } from "../kie/catalog";
import { falModel, type FalModel, price } from "./models";
import { modelFor, type RunOptions } from "./server";
import type { LipOptions } from "./wire";
import { wsLipsyncInput } from "@/wavespeed/catalog";
import { PAID_SYNC_2, paidSyncSeconds } from "@/wavespeed/paid-speech";
import { requireWavespeedPrice, uploadToWavespeed, wavespeedAccountMark, wavespeedHasAttempt, wavespeedPrice } from "@/wavespeed/server";

export function lipsyncModel(id?: string): FalModel {
	const model = id ? falModel(id) : modelFor("lipsync");
	if (!model || model.task !== "lipsync" || (model.api !== "modal" && model.api !== "wavespeed")) {
		throw new StudioError(`There is no lipsync model «${String(id ?? "").slice(0, 80)}». Choose a model in Settings → Services.`);
	}
	return model;
}

/** Round up for one encoded video frame and the AAC container's timestamp rounding. */
export function quoteModalLipsync(model: FalModel, seconds: number, signal?: AbortSignal) {
	const paddedSeconds = Math.ceil((seconds + 0.1) * 10) / 10;
	return quoteModalReservation(model.id, "video", {}, paddedSeconds, signal);
}

/** Sync 2 and 3 publish a whole-second billing unit. The final quote uses both actual files. */
export async function quoteWavespeedLipsyncRate(model: FalModel, signal?: AbortSignal) {
	const account = wavespeedAccountMark();
	if (!account) throw new StudioError("Connect WaveSpeed first: Settings → Services.");
	const quote = await wavespeedPrice(model.id, undefined, signal, account);
	if (!quote) throw new StudioError("WaveSpeed could not verify the lipsync price. Try again before generating.", { plain: true });
	return { account, model: { ...model, usd: quote.payable } };
}

export async function falLipsync(
	o: {
		video: string;
		audio: string;
		out: string;
		model?: string;
		/** Legacy call sites may still carry this field; it never selects a provider or changes the Modal request. */
		kie?: VolcengineOptions;
		options?: LipOptions;
		/** Planned seconds used only when Modal does not return actual `usd`. */
		billSeconds?: number;
		/** A snapshot taken before planning the pieces, so an expired local cache row cannot trigger a purchase. */
		accepted?: AcceptedModalLipsync;
		recoverOnly?: boolean;
		assertConnection?: () => void;
	} & RunOptions,
): Promise<{ cost: number; model: FalModel }> {
	const model = lipsyncModel(o.model);
	const api = provider(model.api);
	const save = async (result: Answer, billed: number, quoted?: number, account?: string) => {
		const cost = result.usd ?? quoted ?? price(model, billed);
		api.spend("lipsync", cost, result.job, result.account ?? account ?? o.expectedAccount);
		await api.save(result.video?.url, o.out, o.signal);
		return { cost, model };
	};
	const accepted = model.api === "modal" ? o.accepted ?? acceptedModalLipsync(o.resumeKey) : undefined;
	if (accepted) {
		o.onStatus?.("Recovering the accepted Modal lipsync");
		const result = await api.run(model.id, {}, "video", {
			...o, resumeJobId: accepted.id, expectedAccount: accepted.account, separateAttempt: true, approvedMaxUsd: undefined,
		});
		return save(result, o.billSeconds ?? 1, undefined, accepted.account);
	}
	if (model.api === "wavespeed" && (o.resumeJobId || (o.resumeKey && wavespeedHasAttempt(model.id, o.resumeKey)))) {
		o.onStatus?.("Recovering the accepted WaveSpeed lipsync");
		return save(await api.run(model.id, {}, "video", { ...o, resumeOnly: true }), o.billSeconds ?? 1, undefined, o.expectedAccount);
	}
	if (o.recoverOnly) throw new StudioError("No accepted lipsync could be recovered. Check the price before starting the remaining work.");
	const raw = model.api === "modal" ? modalRawModel(modalBaseId(model.id)) : undefined;
	if (model.api === "modal" && !raw) throw new StudioError(`Modal has no lipsync model for ${model.id}.`);
	const supported = new Set(raw?.params ?? []);
	if (o.options?.seed != null && !supported.has("seed")) throw new StudioError(`${model.title} does not support a seed. Run another take without a seed.`);
	if (o.options?.guidance != null && !supported.has("lipsync_guidance")) throw new StudioError(`${model.title} does not support lip guidance.`);
	if (model.id !== PAID_SYNC_2 && o.options?.syncMode && o.options.syncMode !== "cut_off") throw new StudioError(`${model.title} does not support Sync length modes. Choose the length in the editor.`);
	const info = await probe(o.video, o.signal);
	const audioSeconds = (await probe(o.audio, o.signal)).duration;
	const seconds = Math.max(0.5, audioSeconds, info.duration);
	if (model.maxSeconds && info.duration > model.maxSeconds + 0.05) throw new StudioError(`${model.title} takes pieces up to ${model.maxSeconds} s (this one is ${info.duration.toFixed(1)} s). Pick another model.`, { key: "lipsync.too_long", vars: { model: model.title, max: model.maxSeconds, seconds: Number(info.duration.toFixed(1)) } });
	if (model.minSeconds && info.duration < model.minSeconds - 0.05) throw new StudioError(`${model.title} needs a piece of at least ${model.minSeconds} s.`, { key: "lipsync.too_short", vars: { model: model.title, min: model.minSeconds } });
	if (!api.hasKey()) throw new StudioError(`Connect ${api.label} first: Settings → Services.`);
	const billed = model.api === "wavespeed" ? paidSyncSeconds(model.id, info.duration, audioSeconds, o.options?.syncMode) : o.billSeconds ?? seconds;
	let approvedMaxUsd = o.approvedMaxUsd;
	let expectedAccount = o.expectedAccount;
	if (model.api === "wavespeed") {
		expectedAccount ??= wavespeedAccountMark() ?? undefined;
		if (!expectedAccount) throw new StudioError("Connect WaveSpeed first: Settings → Services.");
	} else if (approvedMaxUsd != null && !expectedAccount) {
		const quote = await quoteModalLipsync(model, seconds, o.signal);
		checkBudget(quote.usd, approvedMaxUsd);
		approvedMaxUsd = quote.usd;
		expectedAccount = quote.account;
	}
	o.onStatus?.(`sending the piece to ${api.label}`);
	o.assertConnection?.();
	const upload = (file: string) => model.api === "wavespeed" ? uploadToWavespeed(file, o.signal, expectedAccount) : api.upload(file, o.signal);
	const [video, audio] = [await upload(o.video), await upload(o.audio)];
	const input: Record<string, unknown> = model.api === "wavespeed" ? wsLipsyncInput(model.id, video, audio, o.options) : { video, audio };
	if (o.options?.seed != null) input.seed = o.options.seed;
	if (o.options?.guidance != null) input.lipsync_guidance = o.options.guidance;
	const quoted = model.api === "wavespeed" && expectedAccount ? await requireWavespeedPrice(model.id, input, o.signal, expectedAccount) : undefined;
	if (quoted != null && approvedMaxUsd != null) checkBudget(quoted, approvedMaxUsd);
	const expectSeconds = 20 + 6 * seconds;
	o.assertConnection?.();
	const r = await api.run(model.id, input, "video", {
		...o, approvedMaxUsd, expectedAccount, expectSeconds, timeoutSeconds: Math.max(1200, Math.round(2 * expectSeconds)),
	});
	// The job's id comes with the answer: a result handed back again (a retry, a joined call) is the same generation.
	return save(r, billed, quoted, expectedAccount);
}

function checkBudget(usd: number, max: number) {
	if (usd > max + 1e-9) throw new StudioError(`Lipsync needs a budget of $${usd.toFixed(4)}.`, {
		key: "lipsync.over_limit", vars: { usd, max },
	});
}
