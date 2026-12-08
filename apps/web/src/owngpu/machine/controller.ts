// The own card's controller (docs/OWN-GPU.md §5, §7): one machine at a time per install.
//   off → renting → booting → ready ⇄ busy → idle → returning → off, plus failed with its sentence.
// Renting: the balance and the daily cap are checked, the intent goes to the ledger (fsync) BEFORE the rent call, the
// offers are tried in score order (a taken one is skipped, a failed start is destroyed and the next one taken, twice).
// Booting: the host is polled until the instance runs and has its mapped port; the keyed handshake pins the machine's
// certificate; the app's own worker bundle goes up; the worker's health is polled until ready. Packs are fetched when
// a job asks for them, with their progress as stage lines. While a machine exists: the lease every 30 s, the idle
// return, the session limit, the day cap. Every timer runs on the injected Clock.
import crypto from "node:crypto";
import fs from "node:fs";
import type { Readable } from "node:stream";
import { StudioError } from "@/studio/server/errors";
import type { HostBook } from "../host/hostbook";
import { CLASS_CARDS, classCovers, LIMITS, rankOffers, startCost } from "../host/offers";
import { type Boot, type CardClass, type Host, HostError, type Live, type Need as HostNeed, type Offer } from "../host/types";
import { type Addr, type Answer, type Link, type RoadOptions, toResponse } from "../transport/client";
import { sha256File } from "../transport/files";
import { Cancelled, type Clock } from "./clock";
import { balanceNeeded, destroyBackoffMs, G, W } from "./guards";
import type { Ledger, SessionRec } from "./ledger";
import { Ring, type RingTimes } from "./ring";
import { sessionUsd } from "./session";
import { CARD_WORDS, cardWords, myMachineWords } from "../words";

export interface MachineView {
	state: "off" | "renting" | "booting" | "ready" | "busy" | "idle" | "returning" | "failed";
	stage?: string;
	/** The start's ring (§11): one whole percent 0–100 that only grows, while the card is rented, boots and loads models. */
	percent?: number;
	card?: string;
	usdHour?: number;
	since?: number;
	sessionUsd?: number;
	idleReturnsAt?: number;
	words?: string;
	/** The class of the card that is on (light / fast / big). */
	cls?: CardClass;
}
export interface OwnPrefs {
	card: "auto" | CardClass;
	hosts: "datacenter" | "verified";
	idleMinutes: 2 | 5 | 10 | 20;
	dayCapUsd: number;
	/** The hourly ceiling of each class (§4: one number per class in the row's settings); no offer above it is rented. */
	capUsdHour: Record<CardClass, number>;
	/** The cheap seat (§14.5): interruptible cards, off by default; a card cut off mid-job is replaced by itself. */
	economy?: boolean;
	/**
	 * Keep the models on the card's disk this many hours after it is turned off (the owner, 28.11): the instance is
	 * STOPPED (no GPU billing, its disk billed as storage) and destroyed by itself when the time runs out. 0: destroy.
	 */
	keepHours?: 0 | 1 | 2 | 6 | 24;
	/**
	 * The card's mode (the owner, 28.11): «auto» turns on with a job and goes back after the idle time; «hold» stays on
	 * with its models until it is turned off (the day cap and the hourly ceiling still hold); «off»: no card at all.
	 */
	mode?: "auto" | "hold" | "off";
	/** The card the owner picked when turning the card on (real run 2, 28.11), e.g. «RTX 4090»; none: the app's choice. */
	cardName?: string;
	/** The card picked per project (its id → the card's name): the next start in that project takes it. */
	cardByProject?: Record<string, string>;
	/** The models on a Vast volume instead of the stopped card's own disk (off: the disk; never both). */
	volume?: boolean;
	/** The idle reminder while ON (minutes without a job), and whether an unanswered one turns the card off. */
	remindMinutes?: 5 | 10 | 20;
	autoOff?: boolean;
	/** «Room for all models» (one press in the row): the disk holds the whole list instead of the default. */
	diskAll?: boolean;
	/** The own-card models each project already used (its id → model ids): the default disk keeps room for them. */
	usedByProject?: Record<string, string[]>;
}
/** Dollars an hour a card of each class may cost at most (§4 defaults). */
export const CAP_USD_HOUR: Record<CardClass, number> = {
	light: 0.6,
	fast: 1.2,
	big: 2.5,
};
export const DEFAULT_PREFS: OwnPrefs = {
	card: "auto",
	hosts: "verified",
	idleMinutes: 5,
	dayCapUsd: 0,
	capUsdHour: { ...CAP_USD_HOUR },
	mode: "auto",
};

/** What a job asks of the machine (§8), plus two optional additions: `also` (lighter classes the model runs on, tried when none of `cls` is free) and `giveBack` («and give back»: a 2 min idle). */
export interface MachineNeed {
	model: string;
	cls: CardClass;
	packs: string[];
	downloadGb: number;
	also?: CardClass[];
	/** Seconds the model takes to load once its packs are there (the manifest's figure): the ring's last stage. */
	loadSeconds?: number;
	/** The packs of each class the model runs on: the machine's class decides which build is loaded (a big card that
	 * is already on takes a fast job with the big card's build, a light card the light build). */
	packsBy?: Partial<Record<CardClass, { packs: string[]; downloadGb: number }>>;
	/** The disk the app chose for this project (every model it may use + ComfyUI + headroom); else diskFor(). */
	diskGb?: number;
	/** Wish 163: the classes to start, cheapest first («Auto»: those that run every model of the need in a sensible time). */
	order?: CardClass[];
	/** What a card must have for the need's models (memory for a backend that cannot stream, RAM, time). */
	fit?: { minVramGb?: number; ramGbAt?: (vramGb: number) => number; slowOn?: (card: string, vramGb: number) => boolean };
}
export interface EnsureOptions {
	signal?: AbortSignal;
	onStage?: (s: string) => void;
	/** The start's ring (§11): the whole percent, only growing, while the card starts and its models load. */
	onPercent?: (pct: number) => void;
	giveBack?: boolean;
	/** The flight: a shortened lease on the machine. */
	leaseSeconds?: number;
	/** The user pressed for it (the switch, «Warm up»): a held failure does not stop it. */
	byHand?: boolean;
	flight?: boolean;
}

/** The road to the worker (transport/client.ts + files.ts); injected so the state machine is tested without sockets. */
export interface Road {
	hello(addr: Addr, token: string, o?: RoadOptions): Promise<{ fp: string; v?: string }>;
	json<T = Record<string, unknown>>(link: Link, method: string, p: string, body?: unknown, o?: RoadOptions): Promise<T>;
	send(
		link: Link,
		method: string,
		p: string,
		o?: RoadOptions & {
			headers?: Record<string, string>;
			body?: Buffer | string | Readable;
		},
	): Promise<Answer>;
	upload(link: Link, file: string, sha: string, o?: RoadOptions): Promise<number>;
	download(link: Link, jobId: string, n: number, dest: string, o?: RoadOptions & { expect?: string }): Promise<number>;
}

export interface WorkerBundle {
	/** The worker tarball the bootstrap takes in its one PUT /bundle. */
	file: string;
	sha256: string;
	/** The public base image, pinned by digest. */
	image: string;
	/** The image's command: `python3 -c "import zlib,base64;exec(…)"` (≤ 4048 characters). */
	boot: string;
	version?: string;
}

export interface Deps {
	diskPlan?: (cls: CardClass) => number;
	/** The idle reminder for the shell's notification (minutes idle, the card's rate). */
	emitRemind?: (minutes: number, usdHour: number) => void;
	/** OFF as the owner's switch does it (an unanswered reminder). */
	turnOff?: () => Promise<unknown>;
	/** The models' volume size for a card of this class: only what the project uses now (pay as you grow). */
	volumePlan?: (cls: CardClass) => number;
	/** A job asked for this model (the project's «already used» list for the disk). */
	onModel?: (model: string) => void;
	host: Host;
	ledger: Ledger;
	book: HostBook;
	clock: Clock;
	road: Road;
	bundle: () => WorkerBundle;
	prefs: () => OwnPrefs;
	/** Each change of the view (the shell's power-save blocker and quit hand-off listen through index.ts). */
	emit?: (m: MachineView, busy: boolean) => void;
	/** The user's own Hugging Face key for gated weights (Settings → Services), handed to the worker with the packs. */
	hfToken?: () => string | null;
	log?: (line: string) => void;
}

type Health = {
	member?: boolean;
	crew?: unknown;
	ready?: boolean;
	destroy?: string;
	packs?: Record<string, { state?: string; done?: number; total?: number; words?: string; seconds?: number; mbps?: number }>;
	v?: string;
	gpu?: string;
	vramMb?: number;
	cls?: string;
	words?: string;
};

/** The card can't be used and the job should be made again elsewhere (C re-runs it on a new machine). */
export class OwnLost extends StudioError {
	readonly lost = true;
	constructor(words: string) {
		super(words, { plain: true, transient: true });
	}
}
const words = (w: string) => new StudioError(w, { plain: true });
class BootFail extends Error {}
class PackFail extends Error {}

const SAFE_CLASSES: CardClass[] = ["light", "fast", "big"];

export function diskFor(downloadGb: number, cls: CardClass): number {
	// the first job does not decide the session: the models of the next jobs land on the same disk (a few cents an hour)
	const min = cls === "big" ? 150 : 100;
	return Math.min(400, Math.max(min, Math.ceil(downloadGb * 1.4 + 40)));
}

const STOP_WORDS: Record<string, string> = {
	idle: "no job came",
	quit: "Gaziyav was closing",
	sleep: "the Mac went to sleep",
	cap: "today's limit",
};

/** The models' volume name: letters and digits only (real run 8: «gz-1a06f09e-models» was refused as an invalid name). */
export const volumeName = (install: string) => `gz${install.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24)}models`;

/** Where the models' volume is mounted on the card (the worker's GZ_VOLUME). */
export const VOLUME_PATH = "/data";

export class Controller {
	phase: MachineView["state"] = "off";
	stage?: string;
	words?: string;
	rec?: SessionRec;
	link?: Link;
	cls?: CardClass;
	offer?: Offer;
	packsReady = new Set<string>();
	jobs = new Set<string>();
	unguarded = false;
	giveBack = false;
	leaseSeconds = G.leaseSeconds;
	/** The flight stops renewing on purpose (§11). */
	leasePaused = false;
	private renewal?: Promise<unknown>;
	lastContact = 0;
	idleAt?: number;
	capPending = false;
	lastOffers = new Map<CardClass, Offer[]>();
	/**
	 * What the last start saw, step by step, for the diagnostics of the first real flights (no secrets): the instance's
	 * states and its mapped port, each handshake attempt's error, the bundle's answer, the worker's health words, the
	 * download speed of the models.
	 */
	bootTrace: string[] = [];
	/** The address the last start knocked on, and the instance's own log when that start failed (its last lines). */
	bootAddr?: string;
	bootLog = "";
	/** When a start last failed on every try: no job rents again by itself until the user presses (never a loop). */
	failedAt = 0;
	failedWords = "";
	/** One sentence in the row when a start could not even begin (the switch's own refusals): the trace keeps it too. */
	tell(line: string): void {
		if (!line) return;
		this.trace(`not started: ${line}`);
		this.words = line;
		this.set(this.phase);
	}
	/** A line of a job's own timing (queued, model load, run on the card) into the trace the row and status show. */
	note(line: string): void {
		this.trace(line);
	}
	/** Clears the failure latch (the user turned the card on, changed the mode or the key). */
	clearFailure(): void {
		this.failedAt = 0;
		this.failedWords = "";
	}
	/** Offers Vast refused as taken during this start: never searched again in it (real run 7: the same one 25 times). */
	private refusedOffers = new Set<string>();
	/** Set while the start asks for the relaxed tier (line and disk lower; CUDA and reliability floors stay). */
	private relaxed = false;
	/** Who stopped the start running now (release's why): the owner's switch says nothing, the rest one line. */
	private stopWhy?: string;
	/** Why the last start on a host failed (the sentence of the start when every try failed). */
	lastBootWhy = "";
	private trace(line: string) {
		const t = Math.round((this.d.clock.now() - (this.rec?.rentedAt ?? this.rec?.createdAt ?? this.d.clock.now())) / 1000);
		const last = this.bootTrace.at(-1);
		if (last && last.endsWith(line)) return;
		this.bootTrace.push(`+${t}s ${line}`);
		if (this.bootTrace.length > 40) this.bootTrace.splice(0, this.bootTrace.length - 40);
	}
	/** Why the card last went on or off by itself or by hand (the charging switch's quiet line). */
	turned?: {
		on: boolean;
		why: "job" | "user" | "check" | "idle" | "quit" | "sleep" | "cap" | "lost" | "failed";
		at: number;
	};
	private timers: Record<"lease" | "idle" | "max" | "sweep" | "redestroy" | "ring", unknown> = {
		lease: null,
		idle: null,
		max: null,
		sweep: null,
		redestroy: null,
		ring: null,
	};
	/** The start's ring while a card starts or its models load (§11). */
	ring?: Ring;
	private ringShown = -1;
	private percentListeners = new Set<(p: number) => void>();
	private starting?: Promise<void>;
	private startAbort?: AbortController;
	private waiters = 0;
	private releasing?: Promise<void>;
	private sweeping = false;
	private stageListeners = new Set<(s: string) => void>();
	private listeners = new Set<(m: MachineView) => void>();

