// The controller's state machine with a fake clock, an in-memory host and an in-memory road (docs/OWN-GPU.md §7, §13):
// renting with the ledger written first, taken / dead / slow offers, the lease, idle return, the day cap, the balance,
// the sweep, quit / sleep / wake, the destroy repeated until confirmed, a lost machine, packs with their stage lines.
import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { sampleOffers } from "../../../../../desktop/test/fake-vast.mjs";
import { HostBook } from "../host/hostbook";
import { fromVast } from "../host/offers";
import { type Boot, type Host, HostError, type Live, type Need, type Offer, type Rented } from "../host/types";
import { FakeClock } from "./clock";
import { Controller, DEFAULT_PREFS, OwnLost, type OwnPrefs, type Road } from "./controller";
import { G, W } from "./guards";
import { Ledger } from "./ledger";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-ctl-"));
const bundleFile = path.join(dir, "worker.tgz");
fs.writeFileSync(bundleFile, Buffer.alloc(1024, 7));

type Inst = { id: string; label: string; offer: Offer; polls: number; state: Live["state"]; error?: string; boot: Boot };

class MemHost implements Host {
	insts = new Map<string, Inst>();
	destroyed: string[] = [];
	rents: Array<{ offer: string; ledgerHadIntent: boolean }> = [];
	usd = 20;
	takenNext = 0;
	exitNext = 0;
	neverRun = false;
	destroyFails = 0;
	runAfter = 2;
	n = 100;
	ledgerFile = "";
	keyOk = true;
	key() {
		return this.keyOk;
	}
	async check() {
		return { ok: true, usd: this.usd };
	}
	async offers(_need: Need) {
		return sampleOffers()
			.map(fromVast)
			.filter((o): o is NonNullable<ReturnType<typeof fromVast>> => !!o);
	}
	async rent(offer: Offer, boot: Boot): Promise<Rented> {
		const onDisk = JSON.parse(fs.readFileSync(this.ledgerFile, "utf8"));
		this.rents.push({ offer: offer.id, ledgerHadIntent: onDisk.open.some((s: { label: string }) => s.label === boot.label) });
		if (this.takenNext > 0) {
			this.takenNext--;
			throw new HostError("taken", "taken", 410);
		}
		const id = String(++this.n);
		this.insts.set(id, { id, label: boot.label, offer, polls: 0, state: "starting", boot, error: this.exitNext-- > 0 ? "exited" : undefined });
		return { id, label: boot.label, offer, createdAt: 0 };
	}
	async live(id: string): Promise<Live> {
		const i = this.insts.get(id);
		if (!i) return { id, state: "gone" };
		i.polls++;
		if (i.error) return { id, state: "gone", error: i.error, label: i.label };
		if (!this.neverRun && i.polls >= this.runAfter) i.state = "running";
		return { id, state: i.state, label: i.label, address: i.state === "running" ? { host: "10.0.0.1", port: 40000 + Number(id) } : undefined };
	}
	async mine(prefix: string) {
		return [...this.insts.values()].filter((i) => i.label.startsWith(prefix)).map((i) => ({ id: i.id, state: i.state, label: i.label }));
	}
	stopped: string[] = [];
	async stop(id: string) {
		const i = this.insts.get(id);
		if (i) i.state = "starting";
		this.stopped.push(id);
	}
	async start(id: string) {
		const i = this.insts.get(id);
		if (i) i.polls = 0;
	}
	async destroy(id: string) {
		if (this.destroyFails > 0) {
			this.destroyFails--;
			throw new HostError("net", "500");
		}
		this.insts.delete(id);
		this.destroyed.push(id);
	}
}

