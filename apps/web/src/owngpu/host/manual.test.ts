// «My machine» (docs/OWN-GPU.md §14.2): the invite line, the manual host behind the same Host interface, the host that
// follows what the field holds, and the controller on a computer of one's own — no renting, no bundle upload, no bill,
// the certificate the line names, its card's name, one sentence when it does not answer.
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { FakeClock } from "../machine/clock";
import { Controller, DEFAULT_PREFS, type Road } from "../machine/controller";
import { Ledger } from "../machine/ledger";
import { CARD_WORDS } from "../words";
import { HostBook } from "./hostbook";
import { formatInvite, type Invite, isInvite, parseInvite } from "./invite";
import { MY_MACHINE_ID, ManualHost, PickHost } from "./manual";
import type { Host } from "./types";

const T = "a1".repeat(32);
const FP = "f0".repeat(32);
const LINE = `gaziyav-machine://${T}@100.64.0.7:8443,192.168.1.20:8443,[fe80::1]:9000#${FP}`;

describe("the invite line", () => {
	test("its parts, in the worker's order; formatted back the same", () => {
		const i = parseInvite(LINE);
		expect(i).toEqual({ token: T, fp: FP, addrs: [{ host: "100.64.0.7", port: 8443 }, { host: "192.168.1.20", port: 8443 }, { host: "fe80::1", port: 9000 }] });
		expect(formatInvite(i as Invite)).toBe(LINE);
		// pasted with spaces around it, or in capitals: the same line
		expect(parseInvite(`  ${LINE.toUpperCase().replace("GAZIYAV-MACHINE://", "gaziyav-machine://")}  `)?.token).toBe(T);
	});
	test("told apart from a Vast.ai key by its shape; a line cut when copied is not an invite", () => {
		expect(isInvite(LINE)).toBe(true);
		expect(isInvite("3f9c0d1e2b4a5f6e7d8c9b0a1f2e3d4c5b6a7f8e9d0c1b2a3f4e5d6c7b8a9f0e")).toBe(false);
		expect(parseInvite(LINE.slice(0, -3))).toBeNull();
		expect(parseInvite(LINE.replace("@", "@@"))).toBeNull();
		expect(parseInvite(`gaziyav-machine://${T}@host:99999#${FP}`)).toBeNull();
		expect(parseInvite(`gaziyav-machine://${T}@#${FP}`)).toBeNull();
		expect(LINE.length).toBeLessThan(400);
	});
});

describe("the manual host", () => {
	const invite = () => parseInvite(LINE);
	test("one offer at $0 an hour; a rent that only takes the label; nothing to sweep or destroy", async () => {
		const h = new ManualHost({ invite, reach: async () => true });
		expect(h.manual).toBe(true);
		expect(h.key()).toBe(true);
		expect(await h.check()).toEqual({ ok: true });
		const [o] = await h.offers({ cls: "fast", diskGb: 100, downloadGb: 20, datacenterOnly: true, capUsdHour: 1.2 });
		expect(o).toMatchObject({ id: MY_MACHINE_ID, usdHour: 0, downUsdGb: 0, upUsdGb: 0 });
		const r = await h.rent(o, { image: "", args: "", env: {}, port: 8443, label: "gz-x-1", diskGb: 100 });
		expect(r).toMatchObject({ id: MY_MACHINE_ID, label: "gz-x-1" });
		expect(await h.mine("gz-x-")).toEqual([]);
		await h.destroy(MY_MACHINE_ID);
		expect(h.pin()).toBe(FP);
	});
	test("live: the first address that answers; «starting» while none does", async () => {
		const tried: string[] = [];
		const h = new ManualHost({ invite, reach: async (a) => (tried.push(a.host), a.host === "192.168.1.20") });
		expect(await h.live(MY_MACHINE_ID)).toEqual({ id: MY_MACHINE_ID, state: "running", address: { host: "192.168.1.20", port: 8443 }, usdHour: 0 });
		expect(tried).toEqual(["100.64.0.7", "192.168.1.20"]);
		const down = new ManualHost({ invite, reach: async () => false });
		expect((await down.live(MY_MACHINE_ID)).state).toBe("starting");
	});
	test("the host follows the field: an invite → My machine, a key → Vast.ai", async () => {
		let field: string | null = LINE;
		const vast = { key: () => !!field && !isInvite(field), offers: async () => [{ id: "vast-1" }], destroy: async () => {}, live: async () => ({ id: "v", state: "running" }) } as unknown as Host;
		const p = new PickHost(vast, new ManualHost({ invite: () => parseInvite(field), reach: async () => true }));
		expect(p.manual).toBe(true);
		expect((await p.offers({ cls: "fast", diskGb: 1, downloadGb: 1, datacenterOnly: true, capUsdHour: 1 }))[0].id).toBe(MY_MACHINE_ID);
		field = "3f9c0d1e2b4a5f6e7d8c9b0a1f2e3d4c";
		expect(p.manual).toBe(false);
		expect((await p.offers({ cls: "fast", diskGb: 1, downloadGb: 1, datacenterOnly: true, capUsdHour: 1 }))[0].id).toBe("vast-1");
	});
});