	constructor(readonly d: Deps) {}

	// ───────────────────────── the view ─────────────────────────

	view(): MachineView {
		const now = this.d.clock.now();
		const v: MachineView = { state: this.phase };
		if (this.stage && (["renting", "booting", "returning"].includes(this.phase) || this.ring)) v.stage = this.stage;
		if (this.ring && !this.ring.done) v.percent = this.ring.value();
		if (this.offer && this.rec) {
			v.card = this.offer.card;
			v.usdHour = this.offer.usdHour;
			v.since = this.rec.rentedAt ?? this.rec.createdAt;
			v.sessionUsd = this.rec.rentedAt ? sessionUsd(this.rec, now) : 0;
		}
		if (this.idleAt && ["ready", "idle"].includes(this.phase)) v.idleReturnsAt = this.idleAt;
		if (this.words) v.words = this.words;
		if (this.cls && this.rec) v.cls = this.cls;
		return v;
	}

	on(cb: (m: MachineView) => void): () => void {
		this.listeners.add(cb);
		return () => this.listeners.delete(cb);
	}

	private set(phase: MachineView["state"], stage?: string) {
		this.phase = phase;
		this.stage = stage;
		if (stage) for (const f of this.stageListeners) f(stage);
		const v = this.notify();
		this.d.emit?.(v, this.jobs.size > 0);
	}

	/** The page's listeners (onMachine) get the view; the shell only on a change of phase. */
	private notify(): MachineView {
		const v = this.view();
		for (const f of this.listeners) {
			try {
				f(v);
			} catch {}
		}
		return v;
	}

	private say(stage: string) {
		this.set(this.phase, stage);
	}

	// ───────────────────────── the start's ring (§11) ─────────────────────────

	private ringTimes(need: MachineNeed, offer?: Offer): RingTimes {
		const book = this.d.book;
		const mbps = (offer ? (book.downMBps(offer.host) ?? 0) * 8 || offer.downMbps : 0) || 1500;
		if (this.manual)
			return {
				rent: 1,
				boot: 4,
				models: need.packs.length && need.downloadGb > 0 ? (need.downloadGb * 8000) / 400 : 0,
				load: need.loadSeconds ?? (need.packs.length ? 20 : 0),
			};
		return {
			rent: 15,
			boot: (offer ? book.startSeconds(offer.card) : undefined) ?? book.startSeconds() ?? 150,
			models: need.packs.length && need.downloadGb > 0 ? (need.downloadGb * 8000) / mbps : 0,
			load: need.loadSeconds ?? (need.packs.length ? 20 : 0),
		};
	}

	private ringBegin(r: Ring) {
		this.ring = r;
		this.ringShown = -1;
		this.ringTick();
	}

	private ringTick() {
		this.clearTimer("ring");
		const r = this.ring;
		if (!r) return;
		// the model's load has run three times its expected time: the model's own progress takes over (C's job card)
		const at = r.at;
		if (!r.done && at.stage === "load" && this.d.clock.now() - at.since > Math.max(10, at.expected * 3) * 1000) r.finish();
		const p = r.value();
		if (p !== this.ringShown) {
			this.ringShown = p;
			for (const f of this.percentListeners) {
				try {
					f(p);
				} catch {}
			}
			this.notify();
		}
		if (r.done) {
			this.ring = undefined;
			this.percentListeners.clear();
			if (this.stage && ["ready", "busy", "idle"].includes(this.phase)) this.stage = undefined;
			this.notify();
			return;
		}
		this.timers.ring = this.d.clock.set(() => this.ringTick(), 1000);
	}

	/** The start ended: a full ring (ok) or no ring at all (failed, cancelled). */
	private ringEnd(ok: boolean) {
		const r = this.ring;
		if (!r) return;
		if (ok) {
			r.finish();
			this.ringTick();
		} else {
			this.clearTimer("ring");
			this.ring = undefined;
			this.percentListeners.clear();
		}
	}

	/** The card is up with the job's packs: the model's load is the ring's last stage (or the ring is full). */
	private ringReady(need: MachineNeed, onStage?: (s: string) => void) {
		const r = this.ring;
		if (!r) return;
		const load = need.loadSeconds ?? (need.packs.length ? 20 : 0);
		if (load > 0) {
			r.setLoad(load);
			r.enter("load");
			onStage?.("Loading the model");
			for (const f of this.stageListeners) if (f !== onStage) f("Loading the model");
			this.stage = "Loading the model";
			this.ringTick();
		} else this.ringEnd(true);
	}

	/** «My machine» (§14.2): a computer that is not rented — no offers, no bundle, no session limit, no bill. */
	get manual(): boolean {
		return this.d.host.manual === true;
	}

	isUp(): boolean {
		return !!this.link && !!this.rec && ["ready", "busy", "idle"].includes(this.phase);
	}

	/** A machine exists at the host now (or may: renting, returning). */
	exists(): boolean {
		return !!this.rec || !!this.starting;
	}

	// ───────────────────────── the guards before money ─────────────────────────

	/** The day's cap with what is about to be spent (a download's traffic, a restart): over it → one sentence, nothing done. */
	checkSpend(extraUsd: number): void {
		const cap = this.d.prefs().dayCapUsd;
		const live = this.rec?.rentedAt ? sessionUsd(this.rec, this.d.clock.now()) : 0;
		if (cap > 0 && this.d.ledger.today(this.d.clock.now()) + live + Math.max(0, extraUsd) >= cap) throw words(W.dayCap(cap));
	}

	checkCap(): void {
		const cap = this.d.prefs().dayCapUsd;
		if (cap > 0 && this.d.ledger.today(this.d.clock.now()) >= cap) throw words(W.dayCap(cap));
	}

	// ───────────────────────── ensure ─────────────────────────

	async ensureMachine(need: MachineNeed, o: EnsureOptions = {}): Promise<void> {
		if (!this.d.host.key()) throw words(W.noKey);
		// «off» means off: a job does not start a card (the row's mode turns it on); the row's «Check» is the exception
		if (this.d.prefs().mode === "off" && !o.flight && !this.exists()) throw words(W.modeOff);
		// a start that failed is not tried again by the next job on the owner's money: the same sentence, nothing rented
		if (!o.flight && !o.byHand && !this.exists() && this.failedAt && this.d.clock.now() - this.failedAt < G.failedHoldMs)
			throw words(this.failedWords || W.notStarted);
		this.checkCap();
		if (o.giveBack) this.giveBack = true;
		if (need.model && need.model !== "warm-up") this.d.onModel?.(need.model);
		if (!this.exists())
			this.turned = {
				on: true,
				why: o.flight ? "check" : need.model === "warm-up" ? "user" : "job",
				at: this.d.clock.now(),
			};
		const onPercent = o.onPercent;
		if (onPercent) this.percentListeners.add(onPercent);
		try {
			await this.ensureRounds(need, o);
		} catch (error) {
			if (onPercent) this.percentListeners.delete(onPercent);
			// nobody waits for the ring any more and nothing starts: it goes
			if (!this.starting && this.ring) this.ringEnd(false);
			throw error;
		}
		// no ring ran (the card was up with the packs): the listener goes at once; else it stays until the ring is full
		if (onPercent && !this.ring) this.percentListeners.delete(onPercent);
	}

	private async ensureRounds(need: MachineNeed, o: EnsureOptions): Promise<void> {
		for (let round = 0; round < 4; round++) {
			if (o.signal?.aborted) throw new Cancelled();
			if (this.releasing) await this.releasing.catch(() => {});
			if (this.isUp() && this.cls) {
				// a computer of one's own takes every model it is asked (out of memory is said on the job, §12)
				// a lighter class the model also runs on (its own build, need.also) is as good as its own class for this job
				// a job runs on the card that is ON whenever its model has a build for that card (the pick and the full build's class
				// are for starting a card, never a reason to refuse the one that is on: real run, build 13)
				const memOk = !need.fit?.minVramGb || !this.offer?.vramMb || this.offer.vramMb / 1024 >= need.fit.minVramGb - 0.5;
				// a card picked by name is THE card: everything that fits its memory runs on it (never rented, then refused)
				const picked = !!this.d.prefs().cardName && this.offer?.card === this.d.prefs().cardName;
				if (this.manual || (memOk && (picked || classCovers(this.cls, need.cls) || (need.also ?? []).includes(this.cls) || !!need.packsBy?.[this.cls]))) {
					try {
						await this.loadPacks(need, o);
						return;
					} catch (error) {
						if (!(error instanceof PackFail) || round > 0 || this.manual) throw error instanceof PackFail ? words(cardWords(error.message, W.packs)) : error;
						// a host whose line or disk failed the packs: once more on another one
						if (this.offer) this.d.book.failed(this.offer.host, this.offer.card, "packs", this.d.clock.now());
						if (this.jobs.size) throw words(W.packs);
						await this.release("user");
						this.ring?.again(this.ringTimes(need));
						continue;
					}
				}
				// ONE card per session (the owner, 28.11: zero failures from switching): the card that is on is never given
				// back for a job; a model with no build for it says so in one line
				throw words(W.doesNotFit(this.offer?.card ?? "this card"));
			}
			if (!this.starting) {
				if (!this.ring) this.ringBegin(new Ring(() => this.d.clock.now(), this.ringTimes(need)));
				this.startAbort = new AbortController();
				const run = this.start(need, o, this.startAbort.signal);
				this.starting = run.finally(() => {
					this.starting = undefined;
				});
			}
			await this.waitStart(o);
		}
		throw words(W.notStarted);
	}

	private async waitStart(o: EnsureOptions): Promise<void> {
		const run = this.starting;
		if (!run) return;
		this.waiters++;
		const onStage = o.onStage;
		if (onStage) {
			this.stageListeners.add(onStage);
			if (this.stage) onStage(this.stage);
		}
		let onAbort: (() => void) | undefined;
		try {
			await new Promise<void>((resolve, reject) => {
				run.then(resolve, reject);
				if (o.signal) {
					onAbort = () => {
						reject(new Cancelled());
						// the last one waiting went away and nothing runs: the start stops and gives the machine back
						if (this.waiters <= 1 && this.jobs.size === 0) this.startAbort?.abort();
					};
					if (o.signal.aborted) onAbort();
					else o.signal.addEventListener("abort", onAbort, { once: true });
				}
			});
		} finally {
			this.waiters--;
			if (onStage) this.stageListeners.delete(onStage);
			if (onAbort) o.signal?.removeEventListener("abort", onAbort);
		}
	}

	private hostNeed(cls: CardClass, need: MachineNeed): HostNeed {
		const p = this.d.prefs();
		return {
			cls,
			diskGb: this.diskOf(need, cls),
			downloadGb: need.downloadGb,
			datacenterOnly: false,
			capUsdHour: this.capFor(cls),
			...(p.economy ? { economy: true } : {}),
			...((p.keepHours ?? 1) > 0 ? { keep: true } : {}),
			...(this.machineOnly ? { machine: this.machineOnly } : {}),
			...(this.relaxed ? { relaxed: true } : {}),
			...(p.cardName && !this.pickOff && p.card === cls ? { card: p.cardName } : {}),
			...(!(p.cardName && p.card === cls) && need.fit?.minVramGb ? { minVramMb: Math.round(need.fit.minVramGb * 1000) } : {}),
			...(!(p.cardName && p.card === cls) && need.fit?.ramGbAt ? { ramGbAt: need.fit.ramGbAt } : {}),
			...(!(p.cardName && p.card === cls) && need.fit?.slowOn ? { slowOn: need.fit.slowOn } : {}),
		};
	}

	/** The disk of a card: the job's own figure, else the app's plan for the project (every model it may use), never less than this job needs. */
	diskOf(need: MachineNeed, cls: CardClass): number {
		// the disk this job's models need (+ a fifth), never the whole project plan: a 500 GB plan left one card of the free-
		// first use, and the row's «Room for all models» still asks for the big disk when he wants it
		const own = diskFor(need.downloadGb, cls);
		const wanted = need.diskGb && need.diskGb > 0 && this.d.prefs().diskAll ? need.diskGb : 0;
		return Math.max(own, wanted, Math.ceil(need.downloadGb * 1.2 + 20));
	}

