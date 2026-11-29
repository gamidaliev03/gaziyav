"use client";

// The balance where money is decided: the three money dialogs (the agent's spend question, the translator's confirm, the
// Lipsync window's «Spend …?»), not beside every button. WaveSpeed's in dollars (its own figure); kie.ai's in its credits,
// with dollars as «≈» (credits at the list rate). Read when the dialog opens; a slow or failed read shows nothing.
import { useEffect } from "react";
import { useT } from "@/i18n";
import { type Balances, balanceParts, shortOf } from "../balance";
import { usePoint } from "../client";

export { balanceParts, shortOf };

export function useBalances(): Balances | null {
	const balances = usePoint((s) => s.status?.balances ?? null);
	useEffect(() => {
		void usePoint.getState().refresh().catch(() => {});
	}, []);
	return balances;
}

/** One quiet line: «Balance: WaveSpeed $12.34 · kie.ai 620 credits ≈ $3.10», or «Not enough on the balance». */
export function BalanceNote({ cost, className }: { cost?: number | null; className?: string }) {
	const t = useT();
	const b = useBalances();
	const parts = balanceParts(b, t);
	if (!parts.length) return null;
	const short = shortOf(b, cost);
	return (
		<p className={className ?? "text-muted-foreground text-xs tabular-nums"} data-money-balance data-balance-wavespeed={b?.wavespeed ?? ""} data-balance-kie={b?.kie ?? ""} data-balance-short={short ? "1" : "0"}>
			{t("Balance: {usd}", { usd: parts.join(" · ") })}
			{short ? <span className="text-amber-500"> · {t("Not enough on the balance")}</span> : null}
		</p>
	);
}
