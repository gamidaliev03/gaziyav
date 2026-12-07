// The whole loop on this Mac, real sockets and the real clock (timers shortened): Vast's REST client against
// GaziyavShell/test/fake-vast.mjs, which starts a worker stand-in on loopback per rented instance; the real pinned road;
// the controller. A picture end to end, the machine returning itself when the app goes silent, the host dying mid-job and
// the job made on a second machine, the flight's three lines. Plus the ledger's and the session's arithmetic.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FAKE_VAST_KEY, startFakeVast } from "../../../../../desktop/test/fake-vast.mjs";
import { realWorkerAvailable } from "../../../../../desktop/test/fake-gpu-worker.mjs";
import { HostBook } from "../host/hostbook";
import { parseInvite, formatInvite } from "../host/invite";
import { ManualHost } from "../host/manual";
import { VastHost } from "../host/vast";
import { hello, send, sendJson } from "../transport/client";
import { download, upload } from "../transport/files";
import { realClock } from "./clock";
import { Controller, DEFAULT_PREFS, OwnLost, type Road } from "./controller";
import { FLIGHT_JOBS, runFlight } from "./flight";
import { G } from "./guards";
import { dayOf, Ledger } from "./ledger";
import { balanceDrift, sessionUsd, splitByJobs } from "./session";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-loop-"));
const bundleFile = path.join(dir, "worker.tgz");
fs.writeFileSync(bundleFile, crypto.randomBytes(4096));
const bundleSha = crypto.createHash("sha256").update(fs.readFileSync(bundleFile)).digest("hex");
const np = () => null;
const road: Road = {
	hello: (a, t, o) => hello(a, t, { ...o, proxy: np }),
	json: (l, m, p, b, o) => sendJson(l, m, p, b, { ...o, proxy: np }),
	send: (l, m, p, o) => send(l, m, p, { ...o, proxy: np }),
	upload: (l, f, s, o) => upload(l, f, s, { ...o, proxy: np }),
	download: (l, j, n, d, o) => download(l, j, n, d, { ...o, proxy: np }),
};

let fake: Awaited<ReturnType<typeof startFakeVast>>;
const saved = { ...G };
beforeAll(async () => {
	Object.assign(G, { pollHostMs: 150, pollHealthMs: 100, silentMs: 300, leaseEveryMs: 400 });
	fake = await startFakeVast();
	fake.mode.bootMs = 200;
	fake.mode.worker = { readyMs: 150, jobMs: 400, packMs: 300 };
});
afterAll(async () => {
	Object.assign(G, saved);
	await fake.close();
	fs.rmSync(dir, { recursive: true, force: true });
});

function controller(n: string, prefs: () => typeof DEFAULT_PREFS = () => DEFAULT_PREFS) {
	return new Controller({
		host: new VastHost({ key: () => FAKE_VAST_KEY, base: fake.base, pollGapMs: 100 }),
		ledger: new Ledger(path.join(dir, `${n}.json`)),
		book: new HostBook(path.join(dir, `${n}-hosts.json`)),
		clock: realClock,
		road,
		bundle: () => ({ file: bundleFile, sha256: bundleSha, image: "img@sha256:0", boot: "python3 -c pass" }),
		prefs,
	});
}