	/** The class's hourly ceiling: the row's number, else the default of §4. */
	capFor(cls: CardClass): number {
		const n = Number(this.d.prefs().capUsdHour?.[cls]);
		return Number.isFinite(n) && n > 0 ? n : CAP_USD_HOUR[cls];
	}

	/** Set while the start looks past the owner's pick (none of it free now). */
	private pickOff = false;
	private classesFor(need: MachineNeed): CardClass[] {
		const p = this.d.prefs();
		// a card picked by name is THE card (29.11: he picked an RTX 3090 and a RTX PRO 6000 at $1.29/h was rented): its
		// own class, whatever the project's heaviest model wants; a model that does not fit it is dark in the lists
		if (p.cardName && p.card !== "auto") return [p.card];
		if (p.card !== "auto" && !this.pickOff) return [classCovers(p.card, need.cls) ? p.card : need.cls];
		// wish 163: every class runs the same flagship files; «Auto» starts the cheapest class that runs the need's models
		// in a sensible time, then the larger ones (the 96 GB card only when nothing smaller does)
		if (need.order?.length) return need.order;
		const list = [need.cls, ...(need.also ?? []).filter((c) => SAFE_CLASSES.includes(c) && c !== need.cls)];
		return [...new Set(list)];
	}

	/** The offers for a class, ranked; remembered for startEstimate(). */
	async offersFor(cls: CardClass, need: MachineNeed, o: { fresh?: boolean } = {}): Promise<Offer[]> {
		const hn = this.hostNeed(cls, need);
		const raw = await this.d.host.offers(hn, o);
		// «My machine» is the one offer there is: nothing to filter or rank
		const ranked = this.manual ? raw : rankOffers(raw, hn, this.d.book, this.d.clock.now());
		this.lastOffers.set(cls, ranked);
		return ranked;
	}

	/** The cheapest offer that would fit but for the hourly ceiling (for the sentence), or null. */
	private async cheapestAbove(cls: CardClass, need: MachineNeed): Promise<{ cls: CardClass; usdHour: number } | null> {
		const hn = { ...this.hostNeed(cls, need), capUsdHour: 1000 };
		const ranked = rankOffers(await this.d.host.offers(hn), hn, this.d.book, this.d.clock.now());
		const usd = ranked.reduce((m, o) => Math.min(m, o.usdHour), Number.POSITIVE_INFINITY);
		return Number.isFinite(usd) && usd > this.capFor(cls) ? { cls, usdHour: usd } : null;
	}

	/** The offers of the start itself: Vast busy (429 after the host's own waits) is waited out, never the end of a start. */
	private async startOffers(cls: CardClass, need: MachineNeed, signal: AbortSignal): Promise<Offer[]> {
		for (let i = 0; ; i++) {
			try {
				// «Auto» never rents above the class's hourly ceiling (a $9.73 card for a 20-minute job is a surprise); a card he
				// picked by name is taken at its price. The list shows every card either way.
				const named = !!this.hostNeed(cls, need).card;
				const under = (x: Offer) => named || x.usdHour <= this.capFor(cls);
				let list = (await this.offersFor(cls, need, { fresh: true })).filter((x) => !this.refusedOffers.has(x.id) && under(x));
				this.trace(`offers for ${cls}${this.d.prefs().cardName ? ` (${this.d.prefs().cardName})` : ""}: ${list.length} fitting`);
				if (!list.length) {
					// a start never dies on an empty strict list: the line and the disk relaxed (CUDA and reliability stay)
					this.relaxed = true;
					try {
						list = (await this.offersFor(cls, need, { fresh: true })).filter((x) => !this.refusedOffers.has(x.id) && under(x));
					} finally {
						this.relaxed = false;
					}
					this.trace(`offers for ${cls}, relaxed line / disk: ${list.length} fitting`);
				}
				return list;
			} catch (error) {
				if (!(error instanceof HostError) || error.fault !== "busy" || i >= 3) throw error;
				this.trace("Vast.ai busy (429) on the search: waiting 20 s");
				await this.d.clock.sleep(20_000, signal);
			}
		}
	}

	private async start(need: MachineNeed, o: EnsureOptions, signal: AbortSignal): Promise<void> {
		this.words = undefined;
		this.stopWhy = undefined;
		this.refusedOffers = new Set();
		this.bootTrace = [];
		this.bootLog = "";
		this.bootAddr = undefined;
		this.set("renting", "Renting a card");
		this.trace(`start: ${need.model || "card"} (${need.cls}), disk ${this.diskOf(need, need.cls)} GB`);
		try {
			const bal = await this.d.host.check();
			this.trace(bal.ok ? `balance ${bal.usd ?? "known"}` : `balance not read: ${bal.fault ?? "?"} ${bal.status ?? ""}`);
			if (!bal.ok) throw words(bal.words ?? W.noAnswer);
			// a model that cannot fit the card he picked: one line before anything is rented (never a swap to a dearer card)
			const picked = this.d.prefs().cardName;
			if (picked && need.fit?.minVramGb && !this.manual) {
				const vram = [...this.lastOffers.values()].flat().find((x) => x.card === picked)?.vramMb;
				if (vram && vram / 1024 < need.fit.minVramGb - 0.5) throw words(W.doesNotFit(picked));
			}
			if (this.manual) {
				// nothing to rent: the computer of the invite line, once; its own sentence when it does not answer
				const [mine] = await this.offersFor(need.cls, need);
				if (!mine) throw words(CARD_WORDS.myAway);
				try {
					await this.bootOn(mine, need.cls, need, undefined, signal, o);
					return;
				} catch (error) {
					if (error instanceof Cancelled || signal.aborted) throw new Cancelled();
					if (error instanceof StudioError) throw error;
					throw words((error as Error).message === "untrusted handshake" ? CARD_WORDS.myOther : CARD_WORDS.myAway);
				}
			}
			const kept = this.kept();
			if (kept && !this.manual) {
				if (await this.resumeKept(kept, need, signal, o)) return;
			}
			// the models' volume: a free card on the machine that holds it — the models are there, nothing downloads
			if (await this.startOnVolume(need, bal.usd, signal, o)) return;
			let cls: CardClass = need.cls;
			let list: Offer[] = [];
			for (const c of this.classesFor(need)) {
				list = await this.startOffers(c, need, signal);
				cls = c;
				if (list.length) break;
			}
			if (!list.length && !this.d.prefs().cardName && this.d.prefs().card !== "auto") {
				// a class picked (no card by name) has no free offer now: the app's choice among the classes the model runs on
				const picked = this.d.prefs().cardName;
				this.pickOff = true;
				try {
					for (const c of this.classesFor(need)) {
						list = await this.startOffers(c, need, signal);
						cls = c;
						if (list.length) break;
					}
				} finally {
					this.pickOff = false;
				}
				if (list.length)
					this.set("renting", picked ? `No ${picked} is free right now; taking another card` : "The card picked is not free right now; taking another one");
			}
			if (!list.length && need.packsBy && !this.d.prefs().cardName) {
				// no card of the order is free: another class with the same files (said once; it starts)
				for (const c of (["fast", "light", "big"] as CardClass[]).filter((x) => x !== cls && need.packsBy?.[x])) {
					list = await this.startOffers(c, need, signal);
					if (list.length) {
						cls = c;
						this.set("renting", "The usual card is not free right now; starting another card with the same model");
						break;
					}
				}
			}
			if (!list.length) {
				// nothing under the ceiling: one sentence with the cheapest price seen above it (nothing is rented)
				const cheapest = await this.cheapestAbove(this.classesFor(need)[0], need).catch(() => null);
				const picked = this.d.prefs().cardName;
				if (picked) throw words(W.noCard(picked));
				if (cheapest) throw words(W.overCap(this.capFor(cheapest.cls), cheapest.usdHour));
				throw words(W.noOffer(this.d.prefs().hosts === "verified"));
			}
			const needUsd = balanceNeeded(list[0], need.downloadGb, this.d.book.downMBps(list[0].host));
			void needUsd;
			if (bal.usd !== undefined && bal.usd <= 0.05) throw words(W.balance(bal.usd, needUsd));
			this.checkCap();
			// refusals that cost nothing (the offer was taken: no_such_ask, resources_unavailable) never end a start: that
			// offer is dropped, the next taken, a fresh search when the list runs out (≤ G.freeTries within G.freeWindowMs).
			// G.retries counts only cards that were RENTED and then failed (money spent).
			let tries = 0;
			let taken = 0;
			const dropped = new Set<string>();
			const t0 = this.d.clock.now();
			let queue = list;
			let rentedFail = false;
			for (let round = 0; !rentedFail; round++) {
				if (round > 0) {
					if (taken >= G.freeTries || this.d.clock.now() - t0 > G.freeWindowMs) break;
					this.trace(`offers ran out (${taken} taken by others, ${tries} failed): searching again`);
					await this.d.clock.sleep(1500, signal);
					queue = (await this.startOffers(cls, need, signal)).filter((x) => !dropped.has(x.id));
					if (!queue.length) continue;
				}
				for (const offer of queue) {
					if (signal.aborted) throw new Cancelled();
					try {
						await this.bootOn(offer, cls, need, bal.usd, signal, o);
						return;
					} catch (error) {
						if (error instanceof Cancelled || signal.aborted) throw new Cancelled();
						if (error instanceof HostError && error.fault === "taken") {
							dropped.add(offer.id);
							this.refusedOffers.add(offer.id);
							this.trace(`offer ${offer.id} (${offer.card}) taken by someone else: next`);
							if (++taken >= G.freeTries) break;
							continue;
						}
						if (error instanceof HostError && error.fault === "key") throw words(W.key);
						// proven on THIS call: Vast would not start a card with this key (the one sentence and the button to Vast's page)
						// a new account Vast will not let rent before its email is confirmed: that, not a new key
						if (error instanceof HostError && /verif|confirm|email/i.test(error.message)) throw words(W.verify);
						if (error instanceof HostError && error.fault === "denied") throw words(W.keyRent);
						if (error instanceof HostError && error.fault === "money") throw words(W.balance(bal.usd ?? 0, needUsd));
						if (error instanceof StudioError) throw error;
						this.d.log?.(`[own] start on ${offer.card} failed: ${(error as Error).message}`);
						this.d.book.failed(offer.host, offer.card, (error as Error).message.slice(0, 60), this.d.clock.now());
						// an offer that was rented and failed is never rented again in this start (a fresh search lists it again)
						dropped.add(offer.id);
						this.refusedOffers.add(offer.id);
						if (++tries > G.retries) {
							rentedFail = true;
							break;
						}
						// the ring keeps its place; the line says the card was changed (§11)
						this.ring?.again(this.ringTimes(need));
						this.set("renting", "The card was changed; renting another one");
					}
				}
			}
			// «all taken» only when no card was rented and failed (that one is said as not started)
			if (!rentedFail && !tries && taken) throw words(W.allTaken);
			throw words(/^unreachable/.test(this.lastBootWhy) ? W.unreachable : W.notStarted);
		} catch (error) {
			this.ringEnd(false);
			if (error instanceof Cancelled) {
				// stopped by the owner's switch: no words; stopped by anything else: why, in one line (and in the trace)
				const why = this.stopWhy;
				this.trace(`start stopped${why ? `: ${why}` : ""}`);
				this.words = why && why !== "user" ? W.stopped(STOP_WORDS[why] ?? why) : undefined;
				this.set("off");
			} else {
				this.words = error instanceof StudioError ? error.message : error instanceof HostError && error.fault === "busy" ? W.busy : W.notStarted;
				this.trace(`start failed: ${(error as Error).message}`);
				this.d.log?.(`[own] start failed: ${(error as Error).message}`);
				// a start that rented and failed holds: the next job does not rent again by itself
				if (this.bootTrace.some((l) => /rented instance/.test(l))) {
					this.failedAt = this.d.clock.now();
					this.failedWords = this.words;
				}
				this.set("failed");
			}
			throw error;
		}
	}

