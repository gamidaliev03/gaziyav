// Manual steps and agent calls share one queue. Account-specific allowances survive a restart.
import { toast } from "sonner";
import { create } from "zustand";
import { t } from "@/i18n";
import { usd } from "@/fal/models";
import type { GenerationBackend } from "@/ai/generation-backend";

import { pricedAccount, reserveAllowance, type SpendAccount, type SpendAllowance } from "./allowance";

export interface SpendAsk {
	scope?: SpendAccount;
	allowance?: SpendAllowance;
	canRemember?: boolean;
	id: number;
	/** What the step makes («Video · Seedance 2 Mini · 5 s»). */
	what: string;
	/** The description it is made from, as the model wrote it. */
	prompt?: string;
	/** US dollars at the API's list price; null = not priced beforehand (then only «Allow» or «Don't spend»). */
	cost: number | null;
	/** Provider of a manual variant, kept even when the current generation service has changed. */
	manual?: GenerationBackend;
	/** The Media form's estimated cost, displayed beside the separately confirmed maximum. */
	forecast?: number;
	description?: string;
}

interface SpendState {
	ask: SpendAsk | null;
	/** The session's budget the user set ($) and what the agent spent from it. */
	budget: number | null;
	spent: number;
}

export const useSpend = create<SpendState>(() => ({ ask: null, budget: null, spent: 0 }));

/** What the user allowed for a step: its price ($), or null for a step priced only when it runs. */
export interface Approval {
	usd: number | null;
}

let settle: ((r: Approval | null) => void) | null = null;
let queue: Promise<unknown> = Promise.resolve();
let nextId = 1;

export const bolt = (n: number) => usd(n);

/** The user's OK for one paid step (null = not allowed: nothing may be spent). */
export function approveSpend(what: string, cost: number | null, prompt?: string, confirm: boolean | GenerationBackend = false, options?: Pick<SpendAsk, "forecast" | "description" | "scope">, signal?: AbortSignal): Promise<Approval | null> {
	const run = queue.then(() => askNow(what, cost, prompt, confirm, options, signal));
	queue = run.catch(() => {});
	return run;
}

async function askNow(what: string, cost: number | null, prompt: string | undefined, confirm: boolean | GenerationBackend, options?: Pick<SpendAsk, "forecast" | "description" | "scope">, signal?: AbortSignal): Promise<Approval | null> {
	if (signal?.aborted) return null;
	let allowance: SpendAllowance | undefined;
	let canRemember = false;
	if (pricedAccount(options?.scope, cost) && typeof indexedDB !== "undefined") {
		try {
			const result = await reserveAllowance(options.scope, cost!);
			allowance = result.grant;
			if (result.approved && allowance) {
				toast(t("{cost} for {what}", { cost: bolt(cost!), what }), { description: t("Permission remaining: {left}", { left: bolt(allowance.left) }) });
				return { usd: cost };
			}
			canRemember = true;
		} catch {
			// An unavailable store falls back to explicit approval for this request.
		}
	}
	const s = useSpend.getState();
	if (!allowance && !confirm && cost != null && Number.isFinite(cost) && cost >= 0 && s.budget != null && s.spent + cost <= s.budget) {
		useSpend.setState({ spent: s.spent + cost });
		toast(t("{cost} for {what}", { cost: bolt(cost), what }), { description: t("From this session's budget — {left} of {budget} left", { left: bolt(s.budget - s.spent - cost), budget: bolt(s.budget) }) });
		return Promise.resolve({ usd: cost });
	}
	return new Promise((resolve) => {
		const id = nextId++;
		const cancel = () => { if (useSpend.getState().ask?.id === id) void answerSpend("no"); };
		settle = (value) => { signal?.removeEventListener("abort", cancel); resolve(value); };
		const manual = typeof confirm === "string" ? confirm : undefined;
		signal?.addEventListener("abort", cancel, { once: true });
		useSpend.setState({ ask: { id, what, cost, prompt, manual, allowance, canRemember, ...options } });
		if (signal?.aborted) cancel();
	});
}

/** The user's answer to the open question. */
export async function answerSpend(answer: "once" | "no" | { budget: number } | { allowance: number }) {
	const ask = useSpend.getState().ask;
	const done = settle;
	if (!ask || !done) return;
	settle = null;
	if (typeof answer === "object" && "allowance" in answer) {
		try {
			if (!ask.canRemember || !ask.scope || ask.cost == null) throw new Error();
			const result = await reserveAllowance(ask.scope, ask.cost, { total: answer.allowance, previous: ask.allowance?.id ?? null });
			if (!result.approved) throw new Error();
			useSpend.setState({ ask: null });
			done({ usd: ask.cost });
			return;
		} catch {
			toast.error(t("Could not save spending permission. Review the amount and try again."));
			useSpend.setState({ ask: null });
			done(null);
			return;
		}
	}
	if (answer === "no") {
		useSpend.setState({ ask: null });
		done(null);
		return;
	}
	if (answer === "once" || ask.cost == null || ask.manual) useSpend.setState({ ask: null });
	// A new budget counts from this step on.
	else useSpend.setState({ ask: null, budget: Math.max(ask.cost, Number.isFinite(answer.budget) ? answer.budget : ask.cost), spent: ask.cost });
	done({ usd: ask.cost });
}

/** A budget to offer: room for a few more steps like this one, in round numbers. */
export function suggestedBudget(cost: number): number {
	return Math.max(1, Math.ceil(cost * 5));
}
