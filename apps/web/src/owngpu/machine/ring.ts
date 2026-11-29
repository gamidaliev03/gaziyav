// only grows, from the press of Generate until the model runs. Weighted by the expected time of each stage — renting and
// boot from the host book's last measurements, the models by bytes done, the load by the manifest's seconds — so that it
// moves evenly. A second host taken mid-start never moves it back: the ring keeps its place and the rest of the way is
// spread over the new host's stages. Pure but for the clock.
export type RingStage = "rent" | "boot" | "models" | "load";
const ORDER: RingStage[] = ["rent", "boot", "models", "load"];

export interface RingTimes {
	rent: number;
	boot: number;
	models: number;
	load: number;
}

/** A time-based stage: linear to 90 % at its expected time, then creeping towards 99 % (never stands still, never ends early). */
export function timeShare(elapsedS: number, expectedS: number): number {
	if (!(expectedS > 0)) return 1;
	const t = Math.max(0, elapsedS);
	if (t <= expectedS) return (0.9 * t) / expectedS;
	return 0.9 + 0.09 * (1 - Math.exp(-(t - expectedS) / expectedS));
}

export class Ring {
	private base = 0;
	private span = 100;
	private pct = 0;
	private stage: RingStage = "rent";
	private since: number;
	private bytes: { done: number; total: number } | null = null;
	done = false;

	constructor(
		private readonly now: () => number,
		private times: RingTimes,
		first: RingStage = "rent",
	) {
		this.since = now();
		this.stage = first;
		// stages before `first` are not part of this ring (a machine already up: only the models and the load)
		for (const s of ORDER.slice(0, ORDER.indexOf(first))) this.times = { ...this.times, [s]: 0 };
	}

	/** Which stage runs and since when (ms). */
	get at(): { stage: RingStage; since: number; expected: number } {
		return { stage: this.stage, since: this.since, expected: this.times[this.stage] };
	}

	/** The stage now running. A stage never goes back (a later call for an earlier stage is ignored). */
	enter(stage: RingStage): void {
		if (ORDER.indexOf(stage) < ORDER.indexOf(this.stage)) return;
		if (stage !== this.stage) {
			this.stage = stage;
			this.since = this.now();
			this.bytes = null;
		}
	}

	/** The models' bytes so far (the models stage moves by bytes once the worker says how many). */
	models(done: number, total: number): void {
		this.enter("models");
		if (total > 0) this.bytes = { done: Math.max(0, Math.min(done, total)), total };
	}

	/** Another host is taken: the ring stays where it is; the rest of the way is the new host's stages. */
	again(times?: Partial<RingTimes>): void {
		this.value();
		this.base = this.pct;
		this.span = Math.max(0, 100 - this.pct);
		this.times = { ...this.times, ...(times ?? {}) };
		this.stage = "rent";
		this.since = this.now();
		this.bytes = null;
	}

	/** The expected seconds of the load stage are known later (the job's model): set them before it starts. */
	setLoad(seconds: number): void {
		if (ORDER.indexOf(this.stage) < ORDER.indexOf("load")) this.times = { ...this.times, load: Math.max(0, seconds) };
	}

	finish(): void {
		this.done = true;
		this.pct = 100;
	}

	/** The whole percent now (0–100), never lower than the last one read. */
	value(): number {
		if (this.done) return 100;
		const total = ORDER.reduce((a, s) => a + Math.max(0, this.times[s]), 0);
		if (total <= 0) return this.pct;
		let doneS = 0;
		for (const s of ORDER) {
			if (s === this.stage) break;
			doneS += Math.max(0, this.times[s]);
		}
		const w = Math.max(0, this.times[this.stage]);
		const share = this.stage === "models" && this.bytes ? Math.min(0.99, this.bytes.done / this.bytes.total) : timeShare((this.now() - this.since) / 1000, w);
		const raw = this.base + (this.span * (doneS + w * share)) / total;
		this.pct = Math.max(this.pct, Math.min(99, Math.floor(raw)));
		return this.pct;
	}
}