	private async bootOn(
		offer: Offer,
		cls: CardClass,
		need: MachineNeed,
		balanceBefore: number | undefined,
		signal: AbortSignal,
		o: EnsureOptions,
		resume?: SessionRec,
	): Promise<void> {
		const { clock, host, ledger, road } = this.d;
		const b = this.d.bundle();
		// a session token of its own on a rented card; «My machine»'s is the invite line's (its worker was started with it)
		// a kept card started again keeps its label and its token (the bootstrap reads them from its own environment)
		const token = resume?.token ?? (this.manual ? host.inviteToken?.() : undefined) ?? crypto.randomBytes(32).toString("hex");
		const sid = crypto.randomBytes(6).toString("hex");
		const label = resume?.label ?? `gz-${ledger.install}-${sid}`;
		const leaseSeconds = o.leaseSeconds ?? G.leaseSeconds;
		const diskGb = this.diskOf(need, cls);
		const rec: SessionRec = ledger.intent({
			id: sid,
			label,
			host: this.manual ? "my" : "vast",
			state: "intent",
			offer: {
				id: offer.id,
				host: offer.host,
				card: offer.card,
				cls,
				usdHour: offer.usdHour,
				downUsdGb: offer.downUsdGb,
				upUsdGb: offer.upUsdGb,
				...(offer.machine ? { machine: offer.machine } : {}),
			},
			createdAt: clock.now(),
			downBytes: 0,
			upBytes: 0,
			jobs: {},
			balanceBefore,
			flight: !!o.flight,
			diskGb: resume?.diskGb ?? diskFor(need.downloadGb, cls),
		});
		const volumeAsked =
			resume || this.manual || o.flight
				? undefined
				: await this.volumeForRent(offer, Math.max(this.d.volumePlan?.(cls) ?? rec.diskGb ?? diskGb, Math.ceil(this.need0Gb(need, cls) * 1.25) + 10));
		let instanceId: string;
		let volume = volumeAsked;
		const rentIt = (v: typeof volume) =>
			host.rent(offer, {
				image: b.image,
				args: b.boot,
				env: {
					GZ_TOKEN: token,
					GZ_BUNDLE_SHA256: b.sha256,
					GZ_LEASE_SECONDS: String(leaseSeconds),
					GZ_MAX_SECONDS: String(this.d.prefs().mode === "hold" ? G.holdMaxSeconds : G.maxSeconds),
					...(v ? { GZ_VOLUME: VOLUME_PATH } : {}),
				},
				port: 8443,
				label,
				// the card's own disk keeps the full plan even with the volume (real run 9: a flagship that did not fit the
				// volume had nowhere to go): a model the volume cannot hold lands here
				diskGb,
				...(v ? { volume: v } : {}),
			});
		try {
			let rented: { id: string };
			if (resume?.instanceId) rented = { id: resume.instanceId };
			else {
				try {
					rented = await rentIt(volume);
				} catch (error) {
					// a volume Vast will not take never blocks the start: the same card without it, said in the trace
					if (!volume || !(error instanceof HostError) || !/volume|mount/i.test(error.message)) throw error;
					this.trace(`the models' volume was refused (${error.message.slice(0, 120)}): the card starts without it`);
					volume = undefined;
					rented = await rentIt(undefined);
				}
			}
			instanceId = rented.id;
		} catch (error) {
			// a dropped answer may hide a machine that exists: the record stays, the sweep finds it by its label
			if (!(error instanceof HostError && error.fault === "net")) ledger.close(sid, { why: "not rented" }, clock.now());
			throw error;
		}
		ledger.update(sid, { instanceId, rentedAt: clock.now(), state: "rented" });
		if (volume) this.noteVolumeRented(volume, offer, cls);
		this.rec = rec;
		this.offer = offer;
		this.cls = cls;
		this.unguarded = false;
		this.packsReady = new Set();
		this.ring?.enter("boot");
		this.set("booting", "Starting");
		this.bootLog = "";
		this.bootAddr = undefined;
		this.trace(`rented instance ${instanceId} on ${offer.card} at $${offer.usdHour}/h (host ${offer.host})`);
		const deadline = (rec.rentedAt ?? clock.now()) + G.startLimitMs;
		// «My machine» answers within a minute or not at all (its generator may then take longer to get ready)
		let reachBy = this.manual ? clock.now() + G.myReachMs : deadline;
		const late = () => {
			if (clock.now() > Math.min(deadline, reachBy)) throw new BootFail("slow to start");
		};
		const loadSince = clock.now();
		try {
			let addr: Addr | undefined;
			for (;;) {
				if (signal.aborted) throw new Cancelled();
				late();
				if (!this.manual && clock.now() - loadSince > G.loadLimitMs) throw new BootFail("slow to load: the host did not bring the card up in 5 min");
				const live = await this.liveById(instanceId, label).catch((e) => {
					if (e instanceof HostError && e.fault === "key") throw e;
					this.trace(
						`the instance could not be read: ${(e as HostError).status ?? ""} ${(e as HostError).code ?? ""} ${String((e as Error).message ?? "").slice(0, 120)}`,
					);
					return null;
				});
				if (live)
					this.trace(
						`instance ${live.state}${live.error ? ` (${live.error})` : ""}${live.address ? ` at ${live.address.host}:${live.address.port}` : live.state === "running" ? " (no address or port 8443 mapped yet)" : ""}`,
					);
				if (live?.state === "gone") throw new BootFail(`instance ${live.error ?? "gone"}`);
				if (live?.state === "running" && live.address) {
					addr = live.address;
					break;
				}
				await clock.sleep(G.pollHostMs, signal);
			}
			let fp = "";
			this.bootAddr = `${addr.host}:${addr.port}`;
			this.trace(`knocking on ${this.bootAddr} (the public address and the port mapped to 8443/tcp)`);
			const helloSince = clock.now();
			for (;;) {
				if (signal.aborted) throw new Cancelled();
				late();
				// nothing answers the handshake on a running card: fail fast and plainly (the start ring must not stand at 96 %)
				if (!this.manual && clock.now() - helloSince > G.helloLimitMs) throw new BootFail("unreachable: nothing answers on the card's port");
				try {
					fp = (await road.hello(addr, token, { signal, timeoutMs: 15_000 })).fp;
					// «My machine»: the certificate must be the one the invite line names
					if (this.manual && fp !== host.pin?.()) throw new BootFail("untrusted handshake");
					break;
				} catch (error) {
					if (error instanceof BootFail) throw error;
					const why = (error as { why?: string }).why;
					this.trace(`handshake: ${why ?? ""} ${String((error as Error).message ?? error).slice(0, 140)}`);
					if (why === "hello") throw new BootFail("untrusted handshake");
					if (why === "cancelled") throw new Cancelled();
					await clock.sleep(3000, signal);
				}
			}
			this.trace(`handshake ok, certificate ${fp.slice(0, 12)}…`);
			const link: Link = { addr, token, fp };
			ledger.update(sid, { address: addr, fp, token });
			this.link = link;
			this.lastContact = clock.now();
			// the app's own worker, uploaded by the app itself (§5); «My machine» runs the worker its owner started
			if (!this.manual) {
				const size = fs.statSync(b.file).size;
				const ans = await road.send(link, "PUT", "/bundle", {
					signal,
					timeoutMs: 180_000,
					headers: {
						"Content-Type": "application/gzip",
						"Content-Length": String(size),
					},
					body: fs.createReadStream(b.file),
				});
				ans.body.resume();
				this.trace(`worker uploaded: ${ans.status}`);
				if (!((ans.status >= 200 && ans.status < 300) || ans.status === 409)) throw new BootFail(`bundle refused (${ans.status})`);
				rec.downBytes += size;
			}
			reachBy = deadline;
			let h: Health | null = null;
			for (;;) {
				if (signal.aborted) throw new Cancelled();
				late();
				h = await road
					.json<Health>(link, "GET", "/v1/health", undefined, {
						signal,
						timeoutMs: 15_000,
					})
					.catch((e) => {
						this.trace(`health: ${String((e as Error).message ?? e).slice(0, 120)}`);
						return null;
					});
				if (h)
					this.trace(
						`health: ${h.ready ? `ready on ${h.gpu ?? "?"} (${Math.round((h.vramMb ?? 0) / 1024)} GB), self-return ${h.destroy ?? "?"}` : `not ready${h.words ? `: ${h.words}` : ""}`}`,
					);
				if (h) this.lastContact = clock.now();
				if (h?.ready) break;
				// a computer of one's own that says what is wrong (no generator found, no torch): its sentence at once
				if (this.manual && h?.words) throw words(myMachineWords(h.words));
				await clock.sleep(G.pollHealthMs, signal);
			}
			if (this.manual) {
				host.noteCard?.(h.gpu, h.vramMb);
				if (h.member) (host as { noteCrew?: (c: unknown) => void }).noteCrew?.(h.crew);
				this.offer = {
					...offer,
					card: h.gpu || offer.card,
					vramMb: h.vramMb ?? offer.vramMb,
				};
				if (h.cls === "light" || h.cls === "fast" || h.cls === "big") this.cls = h.cls;
			} else {
				// the start's self-check before «ready» (the owner, 28.11: no card with a dead driver or a slow line): the GPU
				// with the memory its class has, then the line to the weights' host; a failure gives this card back and the
				// start takes the next offer (the host is marked in the book)
				const minMb = CLASS_CARDS[cls].minVramMb;
				if ((h.vramMb ?? 0) > 0 && (h.vramMb ?? 0) < minMb) {
					this.trace(`self-check: GPU memory ${Math.round((h.vramMb ?? 0) / 1024)} GB < ${Math.round(minMb / 1024)} GB`);
					this.d.book.failed(offer.host, offer.card, "gpu memory", clock.now());
					throw new Error("self-check: gpu");
				}
				// запускаешь творчество»): it cost a paid minute and threw away a 5090 that was up and ready; a line that is
				// really slow shows in the models' own download, which the host book keeps
			}
			if (!this.manual && h.destroy === "none") {
				this.unguarded = true;
				this.d.book.unguarded(offer.host, offer.card, clock.now());
				this.words = W.unguarded;
				ledger.update(sid, { unguarded: true });
			}
			for (const [name, p] of Object.entries(h.packs ?? {})) if (p?.state === "ready") this.packsReady.add(name);
			ledger.update(sid, { state: "ready", readyAt: clock.now() });
			if (!this.manual)
				this.d.book.measured(
					offer.host,
					offer.card,
					{
						startSeconds: (clock.now() - (rec.rentedAt ?? rec.createdAt)) / 1000,
					},
					clock.now(),
				);
			this.leaseSeconds = leaseSeconds;
			this.leasePaused = false;
			this.capPending = false;
			this.set("ready");
			this.armLease();
			if (!this.manual) this.armMax();
			this.armIdle();
		} catch (error) {
			this.trace(`start failed: ${error instanceof Cancelled ? "cancelled" : String((error as Error).message ?? error).slice(0, 140)}`);
			this.lastBootWhy = error instanceof BootFail ? String(error.message) : "";
			// the instance's own log, before it is destroyed: what the machine itself said (its boot, our onstart)
			if (!(error instanceof Cancelled) && !this.manual && this.d.host.logs) {
				this.bootLog = await this.d.host.logs(instanceId, 80).catch(() => "");
				this.trace(this.bootLog ? `instance log read (${this.bootLog.split("\n").length} lines)` : "the instance log could not be read");
			}
			// a RESTART of the stopped card that holds his models, cancelled (wish 164 + 156): stopped again, its models kept —
			// never destroyed; only a fresh card with nothing of his on it is destroyed
			if (resume && error instanceof Cancelled && (await this.keepAgain(resume, "cancelled"))) throw error;
			await this.destroyAndClose(error instanceof Cancelled ? "cancelled" : String((error as Error).message ?? error).slice(0, 80));
			throw error;
		}
	}

	/** The kept card started again and cancelled: stopped again, kept as it was (its models, its keep time); false when the stop is refused. */
	private async keepAgain(k: SessionRec, why: string): Promise<boolean> {
		const { clock, host, ledger } = this.d;
		if (!k.instanceId || !host.stop) return false;
		try {
			await host.stop(k.instanceId);
		} catch (error) {
			this.trace(`stop refused on cancel: ${(error as HostError).status ?? ""} ${String((error as Error).message ?? "").slice(0, 120)}`);
			return false;
		}
		const rec = this.rec;
		this.clearAll();
		this.link = undefined;
		const now = clock.now();
		if (rec && rec.id !== k.id) ledger.close(rec.id, { destroyedAt: now, why: `kept again (${why})` }, now);
		// the storage record again, from now, with the keep time it had
		if (!ledger.data.open.some((x) => x.id === k.id))
			ledger.intent({ ...k, id: crypto.randomBytes(6).toString("hex"), state: "kept", createdAt: now, rentedAt: now, jobs: {} });
		this.rec = undefined;
		this.offer = undefined;
		this.cls = undefined;
		this.packsReady = new Set();
		this.armKept();
		this.trace(`start cancelled: the kept card is stopped again, its models stay (${why})`);
		return true;
	}

	// ───────────────────────── packs ─────────────────────────

