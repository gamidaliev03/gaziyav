// The host layer (docs/OWN-GPU.md §4): the offer filter and score on offers with Vast's own field names, the host book,
// and Vast's REST client against the stand-in (GaziyavShell/test/fake-vast.mjs): search, rent, show, list by label,
// destroy, balance, a taken offer, 429 back-off, a refused key, a dead status, the poll pace.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { FAKE_VAST_KEY, sampleOffers, startFakeVast } from "../../../../../../GaziyavShell/test/fake-vast.mjs";
import { HostBook } from "./hostbook";
import { classOf, filterOffers, fromVast, rankOffers, scoreOffer, startCost, vastQuery } from "./offers";
import { type Boot, HostError, type Need } from "./types";
import { liveOf, mappedPort, moneyLeft, VastHost } from "./vast";

const offers = () => sampleOffers().map((o) => fromVast(o) as NonNullable<ReturnType<typeof fromVast>>);
const need: Need = { cls: "fast", diskGb: 100, downloadGb: 12, datacenterOnly: true, capUsdHour: 1.8 };

describe("offers", () => {
	test("Vast's fields → Offer", () => {
		const o = offers()[0];
		expect(o).toMatchObject({
			id: "7001",
			host: "45028",
			card: "RTX 5090",
			vramMb: 32607,
			usdHour: 0.62,
			downMbps: 2508.2,
			downUsdGb: 0,
			datacenter: true,
			country: "CA",
			cards: 1,
		});
		expect(o.rentableSeconds).toBe(4415 * 3600);
		expect(classOf("RTX 5090", 32607)).toBe("fast");
		expect(classOf("RTX PRO 6000 WS", 97887)).toBe("big");
		expect(classOf("RTX 4090", 24564)).toBe("light");
	});
	test("the filter: free traffic only; every card that passes is kept (the line only ranks)", () => {
		const ids = filterOffers(offers(), need).map((o) => o.id);
		expect(ids).toEqual(["7001", "7002"]); // 7003 charges for traffic, 7004 / 7005 not in a datacenter
		expect(filterOffers(offers(), { ...need, datacenterOnly: false }).map((o) => o.id)).toEqual(["7001", "7002", "7004", "7005"]);
		expect(filterOffers(offers(), { ...need, capUsdHour: 0.65 }).map((o) => o.id)).toEqual(["7001", "7002"]);
		expect(filterOffers(offers(), { ...need, diskGb: 1000 }).map((o) => o.id)).toEqual(["7001", "7002"]);
		expect(filterOffers(offers(), need, true).map((o) => o.id)).not.toContain("7003");
		expect(filterOffers(offers(), { ...need, cls: "big", capUsdHour: 4 }).map((o) => o.id)).toEqual(["7009"]);
		const free = { ...need, datacenterOnly: false };
		const o5 = offers().find((o) => o.id === "7005") as NonNullable<ReturnType<typeof fromVast>>;
		// verified hosts only (29.11: two unverified cards failed after being paid for); a host whose check Vast took back
		// and an ARM machine never
		expect(filterOffers([{ ...o5, verified: false }], free)).toEqual([]);
		expect(filterOffers([{ ...o5, deverified: true }], free)).toEqual([]);
		expect(filterOffers([{ ...o5, arm: true }], free)).toEqual([]);
		// no speed threshold: a slow line is kept (it ranks later)
		expect(filterOffers([{ ...o5, downMbps: 150 }], free).length).toBe(1);
		expect(fromVast({ ...sampleOffers()[4], verification: "deverified" })?.deverified).toBe(true);
		expect(fromVast({ ...sampleOffers()[4], cpu_arch: "arm64" })?.arm).toBe(true);
		expect(fromVast({ ...sampleOffers()[4], cpu_arch: "amd64" })?.arm).toBe(false);
	});
	test("wish 163: any card of the class's memory; RAM for the streamed part; «Auto» leaves out a slow card", () => {
		const base = offers().filter((o) => filterOffers([o], need).length);
		const a6000 = { ...base[0], id: "8001", card: "RTX A6000", vramMb: 49_140 };
		expect(filterOffers([a6000], need).map((o) => o.id)).toEqual(["8001"]);
		expect(filterOffers([{ ...a6000, vramMb: 24_564 }], need)).toEqual([]);
		expect(filterOffers([{ ...a6000, ramMb: 64_000 }], { ...need, ramGbAt: () => 108 })).toEqual([]);
		expect(filterOffers([{ ...a6000, ramMb: 128_000 }], { ...need, ramGbAt: () => 108 }).length).toBe(1);
		expect(filterOffers([a6000], { ...need, slowOn: () => true })).toEqual([]);
		expect(filterOffers([a6000], { ...need, slowOn: () => true, card: "RTX A6000" }).length).toBe(1);
		expect(filterOffers([a6000], { ...need, minVramMb: 50_000 })).toEqual([]);
		expect(filterOffers([{ ...a6000, computeCap: 750 }], need)).toEqual([]);
	});
	test("a big pack still sees every card (the line ranks, it never hides one)", () => {
		const list = offers().map((o) => (o.id === "7001" ? { ...o, downMbps: 1200 } : o));
		expect(filterOffers(list, { ...need, downloadGb: 80 }).map((o) => o.id)).toEqual(["7001", "7002"]);
	});
	test("the score: hour price × session + the start (download dollars + the card's time while it downloads)", () => {
		const o = offers()[0];
		expect(startCost(o, 12)).toBeCloseTo(((12 * 8 * 1000) / 2508.2 / 3600) * 0.62, 6);
		expect(scoreOffer(o, { downloadGb: 12 })).toBeCloseTo(0.62 * 0.75 + startCost(o, 12), 6);
		// 7003's dear line is never rented (≤ $5/TB, 28.11)
		expect(rankOffers(offers(), need).map((o) => o.id)).toEqual(["7001", "7002"]);
		// the price decides: a line under 1000 Mbit/s counts 10 % dearer, an unverified host 15 %
		expect(rankOffers(offers(), { ...need, datacenterOnly: false }).map((o) => o.id)).toEqual(["7001", "7005", "7002", "7004"]);
		const big = { ...need, cls: "big" as const, datacenterOnly: false };
		const pro = offers().find((o) => o.id === "7009") as NonNullable<ReturnType<typeof fromVast>>;
		// a $9.73 verified card never before a $0.89 unverified one of the same class
		const list = [{ ...pro, usdHour: 9.73 }, { ...pro, id: "8009", host: "1", usdHour: 0.89 }];
		expect(rankOffers(list, big).map((o) => o.id)).toEqual(["8009", "7009"]);
	});
	test("the host book: a near-equal good host goes first; a host that failed twice is skipped", () => {
		const book = new HostBook(null);
		const now = Date.now();
		book.measured("58675", "RTX 5090", { downMBps: 300 }, now);
		const list = offers().map((o) => (o.id === "7002" ? { ...o, usdHour: 0.63 } : o));
		expect(rankOffers(list, need, book, now)[0].id).toBe("7002");
		book.failed("58675", "RTX 5090", "slow", now);
		book.failed("58675", "RTX 5090", "slow", now);
		expect(rankOffers(list, need, book, now).map((o) => o.id)).not.toContain("7002");
		// a week later it is tried again
		expect(book.skip("58675", "RTX 5090", now + 8 * 24 * 3600_000)).toBe(false);
	});
	test("the host book: a slower line is never skipped (29.11: no speed thresholds), only a host that failed twice", () => {
		const book = new HostBook(null);
		book.measured("a", "RTX 5090", { downMBps: 200 });
		book.measured("b", "RTX 5090", { downMBps: 210 });
		book.measured("c", "RTX 5090", { downMBps: 60 });
		expect(book.skip("c", "RTX 5090")).toBe(false);
		expect(book.skip("a", "RTX 5090")).toBe(false);
	});
	test("the query sent to Vast", () => {
		const q = vastQuery(need) as Record<string, any>;
		expect(q.type).toBe("ondemand");
		expect(q.datacenter).toEqual({ eq: true });
		// wish 163: a class is a memory range (any card from Ampere up), a name only when picked
		expect(q.gpu_name).toBeUndefined();
		expect(q.gpu_ram).toEqual({ gte: 31_000, lt: 79_000 });
		expect(q.compute_cap).toEqual({ gte: 800 });
		expect((vastQuery({ ...need, card: "RTX 5090" }) as Record<string, any>).gpu_name).toEqual({ in: ["RTX 5090", "RTX_5090"] });
		expect(q.external).toEqual({ eq: false });
		// free traffic is the one money filter; reliability, verification, the line and the disk only rank (29.11)
		expect(q.inet_down_cost).toEqual({ lte: 0 });
		expect(q.inet_up_cost).toEqual({ lte: 0 });
		expect(q.reliability).toBeUndefined();
		expect(q.verified).toEqual({ eq: true });
		expect(q.disk_space).toBeUndefined();
	});
	test("an instance record: status, address, the mapped port", () => {
		expect(mappedPort({ "8443/tcp": [{ HostIp: "0.0.0.0", HostPort: "41234" }] }, 8443)).toBe(41234);
		expect(mappedPort([8443], 8443)).toBeNull();
		expect(liveOf({ actual_status: "loading" }, "1").state).toBe("starting");
		expect(liveOf({ actual_status: "exited" }, "1")).toMatchObject({ state: "gone", error: "exited" });
		expect(liveOf({ actual_status: "running", public_ipaddr: "1.2.3.4", ports: {} }, "1").state).toBe("starting");
		expect(liveOf({ actual_status: "running", public_ipaddr: "1.2.3.4", ports: { "8443/tcp": [{ HostPort: "5000" }] } }, "1").address).toEqual({
			host: "1.2.3.4",
			port: 5000,
		});
	});
});

