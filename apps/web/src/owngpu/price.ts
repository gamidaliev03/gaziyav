// The price of a result on the own card (docs/OWN-GPU.md §11): the seconds of the card × its rate, never exact («≈»);
// while no machine exists the start and the idle tail are added (spread over the results of one plan when it names
// them), and the wait is said with the price. Pure: the server's estimate, the windows and Claude's price_plan share it.
import type { CardClass } from "./catalog";

/** The rate a class is priced at before any offer was read (Vast on-demand medians, 27.11.2026: docs/maps-1127/owngpu-money.md §1). */
export const FALLBACK_RATE: Record<CardClass, number> = { light: 0.536, fast: 0.807, big: 1.944 };

/** What the machine is doing, as far as a price needs it (package A's MachineView.state). */
export type MachineState = "off" | "renting" | "booting" | "ready" | "busy" | "idle" | "returning" | "failed";
const ON: MachineState[] = ["ready", "busy", "idle"];
const STARTING: MachineState[] = ["renting", "booting"];

export interface OwnPriceIn {
	/** Seconds of the card one result takes. */
	runSeconds: number;
	/** The card's rate, $/h. */
	usdHour: number;
	state: MachineState;
	/** What starting a machine of this class costs and takes (package A's startEstimate, else fallbackStart). */
	start: { seconds: number; usd: number };
	/** The idle return of the row's settings (minutes). */
	idleMinutes: number;
	/** How many results one plan makes on this start (price_plan, a queue of shots): the start is spread over them. */
	count?: number;
	/** The plan already paid the start once (a second item of the same plan): no start, no tail. */
	warm?: boolean;
	/** When the machine began starting (ms), to say the rest of the wait while it starts. */
	since?: number;
	now?: number;
}