	/**
	 * ON (and the card pick): the project's default models of every job go onto the card at once, in the background, in
	 * the order given (the most used first). A job that comes meanwhile waits only for its own packs (loadPacks); a pack
	 * that is on the card is never fetched again in this session.
	 */
	preloadState?: { names: string[]; ready: number; at: number };
	async preload(order: Array<{ model: string; packsBy?: MachineNeed["packsBy"]; packs: string[] }>): Promise<void> {
		if (!this.isUp() || !this.link || !this.cls) return;
		const cls = this.cls;
		// capped (real run 9: 101 GB queued on ON, the job waited behind it): models in the order given until the cap; the
		// rest downloads on its first use
		const names: string[] = [];
		let gb = 0;
		for (const m of order) {
			const by = m.packsBy?.[cls];
			const packs = by?.packs ?? (classCovers(cls, "light") ? m.packs : []);
			const fresh = packs.filter((p) => !names.includes(p) && !this.packsReady.has(p));
			const size = fresh.length ? (by?.downloadGb ?? 0) : 0;
			if (names.length && gb + size > G.preloadCapGb) continue;
			gb += size;
			for (const p of packs) if (!names.includes(p)) names.push(p);
		}
		const missing = names.filter((n) => !this.packsReady.has(n));
		try {
			this.checkSpend(gb * (this.offer?.downUsdGb ?? 0));
		} catch {
			this.trace("preload skipped: today's limit would be crossed");
			return;
		}
		this.preloadState = { names, ready: names.length - missing.length, at: this.d.clock.now() };
		this.notify();
		if (!missing.length) return;
		const link = this.link;
		const hf = this.d.hfToken?.() || null;
		this.trace(`preloading the project's models: ${missing.join(", ")}`);
		// background: the card pauses these whenever a job's own model is being fetched (that one gets the whole line)
		await this.d.road
			.json(link, "POST", "/v1/packs", { names: missing, background: true, ...(hf ? { hfToken: hf } : {}) }, { timeoutMs: 30_000 })
			.catch((e) => {
				this.trace(`preload not accepted: ${String((e as Error).message).slice(0, 80)}`);
			});
		const started = this.d.clock.now();
		const left = new Set(missing);
		while (left.size && this.isUp() && this.link === link) {
			await this.d.clock.sleep(G.pollHealthMs * 2).catch(() => {});
			const h = (await this.d.road.json(link, "GET", "/v1/health", undefined, { timeoutMs: 10_000 }).catch(() => null)) as Health | null;
			if (!h?.packs) continue;
			for (const n of [...left]) {
				const p = h.packs[n];
				if (p?.state === "ready") {
					left.delete(n);
					this.packsReady.add(n);
					if (this.rec && p.total) {
						this.rec.downBytes += p.total;
						this.d.ledger.update(this.rec.id, { downBytes: this.rec.downBytes });
					}
					// the host's measured line, for the book: a slow one is never rented again
					if (p.mbps && this.offer && !this.manual) this.d.book.measured(this.offer.host, this.offer.card, { downMBps: p.mbps }, this.d.clock.now());
					this.trace(
						`model ${n} preloaded: ${((p.total ?? 0) / 1e9).toFixed(1)} GB in ${Math.round(p.seconds ?? (this.d.clock.now() - started) / 1000)} s${p.mbps ? ` (${Math.round(p.mbps)} MB/s)` : ""}`,
					);
				} else if (p?.state === "failed") {
					left.delete(n);
					this.trace(`model ${n} not preloaded: ${p.words ?? "failed"}`);
				}
			}
			if (this.preloadState) this.preloadState = { ...this.preloadState, ready: names.filter((n) => this.packsReady.has(n)).length };
			this.notify();
		}
	}

	/**
	 * After «ready» and the preload: one tiny silent job of the default picture model (its result discarded), so the first
	 * real job meets the generator warm (the model in memory, ComfyUI's first-run work done). Never counted as a job.
	 */
	async warmJob(model: string): Promise<void> {
		const link = this.link;
		if (!link || !this.isUp() || this.manual || this.jobs.size) return;
		const t0 = this.d.clock.now();
		const r = (await this.d.road
			.json(link, "POST", "/v1/jobs", { model, input: { prompt: "a quiet empty room, soft light" }, key: `warm-${model}-${t0}` }, { timeoutMs: 30_000 })
			.catch(() => null)) as { id?: string } | null;
		if (!r?.id) return;
		this.trace(`warm-up job of ${model} started`);
		for (let i = 0; i < 120 && this.link === link; i++) {
			await this.d.clock.sleep(5000).catch(() => {});
			const j = (await this.d.road.json(link, "GET", `/v1/jobs/${encodeURIComponent(r.id)}`, undefined, { timeoutMs: 15_000 }).catch(() => null)) as {
				status?: string;
			} | null;
			if (j?.status === "done" || j?.status === "failed" || j?.status === "cancelled") {
				this.trace(`warm-up job of ${model}: ${j.status} in ${Math.round((this.d.clock.now() - t0) / 1000)} s`);
				return;
			}
		}
	}

	private async loadPacks(need0: MachineNeed, o: EnsureOptions): Promise<void> {
		const by = this.cls ? need0.packsBy?.[this.cls] : undefined;
		const need: MachineNeed = by ? { ...need0, packs: by.packs, downloadGb: by.downloadGb } : need0;
		const missing = need.packs.filter((n) => !this.packsReady.has(n));
		if (missing.length) this.checkSpend((need.downloadGb || 0) * (this.offer?.downUsdGb ?? 0));
		// a model already on the card: no download (the trace says so, once per job)
		if (!missing.length && need.packs.length && need.model !== "warm-up") this.trace(`${need.model}: models already on the card, no download`);
		if (!missing.length || !this.link) {
			// up with the packs: a ring that ran for this start ends with the model's load (or full)
			this.ringReady(need, o.onStage);
			return;
		}
		const link = this.link;
		const { clock, road } = this.d;
		const started = clock.now();
		const onStage = o.onStage;
		// the card was up already: the ring covers the models and the load only
		if (!this.ring) this.ringBegin(new Ring(() => clock.now(), this.ringTimes(need, this.offer), "models"));
		this.ring?.enter("models");
		const say = (s: string) => {
			if (s === this.stage) return;
			onStage?.(s);
			for (const f of this.stageListeners) if (f !== onStage) f(s);
			this.stage = s;
			this.notify();
		};
		say("Loading models");
		const hf = this.d.hfToken?.() || null;
		await road.json(link, "POST", "/v1/packs", { names: missing, ...(hf ? { hfToken: hf } : {}) }, { signal: o.signal, timeoutMs: 30_000 }).catch((e) => {
			throw new PackFail(String((e as Error).message));
		});
		let total = 0;
		let silent = 0;
		const tracedPacks = new Set<string>();
		let lastSpeedAt = clock.now();
		for (;;) {
			if (o.signal?.aborted) throw new Cancelled();
			if (!this.isUp()) throw new OwnLost(W.lost);
			const h = await road
				.json<Health>(link, "GET", "/v1/health", undefined, {
					signal: o.signal,
					timeoutMs: 15_000,
				})
				.catch(() => null);
			if (!h) {
				if (++silent > 30) throw new PackFail("silent");
			} else {
				silent = 0;
				this.lastContact = clock.now();
				let done = 0;
				total = 0;
				let ready = 0;
				for (const n of missing) {
					const p = h.packs?.[n];
					if (p?.state === "failed") throw new PackFail(p.words ?? "failed");
					done += p?.done ?? 0;
					total += p?.total ?? 0;
					if (p?.state === "ready") {
						ready++;
						// each model's own download, measured on the card (the setup speed is the product)
						if (!tracedPacks.has(n)) {
							tracedPacks.add(n);
							this.trace(
								`model ${n} ready: ${((p.total ?? 0) / 1e9).toFixed(1)} GB in ${Math.round(p.seconds ?? (clock.now() - started) / 1000)} s${p.mbps ? ` (${Math.round(p.mbps)} MB/s)` : ""}`,
							);
						}
					}
				}
				if (ready === missing.length) break;
				// every 30 s: how far, how fast
				if (total > 0 && clock.now() - lastSpeedAt >= 30_000) {
					lastSpeedAt = clock.now();
					const secs = Math.max(1, (clock.now() - started) / 1000);
					this.trace(`models ${(done / 1e9).toFixed(1)} of ${(total / 1e9).toFixed(1)} GB at ${Math.round(done / 1e6 / secs)} MB/s`);
				}
				if (total > 0) {
					this.ring?.models(done, total);
					// §8's line (package C's job ring reads its share from it and writes «Models · 2.1 of 38 GB» itself)
					// the bytes ride along: the wait says «Downloading the model · 3.1 of 42 GB» (29.11: «Setting up the models · 6 %» looked frozen)
					say(`Loading models · ${Math.min(99, Math.floor((done / total) * 100))} % · ${(done / 1e9).toFixed(1)} of ${(total / 1e9).toFixed(1)} GB`);
				}
			}
			await clock.sleep(G.pollHealthMs, o.signal);
		}
		for (const n of missing) this.packsReady.add(n);
		const seconds = (clock.now() - started) / 1000;
		if (this.rec) {
			this.rec.downBytes += total;
			this.d.ledger.update(this.rec.id, { downBytes: this.rec.downBytes });
		}
		if (this.offer && !this.manual && total > 0 && seconds > 1)
			this.d.book.measured(this.offer.host, this.offer.card, { downMBps: total / 1e6 / seconds }, clock.now());
		if (total > 0)
			this.trace(
				`models ${missing.join(", ")}: ${(total / 1e9).toFixed(1)} GB in ${Math.round(seconds)} s (${Math.round(total / 1e6 / Math.max(1, seconds))} MB/s)`,
			);
		this.ringReady(need, onStage);
	}

	// ───────────────────────── timers ─────────────────────────

	private clearTimer(k: keyof Controller["timers"]) {
		if (this.timers[k] !== null) this.d.clock.clear(this.timers[k]);
		this.timers[k] = null;
	}

	private armLease() {
		this.clearTimer("lease");
		this.timers.lease = this.d.clock.set(() => void this.leaseTick(), G.leaseEveryMs);
	}

	private armMax() {
		this.clearTimer("max");
		// while ON the app does not end the session by its clock (the worker keeps its own longer limit as the backstop)
		if (this.d.prefs().mode === "hold") return;
		const from = this.rec?.rentedAt ?? this.d.clock.now();
		const ms = Math.max(0, from + G.maxSeconds * 1000 - 60_000 - this.d.clock.now());
		this.timers.max = this.d.clock.set(() => void this.release("cap", W.session), ms);
	}

	private idleMinutes(): number {
		if (G.idleOverrideMin > 0) return G.idleOverrideMin;
		return this.unguarded || this.giveBack ? G.shortIdleMin : this.d.prefs().idleMinutes;
	}

	armIdle() {
		this.clearTimer("idle");
		if (this.jobs.size) {
			this.idleAt = undefined;
			// a job runs or waits: no reminder, and its clock starts again after the last job
			this.reminder = undefined;
			this.clearTimer("remind" as never);
			return;
		}
		// ON («hold»): no idle return while it works; when NO job ran or waited for the reminder's minutes (the owner,
		// 28.11: «вы ещё тут?») one reminder — in the row and a notification — then, unanswered, it turns off by itself
		// (the models stay on their volume) when that setting is on
		if (this.d.prefs().mode === "hold" && !this.manual) {
			this.idleAt = undefined;
			this.reminder = undefined;
			this.clearTimer("remind" as never);
			if (!this.isUp()) return;
			const mins = this.d.prefs().remindMinutes ?? 10;
			const since = this.d.clock.now();
			(this.timers as Record<string, unknown>).remind = this.d.clock.set(() => this.remindDue(since), mins * 60_000);
			return;
		}
		const ms = this.idleMinutes() * 60_000;
		this.idleAt = this.d.clock.now() + ms;
		this.timers.idle = this.d.clock.set(() => void this.idleDue(ms), ms);
	}

	/** The idle reminder now showing (in hold mode): since when the card stands idle, and when it turns off by itself. */
	reminder?: { since: number; at: number; offAt?: number };
	private remindDue(since: number): void {
		if (this.jobs.size || !this.isUp()) return;
		const now = this.d.clock.now();
		// wish 160: «Вы ещё здесь?» — no answer for a minute turns the card off (always)
		const autoOff = true;
		this.reminder = { since, at: now, ...(autoOff ? { offAt: now + G.remindAnswerMs } : {}) };
		this.d.emitRemind?.(Math.round((now - since) / 60_000), this.offer?.usdHour ?? 0);
		this.notify();
		if (autoOff)
			(this.timers as Record<string, unknown>).remind = this.d.clock.set(() => {
				if (this.jobs.size || !this.reminder) return;
				this.reminder = undefined;
				// OFF as the switch does it (the mode «off»: no job restarts it until ON), the models kept
				if (this.d.turnOff) void this.d.turnOff();
				else void this.release("idle", W.autoOff);
			}, G.remindAnswerMs);
	}
	/** «Ещё работаю»: the reminder goes; it comes again only after new idle time. */
	snooze(): void {
		this.reminder = undefined;
		this.armIdle();
		this.notify();
	}

