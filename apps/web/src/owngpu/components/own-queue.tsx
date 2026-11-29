"use client";

// The batch (docs/OWN-GPU.md §14.4, «собрать пачкой и вернуть карту»): in the AI image and AI video forms whose job runs on
// the own card, a second quiet action beside Generate — «Queue» — keeps the request (its files already sent) without
// starting the card. The queue's one line says the count, the time and the price of the whole batch on one card; «Make
// all and give the card back» rents once, sends them all, the card works them back to back and goes back 2 min after the
// last one. A failed one says so on its own job card; the rest go on. The queue lives for this window's session.
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { usd } from "@/fal/models";
import { useT } from "@/i18n";
import type { PointInput, PointJob } from "@/cloud/client";
import { quotePoint } from "@/cloud/client";
import { useOwn } from "./own-status";

type StartOptions = { quiet?: boolean; replaces?: { trackId: string; elementId: string } };
type Start = (input: PointInput, options?: StartOptions) => Promise<PointJob>;

export interface Queued {
	id: string;
	input: PointInput;
	options?: StartOptions;
}

interface QueueStore {
	items: Queued[];
	add: (input: PointInput, options?: StartOptions) => void;
	remove: (id: string) => void;
	clear: () => void;
}

export const useOwnQueue = create<QueueStore>()((set, get) => ({
	items: [],
	add: (input, options) => set({ items: [...get().items, { id: `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, input, ...(options ? { options } : {}) }].slice(0, 40) }),
	remove: (id) => set({ items: get().items.filter((x) => x.id !== id) }),
	clear: () => set({ items: [] }),
}));

/**
 * The form's start, made able to queue: `onStart` for the form (a press of «Queue» puts the request in the queue instead
 * of starting it) and `queue(generate)` for the «Queue» action (it runs the form's own Generate — its checks, its uploads
 * — with the switch set).
 */
export function useQueueable(onStart: Start): { onStart: Start; queue: (generate: () => unknown) => void } {
	const queueing = useRef(false);
	const wrapped = useRef<Start>(onStart);
	wrapped.current = onStart;
	return useMemo(
		() => ({
			onStart: (async (input: PointInput, options?: StartOptions) => {
				if (queueing.current) {
					queueing.current = false;
					useOwnQueue.getState().add(input, options);
					return null as unknown as PointJob;
				}
				return wrapped.current(input, options);
			}) as Start,
			queue: (generate: () => unknown) => {
				queueing.current = true;
				// (the form's Generate may stop before it starts anything — a double press, a missing input: the switch goes back)
				void Promise.resolve(generate()).finally(() => {
					queueing.current = false;
				});
			},
		}),
		[],
	);
}

/** «Queue»: beside Generate, as quiet as a link. Only while the form's model runs on the own card. */
export function QueueAction({ own, disabled, onQueue }: { own: boolean; disabled?: boolean; onQueue: () => void }) {
	const t = useT();
	if (!own) return null;
	return (
		<button type="button" className="text-muted-foreground hover:text-foreground h-8 shrink-0 px-2 text-xs disabled:pointer-events-none disabled:opacity-50" disabled={disabled} onClick={onQueue} data-own-queue-add>
			{t("Queue")}
		</button>
	);
}

/** The price and the time of the whole batch on one card: each request priced as one of N sharing a single start. */
function useBatchQuote(items: Queued[]): { usd: number; seconds: number } | null {
	const [q, setQ] = useState<{ key: string; usd: number; seconds: number } | null>(null);
	const key = JSON.stringify(items.map((x) => x.input));
	// biome-ignore lint/correctness/useExhaustiveDependencies: key is the requests themselves (JSON)
	useEffect(() => {
		if (!items.length) return;
		let off = false;
		const n = items.length;
		void Promise.all(items.map((x) => quotePoint({ ...x.input, plan_count: n } as PointInput).catch(() => null))).then((all) => {
			if (off) return;
			let cost = 0;
			let first = 0;
			let rest = 0;
			for (const [i, r] of all.entries()) {
				if (!r) return setQ(null);
				cost += r.cost;
				if (i === 0) first = r.own?.firstSeconds ?? 0;
				else rest += r.own?.eachSeconds ?? 0;
			}
			setQ({ key, usd: cost, seconds: first + rest });
		});
		return () => {
			off = true;
		};
	}, [key]);
	return q && q.key === key ? q : null;
}

/** The queue's one line: «3 in the queue · ≈ $0.42 · about 4 min · Make all and give the card back · ×». */
export function QueueLine({ onStart }: { onStart: Start }) {
	const t = useT();
	const items = useOwnQueue((s) => s.items);
	const quote = useBatchQuote(items);
	const [busy, setBusy] = useState(false);
	if (!items.length) return null;
	const makeAll = async () => {
		setBusy(true);
		const batch = [...items];
		useOwnQueue.getState().clear();
		try {
			// this session's card goes back 2 min after the last job of the batch (not the row's idle time)
			await useOwn.getState().giveBackAfter();
			// all at once: they share ONE start, and the card works them back to back; a failed one says so on its own card
			await Promise.all(batch.map((x) => onStart(x.input, x.options).catch(() => null)));
		} finally {
			setBusy(false);
		}
	};
	return (
		<p className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[11px] tabular-nums" data-own-queue={items.length} data-own-queue-usd={quote?.usd ?? ""}>
			<span className="min-w-0 flex-1 truncate">
				{[t("{n} in the queue", { n: items.length }), quote && quote.seconds > 0 ? (quote.seconds < 90 ? t("about {n} s", { n: Math.max(1, Math.round(quote.seconds)) }) : t("about {n} min", { n: Math.ceil(quote.seconds / 60) })) : ""].filter(Boolean).join(" · ")}
			</span>
			<button type="button" className="hover:text-foreground shrink-0 underline-offset-2 hover:underline disabled:opacity-50" disabled={busy} onClick={() => void makeAll()} data-own-queue-run>
				{t("Make all and give the card back")}
			</button>
			<button type="button" className="hover:text-foreground shrink-0 px-1" disabled={busy} onClick={() => useOwnQueue.getState().clear()} aria-label={t("Clear the queue")} data-own-queue-clear>
				×
			</button>
		</p>
	);
}
