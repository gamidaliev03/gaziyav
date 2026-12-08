import { approveSpend } from "@/cloud/spend";
import { DEMO } from "@/demo/flag";
import { falModel } from "@/fal/models";
import { t } from "@/i18n";
import { studioApi } from "@/studio/client/api";

/** One approval path for native speech tools and an unrecorded preview. */
export async function confirmVoiceSpend(body: Record<string, unknown>, options: { again?: boolean; sample?: boolean; signal?: AbortSignal } = {}): Promise<Record<string, unknown> | null> {
	const model = typeof body.model === "string" ? falModel(body.model) : undefined;
	const api = model?.api;
	if (DEMO || !model || (api !== "modal" && api !== "wavespeed")) return body;
	if (typeof body.maxUsd === "number" && typeof body.expectedAccount === "string") return body;
	const price = await studioApi.quoteGenerateVoice({ ...body, newTake: options.again === true }, options.signal);
	if (!price.account || !Number.isFinite(price.usd) || price.usd < 0) throw new Error(t("Could not verify the voice price for this account."));
	if (price.cached) return { ...body, maxUsd: 0, expectedAccount: price.account };
	options.signal?.throwIfAborted();
	const approval = await approveSpend(
		model.title,
		price.usd,
		String(body.text ?? ""),
		api,
		{
			scope: { backend: api, account: price.account },
			forecast: price.forecast ?? undefined,
			description: t(options.sample ? "Create and save a preview with {model}." : "Create a voice-over with {model}.", { model: model.title }),
		},
	);
	options.signal?.throwIfAborted();
	return approval?.usd == null ? null : { ...body, maxUsd: approval.usd, expectedAccount: price.account };
}