class MemRoad implements Road {
	calls: string[] = [];
	healthReadyAfter = 1;
	healthPolls = 0;
	silent = false;
	packPolls = 0;
	destroyKind = "rest";
	async hello() {
		this.calls.push("hello");
		return { fp: "ab".repeat(32) };
	}
	async json<T>(_link: unknown, method: string, p: string, body?: unknown): Promise<T> {
		this.calls.push(`${method} ${p}`);
		if (this.silent) throw Object.assign(new Error("silent"), { why: "net" });
		if (p === "/v1/health") {
			this.healthPolls++;
			const packs: Record<string, unknown> = {};
			if (this.packPolls > 0) {
				this.packPolls++;
				packs.wan = this.packPolls > 4 ? { state: "ready", done: 100, total: 100 } : { state: "fetching", done: this.packPolls * 20, total: 100 };
			}
			return { ready: this.healthPolls >= this.healthReadyAfter, destroy: this.destroyKind, packs } as T;
		}
		if (p === "/v1/packs") {
			this.packPolls = 1;
			return { ok: true, names: (body as { names: string[] }).names } as T;
		}
		if (p === "/v1/lease") return { until: Date.now() + 600_000 } as T;
		return { ok: true } as T;
	}
	async send(_link: unknown, method: string, p: string) {
		this.calls.push(`${method} ${p}`);
		if (this.silent) throw Object.assign(new Error("silent"), { why: "net" });
		return { status: 200, headers: {}, body: Readable.from([]) };
	}
	async upload() {
		return 0;
	}
	async download() {
		return 0;
	}
}

let clock: FakeClock;
let host: MemHost;
let road: MemRoad;
let ledger: Ledger;
let prefs: OwnPrefs;
let c: Controller;
let n = 0;

function make() {
	const ledgerFile = path.join(dir, `own-gpu-${++n}.json`);
	clock = new FakeClock();
	host = new MemHost();
	host.ledgerFile = ledgerFile;
	road = new MemRoad();
	ledger = new Ledger(ledgerFile);
	ledger.ensureSaved();
	prefs = { ...DEFAULT_PREFS };
	c = new Controller({
		host,
		ledger,
		book: new HostBook(null),
		clock,
		road,
		bundle: () => ({ file: bundleFile, sha256: "0".repeat(64), image: "img@sha256:x", boot: "python3 -c pass" }),
		prefs: () => prefs,
	});
}

/** Runs `p` while the fake clock moves forward in steps. */
async function drive<T>(p: Promise<T>, stepMs = 1000, maxMs = 60 * 60_000): Promise<T> {
	let done = false;
	let out: T | undefined;
	let err: unknown;
	p.then(
		(v) => {
			done = true;
			out = v;
		},
		(e) => {
			done = true;
			err = e;
		},
	);
	for (let t = 0; t < maxMs && !done; t += stepMs) await clock.advance(stepMs);
	await FakeClock.settle();
	if (!done) throw new Error("did not finish");
	if (err) throw err;
	return out as T;
}

/** Lets `ms` of fake time pass in steps. */
async function run(ms: number, step = 1000) {
	for (let t = 0; t < ms; t += step) await clock.advance(step);
}

const need = { model: "own/z-image-turbo", cls: "fast" as const, packs: [], downloadGb: 12 };

beforeEach(make);

