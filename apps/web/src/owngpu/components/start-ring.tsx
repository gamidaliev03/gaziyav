"use client";

// The start ring of the own card (docs/OWN-GPU.md §11; the owner, 28.11: «колёсико с процентами пусть показывается, чтоб
// висяк не был»): from the press of Generate until the model runs, a ring with ONE percent that only grows, a calm line
// under it, and what happens now in a quieter second line. The same ring stands on the machine line and on the row's
// «Warm up» (there without the calm line). The Voice-over and Lipsync windows show their run through their own status
// path (a stage's detail line): <OwnStartOr> puts the same ring and calm line there while the stage says the own card is
// starting, and the window's own line otherwise.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { calmLine, FALLBACK_RATE, fallbackStart, phaseOf, ringPlan, StartRing } from "../price";
import { useOwnStatus } from "./own-status";

/**
 * The start mark: the app's one quiet spinner, as big as the text beside it, no number in it (the owner, 28.11: «просто
 * колёсико без процентов достаточно»). The words beside it say the stage. The percent is kept for tests only
 * (data-own-ring, never shown).
 */
export function Ring({ pct }: { pct: number; size?: number }) {
	// never back: a value lower than the last one kept keeps the last one
	const shown = useRef(0);
	shown.current = Math.max(shown.current, Math.max(0, Math.min(99, Math.round(pct))));
	return (
		<span className="inline-flex size-4 shrink-0 items-center justify-center" data-own-ring={shown.current}>
			<Spinner className="size-3.5" />
		</span>
	);
}

/** The job card's start: the ring, the calm line, what happens now. */
export function StartRingCard({ pct, line, kind }: { pct: number; line?: string; kind: string }) {
	const t = useT();
	return (
		<div className="flex items-center gap-2 px-1.5 pb-1.5" data-own-start data-point-stage={line ?? ""}>
			<Ring pct={pct} />
			<div className="min-w-0 flex-1 text-[0.65rem] leading-snug">
				<p className="text-foreground/90" data-own-calm>
					{t(calmLine(kind))}
				</p>
				{line && <p className="text-muted-foreground truncate">{t(line)}</p>}
			</div>
		</div>
	);
}

/** Lines only the own card's start says (a paid run never does): they turn the ring on. */
const OWN_LINE = /^(Renting a card|The card was changed|Loading models|Loading the model|Sending the files to the card|Waiting for the card|The card was lost)/;
/** A lipsync's stage says «piece 1 of 3 · <the provider's line>». */
const bare = (stage: string | undefined) => String(stage ?? "").replace(/^piece \d+ of \d+ · /, "");

/**
 * The start ring of a run that is not a cloud job card (voice, lipsync): fed by the stage lines the run shows, on from
 * the first line only the own card says (or any start line when `own`: the run's model is an own one), off once the
 * model's own progress takes over. `runKey`: a new run starts a new ring.
 */
export function useOwnStart(stage: string | undefined, o: { own?: boolean; runKey?: string; progress?: number } = {}): { line: string; ring: StartRing } | null {
	const ring = useRef<StartRing | null>(null);
	const key = useRef<string | undefined>(undefined);
	/** The run's bar when the ring came on: once the model's own progress moves past it, the ring has done its part. */
	const from = useRef(0);
	const [, tick] = useState(0);
	const line = bare(stage);
	if (key.current !== o.runKey) {
		key.current = o.runKey;
		ring.current = null;
	}
	const phase = line ? phaseOf(line) : null;
	const progress = o.progress ?? 0;
	if (!ring.current && phase && (o.own || OWN_LINE.test(line))) {
		ring.current = new StartRing(ringPlan(fallbackStart(20, FALLBACK_RATE.fast).seconds, 20));
		from.current = progress;
	}
	const on = !!ring.current && !!phase && progress <= from.current + 0.01;
	if (on) ring.current?.feed(line);
	useEffect(() => {
		if (!on) return;
		const timer = window.setInterval(() => tick((n) => n + 1), 1000);
		return () => window.clearInterval(timer);
	}, [on]);
	return on && ring.current ? { line: ring.current.line(), ring: ring.current } : null;
}

/** The ring row (polls the machine's own percent while it shows: both rings say the same number). */
export function OwnStartRing({ ring, kind }: { ring: StartRing; kind: string }) {
	const status = useOwnStatus();
	const pct = Math.max(ring.at(), Math.min(99, status?.machine.percent ?? 0));
	return <StartRingCard pct={pct} line={ring.line()} kind={kind} />;
}

/** The own card's start ring and calm line while `stage` says the card is starting; `children` (the window's own line) otherwise. */
export function OwnStartOr({ stage, kind, own, runKey, progress, children }: { stage: string | undefined; kind: "audio" | "video" | "image"; own?: boolean; runKey?: string; progress?: number; children?: ReactNode }) {
	const s = useOwnStart(stage, { own, runKey, progress });
	if (!s) return <>{children}</>;
	return <OwnStartRing ring={s.ring} kind={kind} />;
}