	/**
	 * The idle time is over. On a crew's card (§14.3) the card stays warm while any member works: a member's job runs,
	 * or a member was active within the idle time — then the clock starts again; otherwise it goes back.
	 */
	private async idleDue(ms: number): Promise<void> {
		if (this.jobs.size || !this.isUp()) return;
		const link = this.link;
		if (link && !this.manual && this.crewSize > 0) {
			const h = await this.d.road
				.json<{
					crew?: { membersBusy?: boolean; lastMemberActivity?: number | null };
				}>(link, "GET", "/v1/health", undefined, { timeoutMs: 10_000 })
				.catch(() => null);
			const quiet = h?.crew?.lastMemberActivity;
			if (h?.crew?.membersBusy || (typeof quiet === "number" && quiet * 1000 < ms)) {
				this.idleAt = this.d.clock.now() + ms;
				this.timers.idle = this.d.clock.set(() => void this.idleDue(ms), ms);
				this.notify();
				return;
			}
		}
		if (!this.jobs.size && this.isUp()) void this.release("idle");
	}

	/** Members invited to this session's card (the crew, §14.3). */
	crewSize = 0;

	/** «Invite» (§14.3): a member's token on this card, as an invite line another app pastes like «My machine»'s. */
	async invite(name = ""): Promise<{ token: string; fp: string; addr: Addr } | null> {
		const link = this.link;
		if (!link || !this.isUp() || this.manual) return null;
		const j = await this.d.road.json<{ token?: string }>(link, "POST", "/v1/crew/invite", { name }, { timeoutMs: 15_000 });
		if (typeof j.token !== "string" || !/^[0-9a-f]{64}$/.test(j.token)) return null;
		this.crewSize++;
		return { token: j.token, fp: link.fp, addr: link.addr };
	}

	/** Let an in-flight renewal settle before sending the final short lease to the worker. */
	async pauseLeaseRenewals(): Promise<void> {
		this.leasePaused = true;
		await this.renewal?.catch(() => {});
	}

	async leaseTick(): Promise<void> {
		this.clearTimer("lease");
		const link = this.link;
		if (!link || !this.isUp()) return;
		const { clock } = this.d;
		if (!this.leasePaused && !this.renewal) {
			try {
				// the card's rate rides along: a crew's members see their own share of the session (§14.3)
				this.renewal = this.d.road.json(
					link,
					"POST",
					"/v1/lease",
					{
						seconds: this.leaseSeconds,
						busy: this.jobs.size > 0,
						...(this.offer && !this.manual ? { usdHour: this.offer.usdHour } : {}),
					},
					{ timeoutMs: 15_000 },
				);
				await this.renewal;
				if (this.link !== link) return;
				this.lastContact = clock.now();
			} catch {
				if (this.link !== link) return;
				const silent = clock.now() - this.lastContact;
				if (silent > G.silentMs && this.rec?.instanceId) {
					const live = await this.d.host.live(this.rec.instanceId).catch(() => null);
					if (live?.state === "gone") return void (await this.lostMachine());
					if (silent > G.deafMs && !this.jobs.size) return void (await this.release("user"));
				}
			} finally {
				this.renewal = undefined;
			}
		}
		// the day cap while a machine exists: a running job finishes first. While ON the cap only refuses renting a NEW
		// card: the card that works is never cut by it (the owner)
		const cap = this.d.prefs().dayCapUsd;
		if (this.d.prefs().mode !== "hold" && cap > 0 && this.d.ledger.today(clock.now()) >= cap) {
			if (!this.jobs.size) return void (await this.release("cap", W.dayCap(cap)));
			this.capPending = true;
		}
		if (this.link === link && this.isUp()) this.armLease();
	}

	// ───────────────────────── jobs ─────────────────────────

	jobStarted(id: string): void {
		this.jobs.add(id);
		this.clearTimer("idle");
		this.idleAt = undefined;
		if (this.words && /stood idle/.test(this.words)) this.words = undefined;
		if (this.isUp()) this.set("busy");
		else this.d.emit?.(this.view(), true);
	}

	jobEnded(id: string, gpuSeconds?: number): void {
		const had = this.jobs.delete(id);
		if (this.rec && had && gpuSeconds !== undefined) {
			this.rec.jobs[id] = gpuSeconds;
			this.d.ledger.update(this.rec.id, { jobs: this.rec.jobs });
		}
		if (this.jobs.size) return;
		if (!this.isUp()) {
			this.d.emit?.(this.view(), false);
			return;
		}
		const cap = this.d.prefs().dayCapUsd;
		if (this.capPending || (cap > 0 && this.d.ledger.today(this.d.clock.now()) >= cap)) {
			void this.release("cap", W.dayCap(cap));
			return;
		}
		this.armIdle();
		this.set("idle");
	}

	// ───────────────────────── requests on the machine ─────────────────────────

	/** After a failed request on `used`: the machine is gone (or was already given up) → OwnLost, so the job is made again. */
	private async checkGone(used: Link): Promise<void> {
		if (this.link !== used) throw new OwnLost(W.lost);
		if (!this.rec?.instanceId) return;
		const live = await this.d.host.live(this.rec.instanceId).catch(() => null);
		if (live?.state === "gone") {
			await this.lostMachine();
			throw new OwnLost(W.lost);
		}
	}

	async own(p: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
		const link = this.link;
		if (!link || !this.isUp()) throw new OwnLost(W.notRunning);
		const headers: Record<string, string> = {};
		new Headers(init.headers ?? {}).forEach((v, k) => {
			if (k !== "authorization") headers[k] = v;
		});
		let body: Buffer | undefined;
		const b = init.body;
		if (typeof b === "string") body = Buffer.from(b);
		else if (b instanceof Uint8Array) body = Buffer.from(b);
		else if (b instanceof ArrayBuffer) body = Buffer.from(new Uint8Array(b));
		else if (b && typeof (b as Blob).arrayBuffer === "function") body = Buffer.from(await (b as Blob).arrayBuffer());
		else if (b) throw new Error("own(): send files with sendFile()");
		try {
			const ans = await this.d.road.send(link, init.method ?? "GET", p, {
				headers,
				body,
				signal: init.signal ?? undefined,
				timeoutMs: init.timeoutMs ?? 60_000,
			});
			this.lastContact = this.d.clock.now();
			return toResponse(ans);
		} catch (error) {
			const why = (error as { why?: string }).why;
			if (why === "cancelled") throw new Cancelled();
			if (why === "pin") {
				// another certificate on the machine's address: the session is not trusted any more
				await this.lostMachine();
				throw new OwnLost(W.lost);
			}
			await this.checkGone(link);
			throw error;
		}
	}

	private hashes = new Map<string, { sha: string; size: number; mtime: number }>();

	async hashOf(file: string): Promise<string> {
		const st = fs.statSync(file);
		const known = this.hashes.get(file);
		if (known && known.size === st.size && known.mtime === st.mtimeMs) return known.sha;
		const sha = await sha256File(file);
		this.hashes.set(file, { sha, size: st.size, mtime: st.mtimeMs });
		return sha;
	}

	/** «file:<sha256>»: the file's handle for a job's input. With a machine up the file is sent now (only what it lacks); without one only hashed. */
	async sendFile(file: string): Promise<string> {
		const sha = await this.hashOf(file);
		const link = this.link;
		if (link && this.isUp()) {
			try {
				const sent = await this.d.road.upload(link, file, sha, {
					timeoutMs: 120_000,
				});
				this.lastContact = this.d.clock.now();
				if (this.rec && sent) {
					this.rec.downBytes += sent;
					this.d.ledger.update(this.rec.id, { downBytes: this.rec.downBytes });
				}
			} catch (error) {
				if ((error as { why?: string }).why !== "cancelled") await this.checkGone(link);
				throw error;
			}
		}
		return `file:${sha}`;
	}

	async fetchResult(jobId: string, n: number, dest: string, o: { signal?: AbortSignal; expect?: string } = {}): Promise<void> {
		const link = this.link;
		if (!link || !this.isUp()) throw new OwnLost(W.notRunning);
		try {
			const got = await this.d.road.download(link, jobId, n, dest, {
				signal: o.signal,
				expect: o.expect,
				timeoutMs: 120_000,
			});
			this.lastContact = this.d.clock.now();
			if (this.rec) {
				this.rec.upBytes += got;
				this.d.ledger.update(this.rec.id, { upBytes: this.rec.upBytes });
			}
		} catch (error) {
			if ((error as { why?: string }).why !== "cancelled") await this.checkGone(link);
			throw error;
		}
	}

	// ───────────────────────── giving back ─────────────────────────

	/** The machine is not usable any more (the host lost it, or its certificate changed): booked and forgotten. */
	async lostMachine(): Promise<void> {
		const rec = this.rec;
		this.clearAll();
		this.link = undefined;
		if (rec?.instanceId) await this.d.host.destroy(rec.instanceId).catch(() => {});
		if (rec) this.d.ledger.close(rec.id, { why: "lost" }, this.d.clock.now());
		this.rec = undefined;
		this.offer = undefined;
		this.cls = undefined;
		this.packsReady = new Set();
		if (rec) this.d.book.failed(rec.offer.host, rec.offer.card, "lost", this.d.clock.now());
		this.words = W.gone;
		this.set("off");
	}

	/** The host says the instance is gone and that was expected (the flight's self-return): booked, no failure noted. */
	forget(why: string): void {
		const rec = this.rec;
		this.clearAll();
		this.link = undefined;
		if (rec) this.d.ledger.close(rec.id, { why }, this.d.clock.now());
		this.rec = undefined;
		this.offer = undefined;
		this.cls = undefined;
		this.packsReady = new Set();
		this.leasePaused = false;
		this.set("off");
	}

	private clearAll() {
		for (const k of ["lease", "idle", "max", "redestroy"] as const) this.clearTimer(k);
		this.idleAt = undefined;
	}

	/**
	 * Destroys the session's instance and repeats it with back-off until the host confirms; books the session then.
	 * `quick` (quit): one attempt — an unconfirmed record stays in the ledger for the sweep, and the lease is the backstop.
	 */
	private async destroyAndClose(why: string, quick = false): Promise<void> {
		const rec = this.rec;
		this.clearAll();
		this.link = undefined;
		this.rec = undefined;
		this.offer = undefined;
		this.cls = undefined;
		this.packsReady = new Set();
		if (!rec) return;
		const { clock, host, ledger } = this.d;
		if (!rec.instanceId) {
			if (rec.state === "intent") ledger.close(rec.id, { why }, clock.now());
			return;
		}
		ledger.update(rec.id, { state: "returning", why });
		const at = clock.now();
		for (let attempt = 0; ; attempt++) {
			try {
				await host.destroy(rec.instanceId);
				break;
			} catch (error) {
				if (error instanceof HostError && error.fault === "key") {
					this.words = W.key;
					return;
				}
				if (quick) return;
				if (attempt >= 6) {
					// not confirmed yet: kept in the ledger, tried again every minute, the sweep and the lease stay as the backstop
					this.words = W.notConfirmed;
					this.timers.redestroy = clock.set(() => void this.retryDestroy(rec.id), 60_000);
					return;
				}
				await clock.sleep(destroyBackoffMs(attempt));
			}
		}
		const done = ledger.close(rec.id, { destroyedAt: at }, clock.now());
		if (done && !quick && !rec.flight) {
			void host
				.check()
				.then((b) => {
					if (b.ok && b.usd !== undefined) {
						done.balanceAfter = b.usd;
						ledger.write();
					}
				})
				.catch(() => {});
		}
	}

	private async retryDestroy(id: string): Promise<void> {
		this.timers.redestroy = null;
		const rec = this.d.ledger.get(id);
		if (!rec?.instanceId) return;
		try {
			await this.d.host.destroy(rec.instanceId);
			this.d.ledger.close(id, {}, this.d.clock.now());
			if (this.words === W.notConfirmed) this.words = undefined;
			this.set(this.phase);
		} catch {
			this.timers.redestroy = this.d.clock.set(() => void this.retryDestroy(id), 60_000);
		}
	}