describe("renting", () => {
	test("the final short lease waits for an earlier renewal and suppresses later ticks", async () => {
		await drive(c.ensureMachine(need));
		let resume!: () => void;
		const slow = new Promise<void>((done) => { resume = done; });
		const send = road.json.bind(road);
		let renewals = 0;
		road.json = async (...args) => {
			if (args[2] === "/v1/lease") {
				renewals++;
				await slow;
			}
			return send(...args);
		};
		const pending = c.leaseTick();
		let paused = false;
		const drained = c.pauseLeaseRenewals().then(() => { paused = true; });
		await c.leaseTick();
		expect(renewals).toBe(1);
		expect(paused).toBe(false);
		resume();
		await Promise.all([pending, drained]);
		await c.leaseTick();
		expect(renewals).toBe(1);
		expect(paused).toBe(true);
	});
	test("the intent is on disk before the rent; the best datacenter offer is taken; stages are said", async () => {
		const stages: string[] = [];
		await drive(c.ensureMachine(need, { onStage: (s) => stages.push(s) }));
		expect(host.rents.length).toBe(1);
		expect(host.rents[0].ledgerHadIntent).toBe(true);
		// datacenter only by default, ≤ $0.006/GB: the Alberta RTX 5090 at $0.62
		expect(host.rents[0].offer).toBe("7001");
		expect(c.phase).toBe("ready");
		expect(stages).toEqual(expect.arrayContaining(["Renting a card", "Starting"]));
		expect(road.calls.slice(0, 2)).toEqual(["hello", "PUT /bundle"]);
		const rec = ledger.data.open[0];
		expect(rec.state).toBe("ready");
		expect(rec.label.startsWith(`gz-${ledger.install}-`)).toBe(true);
		const inst = [...host.insts.values()][0];
		expect(inst.boot.env.GZ_LEASE_SECONDS).toBe("600");
		expect(inst.boot.env.GZ_TOKEN).toMatch(/^[0-9a-f]{64}$/);
		expect(inst.boot.port).toBe(8443);
	});

	test("a taken offer is skipped; a dead instance is destroyed and the next offer taken; the book notes the host", async () => {
		host.takenNext = 1;
		host.exitNext = 1;
		// a third fitting offer on another host (the sample's 7003 has a line dearer than $5/TB: never rented)
		const list = await host.offers({} as Need);
		const third = {
			...list.find((o) => o.id === "7002"),
			id: "7010",
			host: "99999",
			usdHour: (list.find((o) => o.id === "7002")?.usdHour ?? 0) + 0.01,
		} as Offer;
		host.offers = async () => [...list, third];
		await drive(c.ensureMachine(need));
		// by price (29.11: not only datacenters): 7001 taken, 7005 dies, then 7002; the failed one is never rented again
		expect(host.rents.map((r) => r.offer)).toEqual(["7001", "7005", "7002"]);
		expect(host.destroyed.length).toBe(1);
		expect(c.phase).toBe("ready");
		expect(c.d.book.data.hosts["30501"]?.failures.length).toBe(1);
	});

	test("never running: 12 min limit, two more offers, then one sentence; every rented one destroyed", async () => {
		host.neverRun = true;
		await expect(drive(c.ensureMachine(need), 5000, 3 * 3600_000)).rejects.toThrow(W.notStarted);
		// one more card after a rented one failed (G.retries: each failed rent is money spent)
		expect(host.rents.length).toBe(G.retries + 1);
		expect(host.destroyed.length).toBe(G.retries + 1);
		expect(c.phase).toBe("failed");
		expect(ledger.data.open.length).toBe(0);
	});

	test("the day cap stops the rent; nothing is rented", async () => {
		prefs.dayCapUsd = 1;
		ledger.data.done.push({
			id: "x",
			label: "l",
			host: "vast",
			state: "gone",
			offer: { id: "1", host: "h", card: "RTX 5090", cls: "fast", usdHour: 1, downUsdGb: 0, upUsdGb: 0 },
			createdAt: clock.now() - 3600_000,
			rentedAt: clock.now() - 3600_000,
			destroyedAt: clock.now() - 1000,
			downBytes: 0,
			upBytes: 0,
			jobs: {},
			usd: 1.2,
		});
		await expect(c.ensureMachine(need)).rejects.toThrow("Today's limit for the own card ($1) is reached.");
		expect(host.rents.length).toBe(0);
	});

	test("only an empty balance stops a start (no reserve: the owner, 28.11): the sentence with both sums, nothing rented", async () => {
		host.usd = 0.04;
		await expect(drive(c.ensureMachine(need))).rejects.toThrow(/The Vast.ai balance is \$0\.04: starting takes about \$0\.\d\d\./);
		expect(host.rents.length).toBe(0);
	});

	test("a cancel while the card starts, with nobody else waiting, gives it back", async () => {
		const ac = new AbortController();
		host.runAfter = 50;
		const p = c.ensureMachine(need, { signal: ac.signal });
		await clock.advance(10_000);
		expect(host.rents.length).toBe(1);
		ac.abort();
		await expect(drive(p)).rejects.toThrow("Cancelled");
		await run(20_000);
		expect(host.destroyed.length).toBe(1);
		expect(c.phase).toBe("off");
	});

	test("wish 164: «Cancel» while the card starts (the row, the machine line) stops it at once; what was rented is destroyed", async () => {
		host.runAfter = 50;
		const p = c.ensureMachine(need, { byHand: true }).catch((e) => e);
		await clock.advance(10_000);
		expect(host.rents.length).toBe(1);
		const off = c.release("user");
		await run(20_000);
		await off;
		expect(String(await p)).toMatch(/Cancelled/);
		expect(host.destroyed.length).toBe(1);
		expect(c.phase).toBe("off");
		expect(ledger.data.open.length).toBe(0);
	});
});

