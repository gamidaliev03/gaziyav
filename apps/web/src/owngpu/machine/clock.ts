// The controller's clock: every timer of the own card (lease, idle, start limit, sweep, session limit, destroy back-off)
// goes through this, so the unit tests drive hours in milliseconds with FakeClock.
export interface Clock {
	now(): number;
	set(fn: () => void, ms: number): unknown;
	clear(h: unknown): void;
	sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export class Cancelled extends Error {
	constructor() {
		super("Cancelled");
		this.name = "CancelledError";
	}
}

export const realClock: Clock = {
	now: () => Date.now(),
	set: (fn, ms) => {
		const t = setTimeout(fn, ms);
		(t as { unref?: () => void }).unref?.();
		return t;
	},
	clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
	sleep: (ms, signal) =>
		new Promise<void>((resolve, reject) => {
			if (signal?.aborted) return reject(new Cancelled());
			const t = setTimeout(() => {
				signal?.removeEventListener("abort", onAbort);
				resolve();
			}, ms);
			const onAbort = () => {
				clearTimeout(t);
				reject(new Cancelled());
			};
			signal?.addEventListener("abort", onAbort, { once: true });
		}),
};

/** A clock that moves only when told (tests). `advance()` runs every timer that falls due, in order, letting promises settle between. */
export class FakeClock implements Clock {
	t: number;
	private timers: Array<{ at: number; fn: () => void; id: number }> = [];
	private n = 0;
	constructor(start = Date.UTC(2026, 10, 28, 9, 0, 0)) {
		this.t = start;
	}
	now() {
		return this.t;
	}
	set(fn: () => void, ms: number) {
		const id = ++this.n;
		this.timers.push({ at: this.t + Math.max(0, ms), fn, id });
		return id;
	}
	clear(h: unknown) {
		this.timers = this.timers.filter((x) => x.id !== h);
	}
	sleep(ms: number, signal?: AbortSignal) {
		return new Promise<void>((resolve, reject) => {
			if (signal?.aborted) return reject(new Cancelled());
			const id = this.set(() => {
				signal?.removeEventListener("abort", onAbort);
				resolve();
			}, ms);
			const onAbort = () => {
				this.clear(id);
				reject(new Cancelled());
			};
			signal?.addEventListener("abort", onAbort, { once: true });
		});
	}
	pending() {
		return this.timers.length;
	}
	static async settle(rounds = 20) {
		for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
	}
	async advance(ms: number) {
		const end = this.t + ms;
		await FakeClock.settle();
		for (;;) {
			this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
			const next = this.timers[0];
			if (!next || next.at > end) break;
			this.timers.shift();
			this.t = Math.max(this.t, next.at);
			next.fn();
			await FakeClock.settle();
		}
		this.t = end;
		await FakeClock.settle();
	}
}