describe("Vast's REST against the stand-in", () => {
	let fake: Awaited<ReturnType<typeof startFakeVast>>;
	let vast: VastHost;
	let key: string | null = FAKE_VAST_KEY;
	const sleeps: number[] = [];
	beforeAll(async () => {
		fake = await startFakeVast();
		fake.mode.bootMs = 100;
		vast = new VastHost({ key: () => key, base: fake.base, pollGapMs: 50, sleep: async (ms) => void sleeps.push(ms) });
	});
	afterAll(async () => {
		await fake.close();
	});
	const boot: Boot = {
		image: "img",
		args: "python3 -c pass",
		env: { GZ_TOKEN: "t".repeat(64), GZ_LEASE_SECONDS: "600" },
		port: 8443,
		label: "gz-abcdef12-s1",
		diskGb: 100,
	};

	test("balance, search, rent, show until running, list by label, destroy", async () => {
		expect(await vast.check()).toEqual({ ok: true, usd: 5 });
		const list = await vast.offers(need);
		expect(list.map((o) => o.id)).toContain("7001");
		expect(fake.log.find((e: { path: string }) => e.path === "/api/v0/bundles/")?.auth).toBe("key-ok");
		const r = await vast.rent(list[0], boot);
		expect(r.label).toBe(boot.label);
		const inst = fake.instances.get(r.id);
		// the bootstrap rides in onstart under Vast's SSH entrypoint (args would go to the image's entrypoint and be ignored)
		expect(inst.runtype).toBe("ssh_direct");
		expect(inst.onstart).toBe("(python3 -c pass) > /var/log/gz-boot.log 2>&1 &");
		let live = await vast.live(r.id);
		for (let i = 0; i < 50 && live.state !== "running"; i++) {
			await new Promise((res) => setTimeout(res, 50));
			live = await vast.live(r.id);
		}
		expect(live.state).toBe("running");
		expect(live.address?.host).toBe("127.0.0.1");
		expect((await vast.mine("gz-abcdef12-")).map((l) => l.id)).toEqual([r.id]);
		expect(await vast.mine("gz-other-")).toEqual([]);
		await vast.destroy(r.id);
		expect((await vast.live(r.id)).state).toBe("gone");
		// a second destroy of a gone instance is fine
		await vast.destroy(r.id);
	});
	test("a taken offer is HostError taken", async () => {
		fake.mode.taken = 1;
		const list = await vast.offers(need);
		const e = await vast.rent(list[0], boot).catch((x) => x);
		expect(e).toBeInstanceOf(HostError);
		expect((e as HostError).fault).toBe("taken");
	});
	test("429 backs off and goes again (no Retry-After at Vast)", async () => {
		sleeps.length = 0;
		fake.mode.limit = 2;
		expect((await vast.check()).ok).toBe(true);
		expect(sleeps.filter((s) => s >= 2000).length).toBe(2);
	});
	test("a refused key: one sentence", async () => {
		fake.mode.key = false;
		expect(await vast.check()).toMatchObject({ ok: false, words: "Vast.ai did not accept the key.", fault: "key", status: 401, code: "invalid_api_key" });
		fake.mode.key = true;
	});
	test("an instance that goes «exited» is gone", async () => {
		fake.mode.exit = 1;
		const list = await vast.offers(need);
		const r = await vast.rent(list[0], { ...boot, label: "gz-abcdef12-s2" });
		await new Promise((res) => setTimeout(res, 250));
		expect(await vast.live(r.id)).toMatchObject({ state: "gone", error: "exited" });
		await vast.destroy(r.id);
	});
	test("reads of the instances keep the pace", async () => {
		sleeps.length = 0;
		const slow = new VastHost({ key: () => key, base: fake.base, pollGapMs: 2500, sleep: async (ms) => void sleeps.push(ms) });
		await slow.mine("x");
		await slow.mine("x");
		// one wait for the reads' own pace; the app-wide gate's short waits (≤ VAST_GAP_MS) come on top
		expect(sleeps.filter((ms) => ms > 2000).length).toBe(1);
		expect(sleeps.every((ms) => ms > 2000 || ms <= 700)).toBe(true);
	});
	test("the list: the CLI's v1 first, the deprecated v0 never needed; paged by 25", async () => {
		fake.mode.v0List = false;
		const ids: string[] = [];
		for (let i = 0; i < 27; i++) ids.push(fake.leftover(`gz-pagetest-${i}`));
		const got = await vast.mine("gz-pagetest-");
		expect(got.length).toBe(27);
		expect(fake.log.some((e: { path: string }) => e.path === "/api/v1/instances/")).toBe(true);
		for (const id of ids) await vast.destroy(id);
		fake.mode.v0List = true;
	});
	test("a key that may not list machines: the list throws «denied», the balance and the rest still work", async () => {
		fake.mode.deny = ["list"];
		expect((await vast.check()).ok).toBe(true);
		const e = await vast.mine("gz-").catch((x) => x);
		expect(e).toBeInstanceOf(HostError);
		expect((e as HostError).fault).toBe("denied");
		expect((e as HostError).code).toBe("auth_error");
		fake.mode.deny = [];
	});
	test("a key that may not read the balance is still a known key", async () => {
		fake.mode.deny = ["user"];
		expect(await vast.check()).toMatchObject({ ok: true, fault: "denied" });
		fake.mode.deny = [];
	});
	test("a refused rent is «denied» (proven on the rent call itself)", async () => {
		fake.mode.deny = ["rent"];
		const list = await vast.offers(need);
		const e = await vast.rent(list[0], { ...boot, label: "gz-abcdef12-s9" }).catch((x) => x);
		expect((e as HostError).fault).toBe("denied");
		fake.mode.deny = [];
	});
	test("429 in plain text without Retry-After backs off and goes again", async () => {
		sleeps.length = 0;
		fake.mode.limitText = 2;
		expect((await vast.check()).ok).toBe(true);
		expect(sleeps.filter((x) => x >= 2000).length).toBe(2);
	});
	test("the money left: credit or balance, whichever carries it", async () => {
		fake.mode.money = "balance";
		expect((await vast.check()).usd).toBe(5);
		fake.mode.money = "credit";
		expect((await vast.check()).usd).toBe(5);
		expect(moneyLeft({ credit: 12.5, balance: -0.3 })).toBe(12.5);
		expect(moneyLeft({ credit: 0, balance: 7.25 })).toBe(7.25);
	});
	test("every call is noted without the key", async () => {
		const calls: Array<Record<string, unknown>> = [];
		const noted = new VastHost({
			key: () => key,
			base: fake.base,
			pollGapMs: 0,
			sleep: async () => {},
			onCall: (c) => void calls.push(c as unknown as Record<string, unknown>),
		});
		await noted.check();
		expect(calls[0]).toMatchObject({ call: "user", status: 200 });
		expect(JSON.stringify(calls)).not.toContain(FAKE_VAST_KEY);
	});
	test("no key: nothing is sent", async () => {
		key = null;
		const before = fake.log.length;
		expect((await vast.check()).ok).toBe(false);
		expect(fake.log.length).toBe(before);
		key = FAKE_VAST_KEY;
	});
});