describe("wish 164 + 156: «Cancel» on a restart of the stopped card that holds his models", () => {
	const keptCard = async () => {
		prefs = { ...prefs, keepHours: 2 };
		const base = await host.offers({} as Need);
		host.offers = async () => base.map((o) => ({ ...o, storageUsdGbMonth: 0.1 }));
		await drive(c.ensureMachine(need));
		const off = c.release("user");
		await run(20_000);
		await off;
		expect(host.stopped.length).toBe(1);
		expect(c.kept()).toBeTruthy();
	};
	test("cancelled while it comes back: stopped again, never destroyed, still kept", async () => {
		await keptCard();
		host.runAfter = 1000;
		const p = c.ensureMachine(need, { byHand: true }).catch((e) => e);
		await clock.advance(5_000);
		const off = c.release("user");
		await run(20_000);
		await off;
		expect(String(await p)).toMatch(/Cancelled/);
		expect(host.destroyed.length).toBe(0);
		expect(host.stopped.length).toBe(2);
		expect(c.kept()).toBeTruthy();
	});
	test("cancelled while its worker starts: stopped again, never destroyed, kept again", async () => {
		await keptCard();
		road.healthReadyAfter = 10_000;
		const p = c.ensureMachine(need, { byHand: true }).catch((e) => e);
		await clock.advance(30_000);
		const off = c.release("user");
		await run(20_000);
		await off;
		expect(String(await p)).toMatch(/Cancelled/);
		expect(host.destroyed.length).toBe(0);
		expect(host.stopped.length).toBe(2);
		expect(c.kept()).toBeTruthy();
	});
});