	async release(why: "user" | "idle" | "quit" | "sleep" | "cap", after?: string): Promise<void> {
		if (this.releasing) return this.releasing;
		if (this.starting && !this.isUp()) {
			// still renting / booting: the start stops and destroys what it rented
			this.stopWhy = why;
			this.startAbort?.abort();
			await this.starting.catch(() => {});
			if (after) this.words = after;
			if (this.phase !== "off") this.set("off");
			return;
		}
		if (!this.rec) return;
		this.turned = { on: false, why, at: this.d.clock.now() };
		this.releasing = (async () => {
			const link = this.link;
			this.set("returning", "Giving the card back");
			this.clearAll();
			const quick = why === "quit" ? 1500 : 5000;
			// the own jobs still running are cancelled first (quit, «Give back» while busy, the cap): their cards end as cancelled
			if (link && this.jobs.size) {
				const ids = [...this.jobs];
				await Promise.all(
					ids.map((id) => this.d.road.json(link, "DELETE", `/v1/jobs/${encodeURIComponent(id)}`, undefined, { timeoutMs: quick }).catch(() => {})),
				);
			}
			// «keep the models»: the card is STOPPED (its disk stays, billed as storage), not wiped and destroyed
			// with the models on a volume the card is destroyed (its GPU is never held); the volume keeps them
			const kept = why !== "cap" && !this.volumeInUse && (await this.keepAndClose(why));
			if (!kept) {
				if (link) await this.d.road.json(link, "POST", "/v1/release", {}, { timeoutMs: quick }).catch(() => {});
				await this.destroyAndClose(why, why === "quit");
			}
			this.volumeAfterOff();
			this.giveBack = false;
			if (after) this.words = after;
			else if (this.words !== W.notConfirmed && this.words !== W.key) this.words = undefined;
			this.set("off");
		})().finally(() => {
			this.releasing = undefined;
		});
		return this.releasing;
	}

	// ───────────────────────── restart, sleep, wake, sweep ─────────────────────────

	/** After a server restart: a ready session in the ledger whose machine still answers on its pin is taken back. */
	async reattach(): Promise<boolean> {
		if (this.rec || this.starting) return false;
		const { host, ledger, clock } = this.d;
		const rec = ledger.data.open.find((s) => s.state === "ready" && s.instanceId && s.address && s.fp && s.token);
		if (!rec?.instanceId || !rec.address || !rec.fp || !rec.token) return false;
		const live = await host.live(rec.instanceId).catch(() => null);
		if (!live) return false;
		const link: Link = { addr: rec.address, token: rec.token, fp: rec.fp };
		const h =
			live.state === "running"
				? await this.d.road
						.json<Health>(link, "GET", "/v1/health", undefined, {
							timeoutMs: 10_000,
						})
						.catch(() => null)
				: null;
		this.rec = rec;
		this.offer = {
			id: rec.offer.id,
			host: rec.offer.host,
			machine: "",
			card: rec.offer.card,
			cards: 1,
			vramMb: 0,
			usdHour: rec.offer.usdHour,
			downMbps: 0,
			downUsdGb: rec.offer.downUsdGb,
			upUsdGb: rec.offer.upUsdGb,
			diskGb: 0,
			reliability: 1,
			datacenter: false,
			country: "",
			rentableSeconds: 0,
		};
		this.cls = rec.offer.cls as CardClass;
		if (!h?.ready) {
			await this.destroyAndClose("not answering after restart");
			return false;
		}
		this.link = link;
		this.lastContact = clock.now();
		this.unguarded = !!rec.unguarded;
		this.packsReady = new Set(
			Object.entries(h.packs ?? {})
				.filter(([, p]) => p?.state === "ready")
				.map(([n]) => n),
		);
		this.set("idle");
		if (!this.manual) this.armMax();
		this.armIdle();
		void this.leaseTick();
		return true;
	}

	/** The Mac goes to sleep: with no job running the card is given back at once; a running job finishes under the lease. */
	async sleep(): Promise<void> {
		if (!this.jobs.size) await this.release("sleep");
	}

	/** The Mac woke up: ask the host what is left. */
	async wake(): Promise<void> {
		const rec = this.rec;
		if (rec?.instanceId && this.isUp()) {
			const live = await this.d.host.live(rec.instanceId).catch(() => null);
			if (live?.state === "gone") {
				this.clearAll();
				this.link = undefined;
				this.d.ledger.close(rec.id, { why: "returned itself" }, this.d.clock.now());
				this.rec = undefined;
				this.offer = undefined;
				this.cls = undefined;
				this.words = W.slept;
				this.set("off");
			} else {
				this.lastContact = this.d.clock.now();
				await this.leaseTick();
			}
		}
		await this.sweep();
	}

	/**
	 * An instance by its id; when the host refuses or cannot answer that read, the list by label stands in (and the
	 * other way round in `ledgerLive`): one refused read never stops a start or a return.
	 */
	async liveById(id: string, label?: string): Promise<Live> {
		try {
			return await this.d.host.live(id);
		} catch (error) {
			if (error instanceof HostError && error.fault === "key") throw error;
			if (!label) throw error;
			const list = await this.d.host.mine(label);
			return list.find((l) => l.id === id) ?? { id, state: "gone" };
		}
	}

	/** The ledger's open machines, each asked by its id (the sweep's road when the host's list is refused). */
	private async ledgerLive(): Promise<Live[]> {
		const out: Live[] = [];
		for (const rec of this.d.ledger.data.open) {
			if (!rec.instanceId) continue;
			const live = await this.d.host.live(rec.instanceId).catch(() => null);
			// a stopped machine (an interruptible card outbid) still bills its disk: it is destroyed like a running one
			if (live && (live.state !== "gone" || live.error === "stopped")) out.push({ ...live, label: live.label ?? rec.label });
		}
		return out;
	}

	/**
	 * Whether an instance is surely gone at the host: its own read says so, or (that read refused) it is not on the list.
	 * null: the host could not be asked at all.
	 */
	async confirmGone(id: string, label?: string): Promise<boolean | null> {
		try {
			return (await this.liveById(id, label)).state === "gone";
		} catch {
			return null;
		}
	}

	// ───────────────────────── the kept disk ─────────────────────────

	/** The kept (stopped) card of this install, when there is one and its time has not run out. */
	kept(): SessionRec | undefined {
		return this.d.ledger.data.open.find((s) => s.state === "kept" && !!s.instanceId && (s.keptUntil ?? 0) > this.d.clock.now());
	}

	/** Its storage rate, dollars an hour (the offer's $/GB-month × the disk), or null when the host does not say. */
	storageUsdHour(offer: Offer | undefined, diskGb: number | undefined): number | null {
		const m = offer?.storageUsdGbMonth;
		return typeof m === "number" && m >= 0 && diskGb ? (m * diskGb) / 720 : null;
	}

	/** OFF with «keep the models»: the instance is stopped; a record at the storage rate stands until keptUntil. */
	private async keepAndClose(why: string): Promise<boolean> {
		const rec = this.rec;
		const hours = this.d.prefs().keepHours ?? 0;
		const rate = this.storageUsdHour(this.offer, rec?.diskGb);
		if (!rec?.instanceId || this.manual || !hours || rate === null || !this.d.host.stop || rec.flight) return false;
		const { clock, ledger, host } = this.d;
		try {
			await host.stop?.(rec.instanceId);
		} catch (error) {
			this.trace(`stop refused: ${(error as HostError).status ?? ""} ${String((error as Error).message ?? "").slice(0, 120)}`);
			return false;
		}
		this.clearAll();
		this.link = undefined;
		const now = clock.now();
		// the GPU session is booked as it ended; the kept disk is a record of its own at the storage rate
		ledger.close(rec.id, { destroyedAt: now, why: `kept ${why}` }, now);
		const keptRec: SessionRec = {
			...rec,
			id: crypto.randomBytes(6).toString("hex"),
			state: "kept",
			offer: { ...rec.offer, usdHour: rate, downUsdGb: 0, upUsdGb: 0 },
			createdAt: now,
			rentedAt: now,
			readyAt: undefined,
			destroyedAt: undefined,
			downBytes: 0,
			upBytes: 0,
			jobs: {},
			// kept while Gaziyav is open, but deleted when no own-card job came for the keep time (default 2 h: an app left
			// open overnight does not pay all night); the quit or the next launch deletes it too
			keptUntil: now + Math.max(1, hours) * 3600_000,
			token: rec.token,
		};
		ledger.intent(keptRec);
		this.rec = undefined;
		this.offer = undefined;
		this.cls = undefined;
		this.packsReady = new Set();
		this.armKept();
		return true;
	}

	// ───────────────────────── the models' volume (Vast local volume: «keep the models», the owner, 28.11) ─────────────────────────

	/** Set while the start looks for a card on the volume's machine only. */
	private machineOnly?: string;
	/** The volume this session's card has linked (its OFF starts the volume's keep time). */
	private volumeInUse = false;

	/** The download of the job's own model on a card of this class (the volume and the disk always count it). */
	private need0Gb(need: MachineNeed, cls: CardClass): number {
		return need.packsBy?.[cls]?.downloadGb ?? need.downloadGb ?? 0;
	}

	/** The volume a new card takes: the one kept on its machine, else a new one there (when the machine offers volumes). */
	private async volumeForRent(offer: Offer, diskGb: number): Promise<Boot["volume"] | undefined> {
		const p = this.d.prefs();
		const host = this.d.host;
		if ((p.keepHours ?? 1) <= 0 || !host.volumeOffers || !offer.machine) return undefined;
		// the stopped card keeps its own disk (wish 156: download once, keep while the project is open): a volume beside
		// it would bill the same models twice — only an explicitly chosen volume is made
		if (!p.volume) return undefined;
		const frac = (offer as Offer & { gpuFrac?: number }).gpuFrac;
		if (frac === undefined || frac > 0.25) {
			this.trace(`no volume: machine ${offer.machine} has fewer than 4 GPUs of this card (a restart would find none free)`);
			return undefined;
		}
		const v = this.d.book.data.volume;
		if (v?.id && v.machine === offer.machine) return { link: v.id, sizeGb: v.sizeGb, name: v.name, mountPath: VOLUME_PATH };
		if (v) return undefined; // one volume per install: kept elsewhere until its time ends
		const asks = await host.volumeOffers(offer.machine, diskGb).catch(() => []);
		if (!asks.length) {
			this.trace(`no volume offer on machine ${offer.machine}: the models stay on the card's own disk`);
			return undefined;
		}
		this.pendingVolumePrice = asks[0].storageUsdGbMonth;
		return { create: asks[0].id, sizeGb: diskGb, name: volumeName(this.d.ledger.install), mountPath: VOLUME_PATH };
	}
	private pendingVolumePrice?: number;

	private noteVolumeRented(volume: NonNullable<Boot["volume"]>, offer: Offer, cls: CardClass): void {
		const book = this.d.book;
		if (volume.create) {
			book.data.volume = {
				name: volume.name,
				machine: offer.machine,
				host: offer.host,
				card: offer.card,
				cls,
				sizeGb: volume.sizeGb,
				...(this.pendingVolumePrice !== undefined ? { storageUsdGbMonth: this.pendingVolumePrice } : {}),
				inUse: true,
				createdAt: this.d.clock.now(),
			};
			this.trace(`a ${volume.sizeGb} GB volume made on machine ${offer.machine} for the models`);
		} else if (book.data.volume) {
			book.data.volume = { ...book.data.volume, inUse: true, until: undefined };
			this.trace(`the models' volume linked (machine ${offer.machine}): nothing to download`);
		}
		this.volumeInUse = true;
		this.clearTimer("volume" as never);
		book.save();
		// its id: from the account's list once the card is up (the rent answers with the card's id only)
		if (!book.data.volume?.id) void this.resolveVolumeId();
	}

	private async resolveVolumeId(): Promise<void> {
		const v = this.d.book.data.volume;
		if (!v || v.id || !this.d.host.volumes) return;
		for (let i = 0; i < 10; i++) {
			const list = await this.d.host.volumes().catch(() => null);
			const mine = list?.find((x) => x.name === v.name);
			if (mine) {
				this.d.book.data.volume = { ...v, id: mine.id, machine: mine.machine || v.machine };
				this.d.book.save();
				return;
			}
			await this.d.clock.sleep(15_000).catch(() => {});
		}
	}

