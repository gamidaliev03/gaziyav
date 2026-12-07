// Account balance and daily spend for the money dialogs.
import type { GenerationBackend } from "@/ai/generation-backend";
import { usdCents } from "@/fal/models";
import { CREDIT_USD } from "@/kie/catalog";
import type { ModalView } from "@/settings/modal-shared";
import { servicesCall } from "@/settings/services-store";

export type Balances = { wavespeed: number | null; kie: number | null };

/** The balance parts as shown («WaveSpeed $12.34», «kie.ai 620 credits ≈ $3.10»). */
export function balanceParts(b: Balances | null | undefined, t: (en: string, vars?: Record<string, string | number>) => string): string[] {
	if (!b) return [];
	const out: string[] = [];
	if (b.wavespeed != null) out.push(`WaveSpeed ${usdCents(b.wavespeed)}`);
	if (b.kie != null) out.push(`kie.ai ${t("{n} credits", { n: Math.round(b.kie / CREDIT_USD) })} ≈ ${usdCents(b.kie)}`);
	return out;
}

/** Not enough anywhere: every balance that is known is below the price (an unknown balance never blocks). */
export function shortOf(b: Balances | null | undefined, cost: number | null | undefined): boolean {
	if (!b || cost == null || !(cost > 0)) return false;
	const known = [b.wavespeed, b.kie].filter((v): v is number => v != null);
	return known.length > 0 && known.every((v) => v + 1e-9 < cost);
}

/** Available funds for the one provider that will execute a manually confirmed generation. */
export async function generationFunds(backend: GenerationBackend): Promise<number | null> {
	if (backend === "wavespeed") {
		const { balance } = await servicesCall<{ balance?: number | null }>("/wavespeed-account", undefined, 12_000);
		return typeof balance === "number" && Number.isFinite(balance) ? balance : null;
	}
	const { limit, spent } = await servicesCall<ModalView>("/modal", { action: "check" }, 12_000);
	if (!Number.isFinite(limit) || typeof spent !== "number" || !Number.isFinite(spent)) return null;
	return Math.max(0, limit - spent);
}