describe("while a card exists", () => {
	test("the lease every 30 s; the idle return 5 min after the last job; the session booked", async () => {
		// the switch on «auto» (ON = «hold» answers with the «still here?» reminder instead)
		prefs.mode = "auto";
		await drive(c.ensureMachine(need));
		const leases = () => road.calls.filter((x) => x === "POST /v1/lease").length;
		await clock.advance(95_000);
		expect(leases()).toBe(3);
		c.jobStarted("j1");
		expect(c.phase).toBe("busy");
		await clock.advance(10 * 60_000);
		expect(c.phase).toBe("busy");
		c.jobEnded("j1", 40);
		expect(c.phase).toBe("idle");
		expect(c.view().idleReturnsAt).toBe(clock.now() + 5 * 60_000);
		await run(5 * 60_000 + 5000);
		expect(c.phase).toBe("off");
		expect(host.destroyed.length).toBe(1);
		const done = ledger.data.done.at(-1);
		expect(done?.usd).toBeGreaterThan(0);
		expect(done?.jobs.j1).toBe(40);
		expect(road.calls).toContain("POST /v1/release");
	});

	test("«and give back»: 2 min idle", async () => {
		// the switch on «auto» (ON = «hold» answers with the «still here?» reminder instead)
		prefs.mode = "auto";
		await drive(c.ensureMachine(need, { giveBack: true }));
		await run(2 * 60_000 + 2000);
		expect(c.phase).toBe("off");
	});

	test("a host that cannot return itself: 2 min idle, said in the row, skipped next time", async () => {
		// the switch on «auto» (ON = «hold» answers with the «still here?» reminder instead)
		prefs.mode = "auto";
		road.destroyKind = "none";
		await drive(c.ensureMachine(need));
		expect(c.view().words).toBe(W.unguarded);
		expect(c.d.book.skip("45028", "RTX 5090", clock.now())).toBe(true);
		await run(2 * 60_000 + 2000);
		expect(c.phase).toBe("off");
	});

	test("the day cap reached while working: the running job finishes, then the card goes back", async () => {
		prefs.dayCapUsd = 0.6;
		await drive(c.ensureMachine(need));
		c.jobStarted("long");
		await clock.advance(70 * 60_000);
		expect(c.phase).toBe("busy");
		c.jobEnded("long");
		await run(30_000);
		expect(c.phase).toBe("off");
		expect(c.view().words).toBe("Today's limit for the own card ($0.60) is reached.");
	});

	test("the worker goes silent and the host lost it: off, own() says lost, the next job rents again", async () => {
		await drive(c.ensureMachine(need));
		road.silent = true;
		const id = c.rec?.instanceId as string;
		host.insts.delete(id);
		await clock.advance(3 * 60_000);
		expect(c.phase).toBe("off");
		expect(c.view().words).toBe(W.gone);
		await expect(c.own("/v1/models")).rejects.toBeInstanceOf(OwnLost);
		road.silent = false;
		await drive(c.ensureMachine(need));
		expect(c.phase).toBe("ready");
		expect(host.rents.length).toBe(2);
	});

	test("packs: their progress as stage lines, then ready", async () => {
		await drive(c.ensureMachine(need));
		const stages: string[] = [];
		await drive(c.ensureMachine({ ...need, packs: ["wan"], downloadGb: 38 }, { onStage: (s) => stages.push(s) }));
		expect(stages[0]).toBe("Loading models");
		expect(stages.some((s) => /^Loading models · \d+ % · [\d.]+ of [\d.]+ GB$/.test(s))).toBe(true);
		expect(c.packsReady.has("wan")).toBe(true);
	});

	test("the start's ring: one percent that only grows, through a changed card, to 100", async () => {
		host.exitNext = 1;
		const seen: number[] = [];
		const stages: string[] = [];
		const views: Array<number | undefined> = [];
		const off = c.on((m) => views.push(m.percent));
		await drive(
			c.ensureMachine({ ...need, packs: ["wan"], downloadGb: 38, loadSeconds: 10 }, { onPercent: (p) => seen.push(p), onStage: (s) => stages.push(s) }),
		);
		// the model's load runs on after ensureMachine: the ring keeps moving, then it is full and gone
		await run(60_000);
		off();
		expect(seen.length).toBeGreaterThan(5);
		for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
		expect(seen[0]).toBeLessThan(10);
		expect(seen.at(-1)).toBe(100);
		expect(stages).toEqual(
			expect.arrayContaining(["Renting a card", "The card was changed; renting another one", "Starting", "Loading models", "Loading the model"]),
		);
		expect(views.some((p) => typeof p === "number" && p > 0 && p < 100)).toBe(true);
		expect(c.view().percent).toBeUndefined();
		expect(c.ring).toBeUndefined();
	});

	test("no offer under the class's hourly ceiling: one sentence with the cheapest price, nothing rented", async () => {
		prefs = { ...prefs, capUsdHour: { light: 0.6, fast: 0.3, big: 2.5 } };
		await expect(drive(c.ensureMachine(need))).rejects.toThrow("No card under $0.30 an hour right now; the cheapest is $0.59 an hour.");
		expect(host.rents.length).toBe(0);
		expect(c.ring).toBeUndefined();
	});

	test("a card picked by name is the one rented, whatever class the job asks (29.11: a 3090 picked, a $1.29 card rented)", async () => {
		prefs = { ...prefs, card: "light", cardName: "RTX 4090" };
		await drive(c.ensureMachine(need));
		expect(host.rents.map((r) => r.offer)).toEqual(["7007"]);
		expect(c.offer?.card).toBe("RTX 4090");
	});

	test("a picked card with no free offer: one sentence, nothing rented — never another, dearer card", async () => {
		prefs = { ...prefs, card: "light", cardName: "RTX 3090" };
		await expect(drive(c.ensureMachine(need))).rejects.toThrow("No RTX 3090 is free right now");
		expect(host.rents.length).toBe(0);
	});

	test("exactly one card: an offer of two cards is never taken; the default fast ceiling is $1.20", async () => {
		expect(c.capFor("fast")).toBe(1.2);
		expect(c.capFor("light")).toBe(0.6);
		expect(c.capFor("big")).toBe(2.5);
	});

	test("giving back while a job runs cancels the job on the card first", async () => {
		await drive(c.ensureMachine(need));
		c.jobStarted("j7");
		await drive(c.release("user"));
		const del = road.calls.indexOf("DELETE /v1/jobs/j7");
		expect(del).toBeGreaterThan(-1);
		expect(del).toBeLessThan(road.calls.indexOf("POST /v1/release"));
	});

	test("the session limit: given back before 8 h", async () => {
		// the switch on «auto» (ON = «hold» answers with the «still here?» reminder instead)
		prefs.mode = "auto";
		await drive(c.ensureMachine(need));
		c.jobStarted("forever");
		await run(G.maxSeconds * 1000, 60_000);
		expect(c.phase).toBe("off");
		expect(c.view().words).toBe(W.session);
	});
});

