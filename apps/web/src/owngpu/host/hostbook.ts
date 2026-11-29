// The host book (docs/OWN-GPU.md §4, §11): what THIS install measured on each host — the real download speed, the
// seconds of the test picture and of each model's runs, the start, the failures. A host twice as slow as its card's median
// or that failed twice is skipped for a week; a host that could not return itself (`destroy: "none"`) too. Kept in
// own-gpu-hosts.json beside own-gpu.json (no key, no prompt, no file: numbers only).
import fs from "node:fs";
import path from "node:path";

const WEEK = 7 * 24 * 3600 * 1000;
const KEEP = 5;

export interface HostRow {
	card: string;
	/** Measured download speeds, MB/s (the last few). */
	downMBps: number[];
	/** Seconds from rent to ready (the last few). */
	startSeconds: number[];
	/** Seconds of the flight's test picture. */
	testSeconds: number[];
	failures: Array<{ at: number; why: string }>;
	/** The host could not return itself: skipped until this time. */
	unguardedUntil?: number;
	lastUsed?: number;
}

export interface BookData {
	v: 1;
	hosts: Record<string, HostRow>;
	/** Seconds per run measured on this install: model → card class → the last few. */
	seconds: Record<string, Record<string, number[]>>;
	/** Models that made a result on this install (the flight, the first real jobs): model → when. */
	proven: Record<string, number>;
	/** The flight's last result: three lines and when. */
	flight?: { at: number; ok: boolean; lines: string[]; usd: number };
	/** The models' volume (Vast local volume): which machine holds it, until when it is kept after OFF, its storage price. */
	volume?: { id?: string; name: string; machine: string; host: string; card: string; cls: string; sizeGb: number; storageUsdGbMonth?: number; until?: number; inUse?: boolean; createdAt: number };
	/** How often a kept card started again (real run 3: Vast gives its GPU away within minutes): counts and the last time. */
	keptRestarts?: { ok: number; failed: number; at: number };
}

const median = (xs: number[]) => {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const push = (xs: number[], x: number) => {
	xs.push(x);
	while (xs.length > KEEP) xs.shift();
};

export class HostBook {
	data: BookData;
	constructor(
		private readonly file: string | null,
		data?: BookData,
	) {
		this.data = data ?? HostBook.read(file);
	}

	static read(file: string | null): BookData {
		const empty: BookData = { v: 1, hosts: {}, seconds: {}, proven: {} };
		if (!file) return empty;
		try {
			const j = JSON.parse(fs.readFileSync(file, "utf8"));
			if (j && typeof j === "object" && j.v === 1) return { ...empty, ...j };
		} catch {}
		return empty;
	}

	keptRestart(ok: boolean, now: number): void {
		const k = (this.data.keptRestarts ??= { ok: 0, failed: 0, at: 0 });
		if (ok) k.ok++;
		else k.failed++;
		k.at = now;
		this.save();
	}

	save(): void {
		if (!this.file) return;
		try {
			fs.mkdirSync(path.dirname(this.file), { recursive: true });
			const tmp = `${this.file}.tmp`;
			fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
			fs.renameSync(tmp, this.file);
		} catch {}
	}

	private row(host: string, card = ""): HostRow {
		const r = (this.data.hosts[host] ??= { card, downMBps: [], startSeconds: [], testSeconds: [], failures: [] });
		if (card) r.card = card;
		return r;
	}

	/** The median measured download speed of a host (MB/s), or undefined. */
	downMBps(host: string): number | undefined {
		const r = this.data.hosts[host];
		return r?.downMBps.length ? median(r.downMBps) : undefined;
	}

	/** The median speed of every host with this card that was measured. */
	cardMedianMBps(card: string): number {
		return median(
			Object.values(this.data.hosts)
				.filter((r) => r.card === card && r.downMBps.length)
				.map((r) => median(r.downMBps)),
		);
	}

	/** Skip this host now: two failures within a week, twice as slow as its card's median, or it could not return itself. */
	skip(host: string, card: string, now = Date.now()): boolean {
		const r = this.data.hosts[host];
		if (!r) return false;
		if (r.unguardedUntil && r.unguardedUntil > now) return true;
		const recent = r.failures.filter((f) => now - f.at < WEEK);
		// a host that failed to start twice this week, or cannot give its card back by itself: left out; no speed rule
		// (29.11 «пороги не нужны»: a slower line only ranks later)
		void card;
		return recent.length >= 2;
	}

	/** A host with measured, healthy numbers and no recent failure. */
	good(host: string, now = Date.now()): boolean {
		const r = this.data.hosts[host];
		if (!r?.downMBps.length) return false;
		return !r.failures.some((f) => now - f.at < WEEK) && !this.skip(host, r.card, now);
	}

	failed(host: string, card: string, why: string, now = Date.now()): void {
		const r = this.row(host, card);
		r.failures.push({ at: now, why });
		r.failures = r.failures.filter((f) => now - f.at < WEEK).slice(-10);
		this.save();
	}

	unguarded(host: string, card: string, now = Date.now()): void {
		this.row(host, card).unguardedUntil = now + WEEK;
		this.save();
	}

	measured(host: string, card: string, m: { downMBps?: number; startSeconds?: number; testSeconds?: number }, now = Date.now()): void {
		const r = this.row(host, card);
		if (m.downMBps && m.downMBps > 0) push(r.downMBps, Math.round(m.downMBps * 10) / 10);
		if (m.startSeconds && m.startSeconds > 0) push(r.startSeconds, Math.round(m.startSeconds));
		if (m.testSeconds && m.testSeconds > 0) push(r.testSeconds, Math.round(m.testSeconds * 10) / 10);
		r.lastUsed = now;
		this.save();
	}

	/** A run of `model` on a card class took `seconds` of GPU: the price uses the median once there is one. */
	ran(model: string, cls: string, seconds: number, now = Date.now()): void {
		if (!(seconds > 0)) return;
		push(((this.data.seconds[model] ??= {})[cls] ??= []), Math.round(seconds * 10) / 10);
		this.data.proven[model] ??= now;
		this.save();
	}

	/** This install's median seconds for a model on a class, or undefined (then the manifest's number stands). */
	seconds(model: string, cls: string): number | undefined {
		const xs = this.data.seconds[model]?.[cls];
		return xs?.length ? median(xs) : undefined;
	}

	/** The median rent → ready seconds over every host of this card, or undefined. */
	startSeconds(card?: string): number | undefined {
		const xs = Object.values(this.data.hosts)
			.filter((r) => !card || r.card === card)
			.flatMap((r) => r.startSeconds);
		return xs.length ? median(xs) : undefined;
	}

	flight(result: BookData["flight"]): void {
		this.data.flight = result;
		this.save();
	}
}
