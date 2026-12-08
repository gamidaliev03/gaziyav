import type { GenerationBackend, GenerationConnection } from "@/ai/generation-backend";
import { pricedAccount, reserveAllowance, type SpendAccount, type SpendAllowance } from "@/cloud/allowance";
import type { Preflight } from "./api";

type Variant = "current" | "fresh" | "sample";

/** A remembered approval may fund one provider's already planned work for the exact ceiling shown. */
export function lipsyncAllowanceScope(pf: Preflight | null, backend: GenerationBackend | undefined, variant: Variant, usd: number, singleLipsync: boolean): SpendAccount | undefined {
	const quote = pf?.spend?.[variant];
	const connection = pf?.connection;
	if (!singleLipsync || !quote || !backend || connection?.backend !== backend || !/^[a-f0-9]{64}$/.test(connection.account ?? "") || !Number.isFinite(quote.usd) || Math.abs(quote.usd - usd) > 1e-9) return;
	const scope = { backend, account: quote.account };
	return pricedAccount(scope, usd) ? scope : undefined;
}

export async function sameGenerationConnection(expected: GenerationConnection): Promise<boolean> {
	const response = await fetch("/api/cloud/status?check=0", { headers: { "X-Studio": "1" }, cache: "no-store", signal: AbortSignal.timeout(5000) });
	if (!response.ok) return false;
	const current: Partial<GenerationConnection> = await response.json();
	return current.backend === expected.backend && current.account === expected.account;
}

type Reservation = { approved: boolean; grant?: SpendAllowance; stale?: true; release?: () => Promise<void> };

/** The account is checked both before the reservation and before the caller can launch the job. */
export async function reserveLipsyncAllowance(approval: { scope: SpendAccount; usd: number; connection: GenerationConnection }, valid: () => boolean, renewal?: { total: number; previous: string | null }): Promise<Reservation> {
	if (!valid() || !await sameGenerationConnection(approval.connection) || !valid()) return { approved: false, stale: true };
	const reserved = await reserveAllowance(approval.scope, approval.usd, renewal);
	if (!reserved.approved) return reserved;
	let validAfterReserve = false;
	try {
		validAfterReserve = valid() && await sameGenerationConnection(approval.connection) && valid();
		return validAfterReserve ? reserved : { approved: false, stale: true };
	} finally {
		if (!validAfterReserve) await reserved.release?.();
	}
}
