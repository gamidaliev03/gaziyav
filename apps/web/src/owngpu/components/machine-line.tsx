"use client";

// The machine line (docs/OWN-GPU.md §11): one quiet line under a Generate form whose picked model runs on the own card —
// the card's state · this session so far · the Vast.ai balance, and «Give back» at its end while a machine exists.
import { useEffect, useRef, useState } from "react";
import { useServices } from "@/settings/services-store";
import { rowService } from "@/settings/jobs";
import { useT } from "@/i18n";
import { type MachineState, fallbackStart, FALLBACK_RATE, ringPlan, StartRing } from "../price";
import { type OwnMachine, useOwnStatus } from "./own-status";

const STARTING: MachineState[] = ["renting", "booting"];

/**
 * The machine's start ring on the page (§11: the same ring as the job card's, on the machine line and on «Warm up»): fed
 * by the machine's stage lines, null while the machine is not starting. Its weights are the fallback start of a picture
 * model (the job card's own ring has the model's).
 */
export function useMachineRing(m: OwnMachine | undefined): { pct: number; line: string } | null {
	const ring = useRef<StartRing | null>(null);
	const [, tick] = useState(0);
	const starting = !!m && (STARTING.includes(m.state) || (m.state === "busy" && !!m.stage));
	useEffect(() => {
		if (!starting) return;
		const timer = window.setInterval(() => tick((n) => n + 1), 1000);
		return () => window.clearInterval(timer);
	}, [starting]);
	if (!starting || !m) {
		ring.current = null;
		return null;
	}
	ring.current ??= new StartRing(ringPlan(fallbackStart(20, FALLBACK_RATE.fast).seconds, 20), m.since ?? Date.now());
	if (m.stage) ring.current.feed(m.stage);
	else if (m.state === "booting") ring.current.feed("Starting");
	// the machine's own percent (package A's, weighted by the host book) is the floor: both rings say the same number
	return { pct: Math.max(ring.current.at(), Math.min(99, m.percent ?? 0)), line: ring.current.line() };
}

/** The state in words, for t(): an exact English line, or one with its numbers. */
export function stateWords(m: OwnMachine, now = Date.now()): { text: string; vars?: Record<string, string | number> } {
	switch (m.state) {
		case "off":
			return { text: "Card off" };
		case "renting":
			return { text: "Renting a card" };
		case "booting":
			return { text: m.stage ? m.stage : "The card is starting" };
		case "busy":
			return m.card ? { text: "Card working · {card}", vars: { card: m.card } } : { text: "Card working" };
		case "ready":
		case "idle": {
			const left = m.idleReturnsAt ? Math.max(0, Math.round((m.idleReturnsAt - now) / 1000)) : null;
			if (left !== null && m.state === "idle")
				return { text: "Card on · gives back in {time}", vars: { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` } };
			return m.card ? { text: "Card on · {card}", vars: { card: m.card } } : { text: "Card on" };
		}
		case "returning":
			return { text: "Giving the card back" };
		case "failed":
			return { text: m.words || "The card did not start" };
	}
}

/** Wish 157, in every tool that starts the own card: before it starts, whether it is the last card with the models (green)
 * or a new one that downloads them (amber); nothing while a card is on or nothing is kept. Minimal and Liquid Glass alike. */
export function OwnResumeLine({ job }: { job?: string } = {}) {
	const t = useT();
	const status = useOwnStatus();
	const service = useServices((st) => (job ? st.state?.jobs?.find((x) => x.id === job) : undefined));
	// nothing kept (closed Gaziyav, the keep time ran out, a cancelled start): said too — a new card, the models download
	const r = status?.resume ?? (status?.key ? "new" : null);
	const on = !!status && !["off", "failed"].includes(status.machine.state);
	if (!r || on) return null;
	// a tool of a job that runs elsewhere (WaveSpeed, kie.ai): nothing to say
	if (job && (!service || rowService(service) !== "own")) return null;
	return (
		<p className="flex min-w-0 items-center gap-1.5 text-[11px]" data-own-resume={r}>
			<span className={r === "same" ? "size-2 shrink-0 rounded-full bg-emerald-500" : "size-2 shrink-0 rounded-full bg-amber-500"} />
			<span className={r === "same" ? "text-foreground min-w-0 truncate" : "min-w-0 truncate text-amber-500"}>
				{r === "same"
					? t("The last card: the models are there, no download")
					: status?.resume
						? t("The last card was taken: a new one will download the models ≈ {n} min", { n: status?.resumeMinutes ?? 3 })
						: t("A new card: it downloads the models the first time ≈ {n} min", { n: status?.resumeMinutes ?? 3 })}
			</span>
		</p>
	);
}

// The old «machine line» (the card's state under a Generate form) is gone: nothing mounted it, and the machine's
// own line is the one in the card's row (own-row.tsx). The line the tools show is OwnResumeLine above — what the card
// will do before it starts.