export interface OwnPrice {
	/** US dollars of one result, as the button and the list say it (always «≈»). */
	cost: number;
	/** The card's time of the result alone. */
	run: number;
	/** The start and the idle tail in this price (0 while the machine is on). */
	start: number;
	tail: number;
	/** Seconds until the first result, and per result after it. */
	firstSeconds: number;
	eachSeconds: number;
	/** The price includes the start (the machine is off). */
	cold: boolean;
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function ownPrice(p: OwnPriceIn): OwnPrice {
	const rate = p.usdHour > 0 ? p.usdHour : 0;
	const run = r6((Math.max(0, p.runSeconds) * rate) / 3600);
	const on = ON.includes(p.state);
	const starting = STARTING.includes(p.state);
	const cold = !on && !starting && !p.warm;
	const start = cold ? Math.max(0, p.start.usd) : 0;
	const tail = cold ? r6((Math.max(0, p.idleMinutes) * rate) / 60) : 0;
	const n = Math.max(1, Math.round(p.count ?? 1));
	const left = starting ? Math.max(30, p.start.seconds - ((p.now ?? Date.now()) - (p.since ?? p.now ?? Date.now())) / 1000) : cold ? p.start.seconds : 0;
	return { cost: r6(run + (start + tail) / n), run, start: r6(start), tail, firstSeconds: Math.round(left + p.runSeconds), eachSeconds: Math.round(p.runSeconds), cold: cold || starting };
}

/**
 * The start when no offer was read yet: about three minutes of container and model load plus the download of the pack at
 * 800 Mbit/s (the offer filter's floor), billed at the card's rate, and the download at the filter's ceiling of $0.006/GB.
 */
export function fallbackStart(downloadGb: number, usdHour: number): { seconds: number; usd: number } {
	const seconds = Math.round(180 + Math.max(0, downloadGb) * 10);
	return { seconds, usd: r6((seconds * usdHour) / 3600 + Math.max(0, downloadGb) * 0.006) };
}

/** An English sentence with its numbers, for t() on the page (its Russian is in i18n/ru-1127-owngpu.ts). */
export type Words = { text: string; vars?: Record<string, string | number> };

const minutes = (s: number) => Math.max(1, Math.ceil(s / 60));

/**
 * The button (§11): «Generate · ≈ $0.12 · first result in about 3 min» while the machine is off, «Generate · ≈ $0.01 ·
 * about 30 s» while it is on. `price` is already formatted.
 */
export function generateWords(_price: string, p: Pick<OwnPrice, "cold" | "firstSeconds" | "eachSeconds">): Words {
	// the own card is paid by its time (the row in Settings says the rate and the spend): the button says the time only;
	// a card not on yet (or the model not on it) adds the start and the model's download, said once
	const s = p.eachSeconds;
	const each = s < 90 ? { n: Math.max(1, Math.round(s)), unit: "s" } : { n: minutes(s), unit: "min" };
	if (p.cold) {
		const extra = Math.max(1, minutes(Math.max(0, p.firstSeconds - p.eachSeconds)));
		return each.unit === "s"
			? { text: "Generate · about {n} s + the model loads ≈ {m} min the first time", vars: { n: each.n, m: extra } }
			: { text: "Generate · about {n} min + the model loads ≈ {m} min the first time", vars: { n: each.n, m: extra } };
	}
	return each.unit === "s" ? { text: "Generate · about {n} s", vars: { n: each.n } } : { text: "Generate · about {n} min", vars: { n: each.n } };
}

/** The wait in a line for Claude («≈ 25 s each on the card», «the start ≈ 4 min, ≈ $0.06 once»). */
export const waitText = (seconds: number) => (seconds < 90 ? `${Math.max(1, Math.round(seconds))} s` : `${minutes(seconds)} min`);

/**
 * The ledger's per-job figures (§11): a session's whole cost split across its jobs by their GPU seconds. A session with no
 * GPU seconds at all books its cost to none of them (it is the machine's own line).
 */
export function splitSession(sessionUsd: number, jobs: Array<{ id: string; gpuSeconds: number }>): Record<string, number> {
	const busy = jobs.reduce((s, j) => s + Math.max(0, j.gpuSeconds), 0);
	if (!(busy > 0) || !(sessionUsd > 0)) return Object.fromEntries(jobs.map((j) => [j.id, 0]));
	return Object.fromEntries(jobs.map((j) => [j.id, r6((sessionUsd * Math.max(0, j.gpuSeconds)) / busy)]));
}

/** What one job's own card time cost, from the seconds the worker reports. */
export const jobUsd = (gpuSeconds: number, usdHour: number) => r6((Math.max(0, gpuSeconds) * Math.max(0, usdHour)) / 3600);

// ───────────────────────── the start ring (§11: «колёсико с процентами, чтоб висяк не был») ─────────────────────────

/** The parts of a start, in order: the rent, the boot of the card, the models' download, the model's load. */
export type RingPhase = "rent" | "boot" | "models" | "load";
const PHASES: RingPhase[] = ["rent", "boot", "models", "load"];

/** The expected seconds of each part of a start (they weight the percent so that it moves evenly). */
export interface RingPlan {
	rent: number;
	boot: number;
	models: number;
	load: number;
	/** The models' size (for «Models · 2.1 of 38 GB»). */
	downloadGb: number;
}

/**
 * The parts of a start of `startSeconds` (package A's startEstimate, or fallbackStart): the download at the offer
 * filter's floor of 800 Mbit/s (10 s a GB) takes its share, the rest is the rent (a third) and the boot; the model's
 * load is the manifest's seconds (else half a minute).
 */
export function ringPlan(startSeconds: number, downloadGb: number, loadSeconds = 30): RingPlan {
	const gb = Math.max(0, downloadGb);
	const models = Math.min(Math.max(0, startSeconds) * 0.85, gb * 10);
	const rest = Math.max(60, startSeconds - models);
	return { rent: rest / 3, boot: (rest * 2) / 3, models, load: Math.max(5, loadSeconds), downloadGb: gb };
}

/** The part a stage line of the host layer or of the worker belongs to, and the share of it done when the line says so. */
export function phaseOf(stage: string): { phase: RingPhase; share?: number; again?: boolean; gb?: [number, number] } | null {
	const s = String(stage ?? "");
	if (/another card|another one|was lost/i.test(s)) return { phase: "rent", again: true };
	if (/^Renting/i.test(s)) return { phase: "rent" };
	if (/^(Starting|Preparing)/i.test(s)) return { phase: "boot" };
	const m = /^Loading models(?: · (\d+) ?%)?(?: · ([\d.]+) of ([\d.]+) GB)?/i.exec(s);
	if (m)
		return {
			phase: "models",
			...(m[1] ? { share: Math.min(1, Number(m[1]) / 100) } : {}),
			...(m[2] && m[3] && Number(m[3]) > 0 ? { gb: [Number(m[2]), Number(m[3])] as [number, number] } : {}),
		};
	if (/^(Loading the model|Sending the files|Waiting for the card)/i.test(s)) return { phase: "load" };
	return null;
}

const gb1 = (v: number) => (v >= 10 ? String(Math.round(v)) : v.toFixed(1));

/**
 * The ring of one start: ONE percent that only grows, weighted by the expected time of each part; inside a part it eases
 * on with the clock (or follows the bytes of the models), and stops short of the part's end until the next line comes.
 * A second host after a lost one keeps the percent where it was and fills the rest anew.
 */
export class StartRing {
	private phase = 0;
	private phaseAt: number;
	private share: number | undefined;
	private base = 0;
	private kept = 0;
	private changed = false;
	/** The model's bytes as the card says them (GB done, GB in all): the wait's own words. */
	private gb?: [number, number];
	private source?: () => number | undefined;
	constructor(
		private plan: RingPlan,
		now = Date.now(),
	) {
		this.phaseAt = now;
	}

