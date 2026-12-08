"use client";

// The question before the agent spends money on a paid model (spend.ts): what it makes, the price, the balance, and
// three answers — this step, a budget for the session, or nothing (the first two are off when no balance covers it). Stopping Gaziyav AI answers «Don't spend». Mounted once
// in the editor.
import { useEffect, useRef, useState } from "react";
import { useAgentStore } from "@/agent/store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n";
import { generationFunds } from "../balance";
import { answerSpend, bolt, suggestedBudget, useSpend } from "../spend";
import { usePoint } from "../client";
import { BalanceNote, shortOf } from "./money-balance";

export function SpendDialog() {
	const t = useT();
	const ask = useSpend((s) => s.ask);
	const busy = useAgentStore((s) => s.busy);
	const [budget, setBudget] = useState("");
	const balances = usePoint((s) => s.status?.balances ?? null);
	const [funds, setFunds] = useState<{ id: number; remaining: number | null }>();
	const fromAgent = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs once per question
	useEffect(() => {
		if (!ask) return;
		fromAgent.current = !ask.manual && useAgentStore.getState().busy;
		setBudget(ask.cost != null ? String(suggestedBudget(ask.cost)) : "");
		// The Media quote checks the workspace capability and admission checks its daily limit.
		if (ask.forecast != null) return;
		if (ask.manual) {
			let ignored = false;
			void generationFunds(ask.manual).catch(() => null).then((remaining) => {
				if (!ignored) setFunds({ id: ask.id, remaining });
			});
			return () => { ignored = true; };
		}
		// the balance as it is now (a job may have finished since the last read)
		void usePoint.getState().refresh().catch(() => {});
	}, [ask?.id]);
	useEffect(() => {
		if (ask && fromAgent.current && !busy) answerSpend("no");
	}, [ask, busy]);
	if (!ask) return null;
	const manual = ask.manual;
	const forecast = ask.forecast;
	const generation = forecast != null;
	const checking = !!manual && !generation && funds?.id !== ask.id;
	const remaining = funds?.id === ask.id ? funds.remaining : null;
	const short = !generation && (manual ? remaining != null && ask.cost != null && remaining + 1e-9 < ask.cost : shortOf(balances, ask.cost));
	const modal = (ask.scope?.backend ?? manual) === "modal" || (!ask.scope && !manual && generation);
	const n = Number(budget);
	const service = ask.scope?.backend === "modal" ? "Modal" : "WaveSpeed";
	return (
		<Dialog open onOpenChange={(open) => !open && answerSpend("no")}>
			<DialogContent className="max-w-md gap-3 p-5" data-point-spend={ask.cost ?? "unpriced"}>
				<DialogTitle>{ask.cost != null ? t(modal ? "Allow up to {cost} on Modal?" : "Spend {cost}?", { cost: bolt(ask.cost) }) : t("Run this paid step?")}</DialogTitle>
				<DialogDescription>{ask.description ?? (generation && manual ? ask.what : manual
					? t("Create a new variant with {model} on {service}.", { model: ask.what, service: manual === "modal" ? "Modal" : "WaveSpeed" })
					: t("The agent wants to make: {what}", { what: ask.what }))}</DialogDescription>
				{ask.prompt && <p tabIndex={0} className="bg-muted max-h-24 overflow-y-auto whitespace-pre-wrap rounded-md px-2 py-1.5 text-xs [overflow-wrap:anywhere]">{ask.prompt}</p>}
				{forecast != null ? (
					<p className="text-muted-foreground text-xs tabular-nums" data-point-spend-estimate>{t("Estimated cost {cost}", { cost: bolt(forecast) })}</p>
				) : (
					<div data-point-spend-balance>
						{manual ? (
							<p className="text-muted-foreground text-xs tabular-nums" data-generation-funds={manual}>
								{checking ? t("Checking…") : remaining == null ? t("The available amount is not reported.") : t(manual === "modal" ? "Modal daily limit remaining: {usd}" : "WaveSpeed balance: {usd}", { usd: bolt(remaining) })}
								{short && <span className="text-amber-500"> · {t("Not enough on the balance")}</span>}
							</p>
						) : <BalanceNote cost={ask.cost} />}
					</div>
				)}
				<div className="flex flex-col gap-2 pt-1">
					<Button disabled={short || checking} onClick={() => answerSpend("once")} data-point-spend-once>
						{ask.cost != null ? t(modal ? "Allow up to {cost}" : "Allow {cost}", { cost: bolt(ask.cost) }) : t("Allow this step")}
					</Button>
					{ask.canRemember && ask.scope && ask.cost != null && (
						<div className="grid gap-1.5 rounded-md bg-muted/50 p-2.5">
							<label className="flex items-center justify-between gap-2 text-sm">
								{t("Allow future steps on {service} up to", { service })}
								<span className="flex items-center gap-1">$<Input type="number" min={ask.cost} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} className="h-8 w-24" data-allowance-input /></span>
							</label>
							<p className="text-muted-foreground text-xs">{t("Includes this step. Each approval uses its quoted maximum. Revoke in Settings → Services.")}</p>
							{ask.allowance && <p className="text-xs">{t("Permission remaining: {left}", { left: bolt(ask.allowance.left) })}</p>}
							<Button variant="secondary" disabled={short || checking || !Number.isFinite(n) || n < ask.cost || n <= 0} onClick={() => void answerSpend({ allowance: n })} data-allowance-confirm>{t("Allow up to {cost} in total", { cost: Number.isFinite(n) && n > 0 ? bolt(n) : "…" })}</Button>
						</div>
					)}
					{!ask.canRemember && !manual && ask.cost != null && (
						<div className="flex items-center gap-2 text-xs">
							<Button variant="secondary" className="flex-1" disabled={short || !(n >= ask.cost)} onClick={() => answerSpend({ budget: n })} data-point-spend-budget>
								{t("Allow up to ${n} this session", { n: Number.isFinite(n) && n > 0 ? n : "…" })}
							</Button>
							<Input type="number" min={ask.cost} step={0.5} value={budget} onChange={(e) => setBudget(e.target.value)} className="h-9 w-20" aria-label={t("Session budget, $")} data-point-spend-budget-input />
						</div>
					)}
					<Button variant="ghost" onClick={() => answerSpend("no")} data-point-spend-no>
						{t("Don't spend")}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
