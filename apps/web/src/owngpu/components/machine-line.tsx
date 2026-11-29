"use client";

// The machine line (docs/OWN-GPU.md §11): one quiet line under a Generate form whose picked model runs on the own card —
// the card's state · this session so far · the Vast.ai balance, and «Give back» at its end while a machine exists.
import { useEffect, useRef, useState } from "react";
import { useServices } from "@/settings/services-store";
import { rowService } from "@/settings/jobs";
import { usdCents } from "@/fal/models";
import { useT } from "@/i18n";
import { type MachineState, fallbackStart, FALLBACK_RATE, ringPlan, StartRing } from "../price";
import { type OwnMachine, useOwn, useOwnStatus } from "./own-status";
import { Ring } from "./start-ring";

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

const HELD: MachineState[] = ["renting", "booting", "ready", "busy", "idle"];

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

export function MachineLine() {
	const t = useT();
	const status = useOwnStatus();
	const [, tick] = useState(0);
	const idle = status?.machine.state === "idle" && !!status.machine.idleReturnsAt;
	// the give-back clock counts down by the second
	useEffect(() => {
		if (!idle) return;
		const timer = window.setInterval(() => tick((n) => n + 1), 1000);
		return () => window.clearInterval(timer);
	}, [idle]);
	const [giving, setGiving] = useState(false);
	const ring = useMachineRing(status?.machine);
	if (!status?.key) return null;
	const m = status.machine;
	const w = stateWords(m);
	// «My machine» (§14.2): no session cost, no balance, nothing to give back — its name and its card
	const my = !!status.my;
	const state = ring
		? `${t("The card is starting")} · ${t(ring.line)}`
		: my && (m.state === "off" || m.state === "ready" || m.state === "idle")
			? [t("My machine"), m.card ?? status.my?.card].filter(Boolean).join(" · ")
			: t(w.text, w.vars);
	// no money in the tools (the owner, 28.11: the rate and the spend live in Settings → Services)
	const parts = [state].filter(Boolean);
	return (
		<>
			<OwnResumeLine />
			<p className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[11px] tabular-nums" data-own-machine={m.state}>
				{ring && <Ring pct={ring.pct} size={20} />}
				<span className="min-w-0 flex-1 truncate" title={m.usdHour ? t("{usd} an hour", { usd: usdCents(m.usdHour) }) : undefined}>
					{parts.join(" · ")}
				</span>
				{HELD.includes(m.state) && !my && (
					<button
						type="button"
						className="hover:text-foreground shrink-0 underline-offset-2 hover:underline disabled:opacity-50"
						disabled={giving}
						onClick={() => {
							setGiving(true);
							void useOwn
								.getState()
								.release()
								.finally(() => setGiving(false));
						}}
						data-own-give-back
						data-own-cancel-start={ring ? "" : undefined}
					>
						{/* wish 164: while it starts the same press is «Cancel»: the start stops, what was rented goes, nothing more is charged */}
						{ring ? t("Cancel") : t("Give back")}
					</button>
				)}
			</p>
		</>
	);
}