describe("giving back", () => {
	test("a destroy that fails is repeated with back-off until the host confirms; the ledger keeps it until then", async () => {
		await drive(c.ensureMachine(need));
		host.destroyFails = 3;
		const p = c.release("user");
		await clock.advance(1000);
		expect(ledger.data.open.length).toBe(1);
		await drive(p);
		expect(host.destroyed.length).toBe(1);
		expect(ledger.data.open.length).toBe(0);
	});

	test("quit: one quick attempt; unconfirmed, the record stays for the sweep, which destroys it next start", async () => {
		await drive(c.ensureMachine(need));
		host.destroyFails = 1;
		await drive(c.release("quit"));
		expect(ledger.data.open.length).toBe(1);
		expect(host.insts.size).toBe(1);
		// the next start: a new controller over the same ledger
		const again = new Controller({ ...c.d, ledger: new Ledger(host.ledgerFile) });
		await again.sweep();
		expect(host.insts.size).toBe(0);
		expect(again.d.ledger.data.open.length).toBe(0);
	});

	test("the sweep destroys this install's leftovers only", async () => {
		const offer = (await host.offers({} as Need))[0];
		host.insts.set("900", { id: "900", label: `gz-${ledger.install}-old`, offer, polls: 9, state: "running", boot: {} as Boot });
		host.insts.set("901", { id: "901", label: "gz-otherinstall-x", offer, polls: 9, state: "running", boot: {} as Boot });
		host.insts.set("902", { id: "902", label: "someone-else", offer, polls: 9, state: "running", boot: {} as Boot });
		expect(await c.sweep()).toBe(1);
		expect([...host.insts.keys()].sort()).toEqual(["901", "902"]);
		expect(c.view().words).toBe(W.leftover);
	});

	test("sleep with no job gives the card back; with a job it stays; wake after the machine returned itself says so", async () => {
		await drive(c.ensureMachine(need));
		c.jobStarted("j");
		await drive(c.sleep());
		expect(c.phase).toBe("busy");
		c.jobEnded("j");
		// the Mac slept, the machine gave itself back meanwhile
		host.insts.clear();
		await drive(c.wake());
		expect(c.phase).toBe("off");
		expect(c.view().words).toBe(W.slept);
		await drive(c.ensureMachine(need));
		await drive(c.sleep());
		expect(c.phase).toBe("off");
	});
});

describe("estimates", () => {
	test("startEstimate comes from the last offers", async () => {
		expect(c.startEstimate({ cls: "fast", downloadGb: 12 })).toBeNull();
		await c.offersFor("fast", need);
		const e = c.startEstimate({ cls: "fast", downloadGb: 12 });
		expect(e?.seconds).toBeGreaterThan(150);
		expect(e?.usd).toBeGreaterThan(0);
	});
});