	/**
	 * The machine's own ring (package A's MachineView.percent, weighted by the host book's measurements) as a floor: the job's
	 * ring and the machine's say the same number, and the job's still only grows.
	 */
	follow(source: () => number | undefined): this {
		this.source = source;
		return this;
	}

	/** A stage line came (the host layer's or the worker's). */
	feed(stage: string, now = Date.now()) {
		const p = phaseOf(stage);
		if (!p) return;
		if (p.again) {
			// the bar keeps its place; what is left fills again from the rent of the next card
			this.base = this.at(now);
			this.phase = 0;
			this.phaseAt = now;
			this.share = undefined;
			this.changed = true;
			return;
		}
		const i = PHASES.indexOf(p.phase);
		if (i !== this.phase) {
			this.phase = i;
			this.phaseAt = now;
			this.share = undefined;
		}
		if (p.share !== undefined) this.share = Math.max(this.share ?? 0, p.share);
		if (p.gb) this.gb = p.gb;
	}

	/** The percent now (0–99: 100 is the model's own progress, which follows). */
	at(now = Date.now()): number {
		const w = PHASES.map((k) => Math.max(1, this.plan[k]));
		const total = w.reduce((a, b) => a + b, 0);
		const before = w.slice(0, this.phase).reduce((a, b) => a + b, 0);
		const e = w[this.phase];
		const eased = 1 - Math.exp(-Math.max(0, now - this.phaseAt) / 1000 / e);
		const inPart = Math.min(0.95, this.share !== undefined ? Math.max(this.share, eased * 0.5) : eased);
		const raw = (before + inPart * e) / total;
		const pct = this.base + raw * (99 - this.base);
		let floor = 0;
		try {
			const f = this.source?.();
			if (typeof f === "number" && Number.isFinite(f)) floor = f;
		} catch {}
		this.kept = Math.max(this.kept, Math.min(99, Math.floor(Math.max(pct, floor))));
		return this.kept;
	}

	/** What is happening now, in the quieter second line. */
	line(): string {
		const k = PHASES[this.phase];
		if (k === "rent") return this.changed ? "The card was changed; renting another one" : "Renting a card";
		if (k === "boot") return "Starting";
		if (k === "models") {
			if (this.gb) return `Downloading the model · ${gb1(this.gb[0])} of ${gb1(this.gb[1])} GB`;
			return this.share !== undefined && this.plan.downloadGb > 0 ? `Downloading the model · ${gb1(this.share * this.plan.downloadGb)} of ${gb1(this.plan.downloadGb)} GB` : "Downloading the model";
		}
		return "Loading the model";
	}
}

/** The calm line under the ring, by what the job makes (its Russian in i18n/ru-1127-owngpu.ts). */
export const calmLine = (kind: "image" | "video" | "audio" | string): string =>
	kind === "video" ? "The card is starting · models are being set up, then your video starts by itself" : kind === "audio" ? "The card is starting · models are being set up, then your sound starts by itself" : "The card is starting · models are being set up, then your picture comes by itself";