// ── the controller on «My machine» ──

class Road1 implements Road {
	calls: string[] = [];
	fp = FP;
	words?: string;
	async hello() {
		this.calls.push("hello");
		return { fp: this.fp };
	}
	async json<T>(_l: unknown, method: string, p: string): Promise<T> {
		this.calls.push(`${method} ${p}`);
		if (p === "/v1/health") return (this.words ? { ready: false, words: this.words } : { ready: true, destroy: "none", gpu: "NVIDIA GeForce RTX 4090", vramMb: 24564, cls: "light", packs: {} }) as T;
		return { ok: true } as T;
	}
	async send(_l: unknown, method: string, p: string) {
		this.calls.push(`${method} ${p}`);
		return { status: 200, headers: {}, body: Readable.from([]) };
	}
	async upload() {
		return 0;
	}
	async download() {
		return 0;
	}
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-my-"));
let n = 0;
function make(reach = true) {
	const clock = new FakeClock();
	const road = new Road1();
	const host = new ManualHost({ invite: () => parseInvite(LINE), reach: async () => reach });
	const ledger = new Ledger(path.join(dir, `l-${++n}.json`));
	ledger.ensureSaved();
	const c = new Controller({ host, ledger, book: new HostBook(null), clock, road, bundle: () => ({ file: "/nonexistent", sha256: "0".repeat(64), image: "", boot: "" }), prefs: () => ({ ...DEFAULT_PREFS }) });
	return { clock, road, host, ledger, c };
}
async function drive<T>(clock: FakeClock, p: Promise<T>): Promise<T> {
	let done = false;
	let out: T | undefined;
	let err: unknown;
	p.then(
		(v) => ((done = true), (out = v)),
		(e) => ((done = true), (err = e)),
	);
	for (let t = 0; t < 10 * 60_000 && !done; t += 1000) await clock.advance(1000);
	await FakeClock.settle();
	if (!done) throw new Error("did not finish");
	if (err) throw err;
	return out as T;
}
const need = { model: "own/z-image-turbo", cls: "big" as const, packs: [], downloadGb: 20 };

describe("the controller on My machine", () => {
	test("ready without renting or a bundle upload; its card named; any model taken; nothing billed; nothing destroyed", async () => {
		const { clock, road, c, ledger } = make();
		await drive(clock, c.ensureMachine(need));
		expect(c.view()).toMatchObject({ state: "ready", card: "NVIDIA GeForce RTX 4090", usdHour: 0 });
		expect(road.calls).not.toContain("PUT /bundle");
		// a 24 GB card is asked a «big» model: it runs there (out of memory would be said on the job)
		await drive(clock, c.ensureMachine(need));
		expect(c.view().words).toBeUndefined();
		expect(c.startEstimate({ cls: "fast", downloadGb: 20 })).toMatchObject({ usd: 0, usdHour: 0 });
		await drive(clock, c.release("user"));
		expect(c.view().state).toBe("off");
		expect(road.calls).toContain("POST /v1/release");
		expect(ledger.today(clock.now())).toBe(0);
	});
	test("another certificate than the line's: not trusted, one sentence", async () => {
		const { clock, road, c } = make();
		road.fp = "00".repeat(32);
		await expect(drive(clock, c.ensureMachine(need))).rejects.toThrow(CARD_WORDS.myOther);
	});
	test("the computer does not answer: one sentence within a minute, not the 12 min start limit", async () => {
		const { clock, c } = make(false);
		const t0 = clock.now();
		await expect(drive(clock, c.ensureMachine(need))).rejects.toThrow(CARD_WORDS.myAway);
		expect(clock.now() - t0).toBeLessThan(3 * 60_000);
	});
	test("the worker says what is wrong there: its sentence at once", async () => {
		const { clock, road, c } = make();
		road.words = "ComfyUI was not found on this machine";
		await expect(drive(clock, c.ensureMachine(need))).rejects.toThrow(CARD_WORDS.myGenerator);
	});
});
