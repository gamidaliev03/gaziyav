// The balances as the money dialogs show them (pure: cloud/components/money-balance.tsx draws them).
import { usdCents } from "@/fal/models";
import { CREDIT_USD } from "@/kie/catalog";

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