	/** ON with a kept volume: a free card of the class on that machine, the volume linked. False: none free (said once). */
	private async startOnVolume(need: MachineNeed, usd: number | undefined, signal: AbortSignal, o: EnsureOptions): Promise<boolean> {
		const v = this.d.book.data.volume;
		if (!v?.id || v.inUse || this.manual) return false;
		if (v.until && v.until < this.d.clock.now()) return false;
		this.machineOnly = v.machine;
		let list: Offer[] = [];
		try {
			for (const c of [v.cls as CardClass, ...this.classesFor(need)]) {
				if (!classCovers(c, need.cls) && !(need.also ?? []).includes(c)) continue;
				list = await this.offersFor(c, need, { fresh: true }).catch(() => []);
				if (list.length) break;
			}
		} finally {
			this.machineOnly = undefined;
		}
		this.trace(`volume machine ${v.machine}: ${list.length} free card(s)`);
		if (!list.length) {
			this.set("renting", "The card with your models is busy; renting another one (the models download once more)");
			return false;
		}
		try {
			await this.bootOn(list[0], (v.cls as CardClass) || need.cls, need, usd, signal, o);
			this.d.book.data.volume = { ...(this.d.book.data.volume ?? v), until: undefined };
			this.d.book.save();
			return true;
		} catch (error) {
			if (error instanceof Cancelled || signal.aborted) throw error;
			this.trace(`volume machine start failed: ${(error as Error).message}`);
			return false;
		}
	}

	/** OFF: the card is destroyed; the volume's keep time starts (deleted by itself after it, confirmed). */
	private volumeAfterOff(): void {
		if (!this.volumeInUse) return;
		this.volumeInUse = false;
		const v = this.d.book.data.volume;
		if (!v) return;
		this.d.book.data.volume = { ...v, inUse: false, until: undefined };
		this.d.book.save();
	}

	/** The volume's own end: when its keep time runs out it is deleted (no card on it) and confirmed gone. */
	armVolume(): void {
		this.clearTimer("volume" as never);
		const v = this.d.book.data.volume;
		if (!v || v.inUse || !v.until) return;
		const ms = Math.max(0, v.until - this.d.clock.now());
		(this.timers as Record<string, unknown>).volume = this.d.clock.set(() => void this.dropVolume("time"), ms);
	}

	/**
	 * Wish 157: whether ON would get the same stopped card back (its machine still offers a free card of its kind: the
	 * models are there, no download) — read without renting anything. null: nothing kept, or the machine unknown.
	 */
	async keptFree(): Promise<boolean | null> {
		const k = this.kept();
		const machine = k?.offer.machine;
		if (!k || !machine || this.manual) return null;
		const cls = (k.offer.cls as CardClass) || "fast";
		this.machineOnly = machine;
		try {
			const list = await this.offersFor(cls, { model: "", cls, packs: [], downloadGb: 0 }).catch(() => null);
			return list ? list.some((o) => o.card === k.offer.card) : null;
		} finally {
			this.machineOnly = undefined;
		}
	}

	/** Gaziyav quits (or a launch finds leftovers): the kept disk and the models' volume deleted and confirmed gone. */
	async forgetAll(why: string): Promise<void> {
		if (this.exists()) return;
		if (this.kept()) await this.dropKept(why).catch(() => false);
		if (this.d.book.data.volume) await this.dropVolume(why).catch(() => false);
	}

	/** Deletes the models' volume now (its time ran out, or «delete the saved models»); true when Vast confirms it gone. */
	async dropVolume(why: string): Promise<boolean> {
		const v = this.d.book.data.volume;
		const host = this.d.host;
		if (!v) return true;
		if (this.volumeInUse && this.exists()) return false;
		if (!v.id) await this.resolveVolumeId();
		const id = this.d.book.data.volume?.id;
		if (id && host.deleteVolume) {
			await host.deleteVolume(id).catch((e) => this.trace(`volume delete: ${(e as Error).message}`));
			const list = host.volumes ? await host.volumes().catch(() => null) : [];
			if (list && list.some((x) => x.id === id)) {
				this.trace("the volume is still listed: deleted again in a minute");
				(this.timers as Record<string, unknown>).volume = this.d.clock.set(() => void this.dropVolume(why), 60_000);
				return false;
			}
		}
		this.trace(`the models' volume deleted (${why})`);
		this.d.book.data.volume = undefined;
		this.d.book.save();
		return true;
	}

	/** Deleted on Vast's own site: the record goes, nothing is re-created by itself. */
	async syncVolume(): Promise<void> {
		const v = this.d.book.data.volume;
		if (!v?.id || !this.d.host.volumes) return;
		const list = await this.d.host.volumes().catch(() => null);
		if (list && !list.some((x) => x.id === v.id)) {
			this.d.book.data.volume = undefined;
			this.d.book.save();
		}
	}

	/** The kept disk's own end: destroyed by itself when its time runs out (and confirmed). */
	armKept(): void {
		this.clearTimer("kept" as never);
		const k = this.d.ledger.data.open.find((s) => s.state === "kept");
		if (!k) return;
		const ms = Math.max(0, (k.keptUntil ?? 0) - this.d.clock.now());
		(this.timers as Record<string, unknown>).kept = this.d.clock.set(() => void this.dropKept("time"), ms);
	}

	/** Destroys the kept disk (its time ran out, it could not be started again, or the key changed) and books it. */
	async dropKept(why: string): Promise<boolean> {
		const k = this.d.ledger.data.open.find((s) => s.state === "kept");
		if (!k?.instanceId) return true;
		const { host, ledger, clock } = this.d;
		for (let i = 0; i < 6; i++) {
			try {
				await host.destroy(k.instanceId);
				break;
			} catch {
				await clock.sleep(destroyBackoffMs(i));
			}
		}
		const gone = await this.confirmGone(k.instanceId, k.label);
		if (gone) ledger.close(k.id, { why: `kept ${why}` }, clock.now());
		if (gone && why === "time") {
			this.words = W.keptUnused(this.d.prefs().keepHours ?? 2);
			this.notify();
		} else (this.timers as Record<string, unknown>).kept = clock.set(() => void this.dropKept(why), 60_000);
		return gone === true;
	}

	/**
	 * ON with a kept disk: the same instance is started again — no download; when it does not run within the limit (its
	 * GPU was taken) it is destroyed (confirmed) and a new card is rented, said in one line.
	 */
	private async resumeKept(k: SessionRec, need: MachineNeed, signal: AbortSignal, o: EnsureOptions): Promise<boolean> {
		const { host, clock, ledger } = this.d;
		if (!k.instanceId || !host.start) return false;
		if (this.d.prefs().mode === "off" && !o.byHand && !o.flight) throw words(W.modeOff);
		this.checkSpend(0);
		this.bootTrace = [];
		this.trace(`starting the kept card again (instance ${k.instanceId})`);
		this.set("renting", "The last card is starting again: the models are on it, nothing to download");
		let started = false;
		for (let i = 0; i < 3 && !started; i++) {
			try {
				await host.start(k.instanceId);
				started = true;
			} catch (error) {
				if (i === 2 || !(error instanceof HostError) || error.fault !== "taken") throw error;
				// its GPU is busy right now: a short wait, the same card again (no download if it comes back)
				this.trace(`the kept card's GPU is busy (${error.code ?? error.status ?? ""}): trying it again in 20 s`);
				await clock.sleep(20_000, signal);
			}
		}
		try {
			if (!started) throw new Error("not started");
		} catch (error) {
			// normal on Vast: the host's GPU went to someone else within minutes — destroyed, a fresh card at once
			this.trace(`kept card not restarted (${(error as HostError).code ?? (error as HostError).status ?? ""}): destroyed, renting a new one`);
			this.d.book.keptRestart(false, this.d.clock.now());
			await this.dropKept("not started");
			this.words = W.keptGone;
			return false;
		}
		const until = clock.now() + G.resumeLimitMs;
		let running = false;
		try {
			while (clock.now() < until) {
				if (signal.aborted) throw new Cancelled();
				const live = await this.liveById(k.instanceId, k.label).catch(() => null);
				if (live?.state === "running" && live.address) {
					running = true;
					break;
				}
				if (live?.state === "gone") break;
				await clock.sleep(G.pollHostMs, signal);
			}
		} catch (error) {
			// cancelled while the kept card comes back (wish 164 + 156): stopped again, its record and models stay as they were
			if (error instanceof Cancelled) {
				await host.stop?.(k.instanceId).catch(() => {});
				this.trace("start cancelled: the kept card is stopped again, its models stay");
			}
			throw error;
		}
		this.d.book.keptRestart(running, this.d.clock.now());
		if (!running) {
			this.trace("the kept card did not run in time (its GPU is likely rented)");
			await this.dropKept("gpu taken");
			this.words = W.keptGone;
			return false;
		}
		// the storage record ends; a new session (same instance, same label and token) goes through the usual start
		ledger.close(k.id, { why: "kept resumed" }, clock.now());
		const offer: Offer = {
			id: k.offer.id,
			host: k.offer.host,
			machine: "",
			card: k.offer.card,
			cards: 1,
			vramMb: 0,
			usdHour: 0,
			downMbps: 0,
			downUsdGb: 0,
			upUsdGb: 0,
			diskGb: k.diskGb ?? 0,
			reliability: 1,
			datacenter: true,
			country: "",
			rentableSeconds: 0,
		};
		const live = await this.liveById(k.instanceId, k.label).catch(() => null);
		offer.usdHour = live?.usdHour ?? 0;
		try {
			await this.bootOn(offer, (k.offer.cls as CardClass) || need.cls, need, undefined, signal, o, k);
			return true;
		} catch (error) {
			if (error instanceof Cancelled) throw error;
			this.trace(`the kept card was not usable (${String((error as Error).message).slice(0, 100)}): destroyed`);
			await this.dropKept("not usable").catch(() => false);
			this.words = W.keptGone;
			return false;
		}
	}

	/** Every instance of this install's label prefix without the live session is destroyed. */
	async sweep(): Promise<number> {
		if (this.sweeping || !this.d.host.key()) return 0;
		this.sweeping = true;
		let count = 0;
		try {
			const { host, ledger, clock } = this.d;
			const prefix = `gz-${ledger.install}-`;
			const list = await host.mine(prefix).catch(async (error) => {
				if (error instanceof HostError && error.fault === "key") throw error;
				// the list is refused or unreadable: our own ledger's machines, each asked by its id (said to no one)
				return this.ledgerLive();
			});
			const keep = this.rec?.label;
			const keptNow = this.kept()?.label;
			// a kept disk whose time ran out (the app was closed through its end): destroyed now, confirmed
			if (this.d.ledger.data.open.some((s) => s.state === "kept" && (s.keptUntil ?? 0) <= clock.now())) await this.dropKept("time (at launch)");
			const starting = !!this.starting;
			for (const l of list) {
				if (l.label === keep || (keptNow && l.label === keptNow)) continue;
				const rec = l.label ? ledger.byLabel(l.label) : undefined;
				// a rent in flight has no live record yet: leave it to its own start
				if (starting && rec && !rec.instanceId && clock.now() - rec.createdAt < G.intentStaleMs) continue;
				try {
					await host.destroy(l.id);
					count++;
					if (rec) ledger.close(rec.id, { why: "sweep", instanceId: l.id }, clock.now());
				} catch {}
			}
			const seen = new Set(list.map((l) => l.label));
			for (const rec of [...ledger.data.open]) {
				if (rec.label === keep || rec.state === "kept") continue;
				if (seen.has(rec.label)) continue;
				if (!rec.instanceId && clock.now() - rec.createdAt < G.intentStaleMs) continue;
				ledger.close(rec.id, { why: rec.instanceId ? "gone" : "never rented" }, clock.now());
			}
			if (count && this.phase === "off") {
				this.words = W.leftover;
				this.set("off");
			}
		} catch {
		} finally {
			this.sweeping = false;
		}
		return count;
	}

	/** The sweep now and every 10 min. */
	startSweeps(): void {
		if (this.timers.sweep !== null) return;
		const run = () => {
			this.timers.sweep = this.d.clock.set(run, G.sweepEveryMs);
			void this.sweep();
		};
		run();
	}

	// ───────────────────────── estimates ─────────────────────────

	/** The start's seconds and dollars from the last offers and the host book; null when no offers were read yet. */
	startEstimate(need: { cls: CardClass; downloadGb: number }): { seconds: number; usd: number; usdHour: number } | null {
		// «My machine»: a few seconds to reach it, the models at a home line's speed, nothing to pay
		if (this.manual)
			return {
				seconds: Math.round(5 + (need.downloadGb * 8000) / 400),
				usd: 0,
				usdHour: 0,
			};
		const list = this.lastOffers.get(need.cls);
		const o = list?.[0];
		if (!o) return null;
		const mbps = (this.d.book.downMBps(o.host) ?? 0) * 8 || o.downMbps || 800;
		const boot = this.d.book.startSeconds(o.card) ?? 150;
		const pack = (need.downloadGb * 8 * 1000) / mbps;
		const seconds = Math.round(boot + pack);
		const usd = startCost(o, need.downloadGb, this.d.book.downMBps(o.host)) + (boot / 3600) * o.usdHour;
		return { seconds, usd: Math.round(usd * 1000) / 1000, usdHour: o.usdHour };
	}
}