async function makePicture(c: Controller, key: string): Promise<string> {
	const sample = path.join(dir, `${key}-ref.bin`);
	fs.writeFileSync(sample, crypto.randomBytes(20_000));
	const handle = await c.sendFile(sample);
	const job = (await (await c.own("/v1/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "own/z-image-turbo", input: { prompt: "a cat", image: handle }, key }) })).json()) as { id: string };
	c.jobStarted(key);
	try {
		for (;;) {
			const s = (await (await c.own(`/v1/jobs/${job.id}`)).json()) as { status: string; outputs?: Array<{ sha256: string }> };
			if (s.status === "done") {
				const dest = path.join(dir, `${key}.png`);
				await c.fetchResult(job.id, 0, dest, { expect: s.outputs?.[0]?.sha256 });
				return dest;
			}
			if (s.status === "failed") throw new Error("failed");
			await new Promise((r) => setTimeout(r, 100));
		}
	} finally {
		c.jobEnded(key, 0.4);
	}
}

describe("the loop on stand-ins", () => {
	test("a picture end to end; given back; the session booked with the bytes", async () => {
		const c = controller("a");
		const stages: string[] = [];
		await c.ensureMachine({ model: "own/z-image-turbo", cls: "fast", packs: ["z-image-turbo"], downloadGb: 12 }, { onStage: (s) => stages.push(s) });
		expect(c.phase).toBe("ready");
		expect(stages).toEqual(expect.arrayContaining(["Renting a card", "Starting", "Loading models"]));
		const models = (await (await c.own("/v1/models")).json()) as { models: Array<{ model_id: string }> };
		expect(models.models[0].model_id).toBe("own/z-image-turbo");
		const file = await makePicture(c, "pic1");
		expect(fs.readFileSync(file).subarray(1, 4).toString()).toBe("PNG");
		expect(c.phase).toBe("idle");
		await c.release("user");
		expect(c.phase).toBe("off");
		expect(fake.destroyed.at(-1)?.by).toBe("app");
		const s = c.d.ledger.data.done.at(-1);
		expect(s?.downBytes).toBeGreaterThan(20_000);
		expect(s?.upBytes).toBeGreaterThan(0);
		expect(s?.jobs.pic1).toBe(0.4);
	}, 30_000);

	test("the app goes silent: the machine returns itself on its own clock", async () => {
		const c = controller("b");
		await c.ensureMachine({ model: "x", cls: "fast", packs: [], downloadGb: 1 }, { leaseSeconds: 1 });
		const id = c.rec?.instanceId;
		c.leasePaused = true;
		for (let i = 0; i < 60 && !fake.destroyed.some((d: { id: string }) => d.id === id); i++) await new Promise((r) => setTimeout(r, 100));
		expect(fake.destroyed.find((d: { id: string }) => d.id === id)).toMatchObject({ by: "self", why: "lease" });
		c.forget("returned itself");
	}, 30_000);

	test("the host dies mid-job: the job is made again on a second machine", async () => {
		const c = controller("c");
		const need = { model: "own/z-image-turbo", cls: "fast" as const, packs: [], downloadGb: 1 };
		await c.ensureMachine(need);
		const first = c.rec?.instanceId as string;
		await fake.kill(first);
		let lost = false;
		try {
			await makePicture(c, "pic2");
		} catch (e) {
			lost = e instanceof OwnLost;
		}
		expect(lost).toBe(true);
		await c.ensureMachine(need);
		expect(c.rec?.instanceId).not.toBe(first);
		const file = await makePicture(c, "pic2b");
		expect(fs.existsSync(file)).toBe(true);
		await c.release("user");
	}, 40_000);

	test("the flight: one machine, a verdict per step, the self-return proven, destroyed and confirmed", async () => {
		const c = controller("d");
		Object.assign(G, { flightLeaseSeconds: 1 });
		const r = await runFlight(c, { selfReturnWaitMs: 15_000, jobs: [FLIGHT_JOBS[0]] });
		const names = (r.steps ?? []).map((s) => `${s.step}:${s.verdict}`);
		expect(names).toEqual(["Balance:ok", "Find a card:ok", "Rent:ok", "Start:ok", "A test picture:ok", "Self return:ok", "Destroyed:ok"]);
		expect(r.lines).toContain("The card gave itself back when the app went silent.");
		expect(r.lines.some((l) => /^A test picture was made in \d+ s\.$/.test(l))).toBe(true);
		expect(r.destroyed).toBe(true);
		expect(r.ok).toBe(true);
		expect(c.d.book.data.proven["own/z-image-turbo"]).toBeGreaterThan(0);
		expect(c.phase).toBe("off");
		expect(fake.instances.size).toBe(0);
	}, 60_000);

	test("the flight's hard cap: a step that would pass it is left out, the machine still goes back and is confirmed gone", async () => {
		const c = controller("cap");
		const r = await runFlight(c, { selfReturnWaitMs: 5_000, jobs: [FLIGHT_JOBS[0]], capUsd: 0.0001 });
		// the balance must cover the cap: $5 does; the picture's estimate does not fit under $0.0001
		const pic = r.steps?.find((s) => s.step === "A test picture");
		expect(pic?.verdict).toBe("skipped");
		expect(r.destroyed).toBe(true);
		expect(fake.instances.size).toBe(0);
	}, 60_000);

	test("a key that reads the balance but may not list machines: accepted, starts a card, makes a job, returns it", async () => {
		fake.mode.deny = ["list"];
		try {
			const c = controller("scoped");
			expect((await c.d.host.check()).ok).toBe(true);
			await c.ensureMachine({ model: "own/z-image-turbo", cls: "fast", packs: [], downloadGb: 1 });
			expect(c.phase).toBe("ready");
			const file = await makePicture(c, "scoped1");
			expect(fs.existsSync(file)).toBe(true);
			const id = c.rec?.instanceId as string;
			await c.release("user");
			expect(await c.confirmGone(id, c.rec?.label)).toBe(true);
			// the sweep cannot list: it falls back on the ledger by itself and throws nothing
			expect(await c.sweep()).toBe(0);
			expect(fake.instances.size).toBe(0);
		} finally {
			fake.mode.deny = [];
		}
	}, 40_000);

	test("a key that may not show one machine: the list by label stands in while it starts", async () => {
		fake.mode.deny = ["show"];
		try {
			const c = controller("noshow");
			await c.ensureMachine({ model: "x", cls: "fast", packs: [], downloadGb: 1 });
			expect(c.phase).toBe("ready");
			await c.release("user");
			expect(fake.instances.size).toBe(0);
		} finally {
			fake.mode.deny = [];
		}
	}, 40_000);

	test("Vast refuses the rent itself: one sentence, nothing rented", async () => {
		fake.mode.deny = ["rent"];
		try {
			const c = controller("norent");
			const e = await c.ensureMachine({ model: "x", cls: "fast", packs: [], downloadGb: 1 }).catch((x) => x);
			expect(String(e?.message)).toBe("Vast.ai would not start a card with this key. Make a new key on Vast.ai and paste it here.");
			expect(c.phase).toBe("failed");
			expect(fake.instances.size).toBe(0);
		} finally {
			fake.mode.deny = [];
		}
	}, 40_000);
});

describe("the cheap seat and the crew's card on stand-ins", () => {
	test("the cheap seat: an interruptible card at its bid; outbid mid-job, the stopped card is destroyed and the job made on another", async () => {
		const c = controller("eco", () => ({ ...DEFAULT_PREFS, economy: true }));
		const need = { model: "own/z-image-turbo", cls: "fast" as const, packs: [], downloadGb: 1 };
		await c.ensureMachine(need);
		const first = c.rec?.instanceId as string;
		const inst = fake.instances.get(first);
		expect(typeof inst.bid).toBe("number");
		expect(inst.bid).toBeLessThan(inst.offer.dph_total);
		await fake.outbid(first);
		let lost = false;
		try {
			await makePicture(c, "eco1");
		} catch (e) {
			lost = e instanceof OwnLost;
		}
		expect(lost).toBe(true);
		// the stopped card does not stay (it would bill its disk)
		expect(fake.instances.has(first)).toBe(false);
		await c.ensureMachine(need);
		expect(c.rec?.instanceId).not.toBe(first);
		expect(fs.existsSync(await makePicture(c, "eco2"))).toBe(true);
		await c.release("user");
		expect(fake.instances.size).toBe(0);
	}, 60_000);

// Crew tokens and activity are implemented by the optional Python worker; the mini worker only covers one owner.
test.skipIf(!realWorkerAvailable())("the crew: an invite line, a member makes a picture on the renter's card, the card stays warm while the member works", async () => {
		const savedIdle = G.idleOverrideMin;
		const renter = controller("crew-r");
		await renter.ensureMachine({ model: "x", cls: "fast", packs: [], downloadGb: 1 });
		const got = await renter.invite("Ann");
		expect(got).not.toBeNull();
		const line = formatInvite({ token: got?.token as string, fp: got?.fp as string, addrs: [got?.addr as { host: string; port: number }] });
		const inv = parseInvite(line);
		expect(inv?.fp).toBe(renter.link?.fp);
		const member = new Controller({
			host: new ManualHost({ invite: () => inv }),
			ledger: new Ledger(path.join(dir, "crew-m.json")),
			book: new HostBook(path.join(dir, "crew-m-hosts.json")),
			clock: realClock,
			road,
			bundle: () => ({ file: bundleFile, sha256: bundleSha, image: "img@sha256:0", boot: "python3 -c pass" }),
			prefs: () => DEFAULT_PREFS,
		});
		await member.ensureMachine({ model: "own/z-image-turbo", cls: "fast", packs: [], downloadGb: 1 });
		expect(member.phase).toBe("ready");
		expect(fs.existsSync(await makePicture(member, "crew1"))).toBe(true);
		// the member's «give back» only leaves; the renter's card is still on
		await member.release("user");
		const id = renter.rec?.instanceId as string;
		expect(fake.instances.has(id)).toBe(true);
		const h = await renter.d.road.json<{ crew?: { people?: number; members?: Array<{ gpuSeconds: number }> } }>(renter.link as never, "GET", "/v1/health");
		expect(h.crew?.people).toBe(2);
		expect(h.crew?.members?.[0]?.gpuSeconds).toBeGreaterThan(0);
		// the idle time with a member active just now: the card stays; once the members are quiet, it goes back
		G.idleOverrideMin = 0.05;
		renter.armIdle();
		await new Promise((r) => setTimeout(r, 1500));
		// the member is at work (any of its calls counts) while the renter's idle clock runs
		await renter.d.road.json({ addr: got?.addr as never, token: got?.token as string, fp: got?.fp as string }, "GET", "/v1/health");
		await new Promise((r) => setTimeout(r, 3000));
		expect(fake.instances.has(id)).toBe(true);
		G.idleOverrideMin = 0.001;
		renter.armIdle();
		for (let i = 0; i < 80 && fake.instances.has(id); i++) await new Promise((r) => setTimeout(r, 100));
		G.idleOverrideMin = savedIdle;
		await renter.release("user").catch(() => {});
		expect(fake.instances.has(id)).toBe(false);
	}, 60_000);
});

describe("money arithmetic", () => {
	const rec = { createdAt: 0, rentedAt: 0, destroyedAt: 3600_000, offer: { usdHour: 0.6, downUsdGb: 0.004, upUsdGb: 0.004 }, downBytes: 10e9, upBytes: 1e9, jobs: { a: 30, b: 90 } };
	test("session dollars: time × rate + bytes × rates", () => {
		expect(sessionUsd(rec, 0)).toBeCloseTo(0.6 + 0.04 + 0.004, 4);
	});
	test("split across jobs by GPU seconds", () => {
		const s = splitByJobs(rec, 0);
		expect(s.a).toBeCloseTo(0.644 / 4, 3);
		expect(s.b).toBeCloseTo((0.644 * 3) / 4, 3);
	});
	test("balance drift over 10 % is reported", () => {
		expect(balanceDrift({ usd: 1, balanceBefore: 10, balanceAfter: 9 })).toBeNull();
		expect(balanceDrift({ usd: 1, balanceBefore: 10, balanceAfter: 8.5 })).toBe(0.5);
	});
	test("the ledger: today's dollars, the install id kept across reads, fsync'd file mode 600", () => {
		const f = path.join(dir, "led.json");
		const l = new Ledger(f);
		const now = Date.now();
		l.intent({ id: "s1", label: `gz-${l.install}-s1`, host: "vast", state: "intent", offer: { id: "1", host: "h", card: "RTX 5090", cls: "fast", usdHour: 1, downUsdGb: 0, upUsdGb: 0 }, createdAt: now - 1800_000, downBytes: 0, upBytes: 0, jobs: {} });
		expect(new Ledger(f).data.open.length).toBe(1);
		expect(new Ledger(f).install).toBe(l.install);
		expect(fs.statSync(f).mode & 0o777).toBe(0o600);
		l.update("s1", { rentedAt: now - 1800_000, token: "secret" });
		expect(l.today(now)).toBeCloseTo(0.5, 2);
		l.close("s1", { destroyedAt: now }, now);
		expect(l.data.open.length).toBe(0);
		expect(l.data.done[0].usd).toBeCloseTo(0.5, 2);
		expect(l.data.done[0].token).toBeUndefined();
		expect(l.today(now)).toBeCloseTo(0.5, 2);
		expect(dayOf(now)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});
});
