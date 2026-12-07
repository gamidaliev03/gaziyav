// The mixer's pieces of the player's graph (sound/player.ts createInsertHost / createStripStage), on a fake audio
// context that records every connection: the kernel node is spliced in only once a chain has an insert, a moved
// setting is a {set} message (no re-wiring, no cross-fade), a new shape is one {chain} message, and taking it away
// leaves the plain path exactly as it was.
import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ChainSpec } from "../../dsp/chain";
import { formatHz, formatParam } from "../format";
import { paramOf } from "../registry";

type Player = typeof import("../../player");
let createInsertHost: Player["createInsertHost"];
let createStripStage: Player["createStripStage"];
let glideDelay: Player["glideDelay"];
let fitRect: typeof import("../store")["fitRect"];
beforeAll(async () => {
	await installOpenCutWasm();
	({ createInsertHost, createStripStage, glideDelay } = await import("../../player"));
	({ fitRect } = await import("../store"));
});

const edges = new Set<string>();
let ids = 0;

class FakeParam {
	value = 0;
	events: string[] = [];
	setValueAtTime(v: number) {
		this.value = v;
		this.events.push(`set ${v}`);
	}
	setTargetAtTime(v: number) {
		this.value = v;
		this.events.push(`target ${v}`);
	}
	cancelScheduledValues() {}
	linearRampToValueAtTime(v: number) {
		this.value = v;
		this.events.push(`ramp ${v}`);
	}
}

class FakeNode {
	id = ++ids;
	name: string;
	channelCount = 2;
	channelCountMode = "max";
	channelInterpretation = "speakers";
	gain = new FakeParam();
	delayTime = new FakeParam();
	posted: unknown[] = [];
	port = { postMessage: (m: unknown) => this.posted.push(m), onmessage: null as unknown };
	constructor(name: string) {
		this.name = name;
	}
	connect(to: FakeNode) {
		edges.add(`${this.id}>${to.id}`);
		return to;
	}
	disconnect(to?: FakeNode) {
		if (to) {
			const key = `${this.id}>${to.id}`;
			if (!edges.has(key)) throw new Error("not connected");
			edges.delete(key);
			return;
		}
		for (const key of [...edges]) if (key.startsWith(`${this.id}>`)) edges.delete(key);
	}
}

const made: FakeNode[] = [];
(globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = class extends FakeNode {
	options: unknown;
	constructor(_ctx: unknown, name: string, options: unknown) {
		super(name);
		this.options = options;
		made.push(this);
	}
};

function fakeContext() {
	return {
		sampleRate: 48000,
		currentTime: 0,
		state: "running",
		audioWorklet: { addModule: async () => {} },
		createGain: () => new FakeNode("gain"),
		createDelay: () => new FakeNode("delay"),
		createChannelSplitter: () => new FakeNode("splitter"),
		createChannelMerger: () => new FakeNode("merger"),
	} as unknown as AudioContext;
}
const linked = (a: FakeNode, b: FakeNode) => edges.has(`${a.id}>${b.id}`);
const tick = () => new Promise((done) => setTimeout(done, 0));

const spec = (params: Record<string, number> = { threshold: -18 }, on = true): ChainSpec => ({ inserts: [{ id: "compressor-1", type: "compressor", on, params }] });
const EMPTY: ChainSpec = { inserts: [] };

describe("insert host", () => {
	test("no node while the chain is empty; spliced in once it has an insert", async () => {
		const ctx = fakeContext();
		const before = new FakeNode("in");
		const after = new FakeNode("out");
		before.connect(after);
		const host = createInsertHost(ctx, before as unknown as AudioNode, after as unknown as AudioNode);
		host.set(EMPTY);
		await tick();
		expect(host.active()).toBe(false);
		expect(linked(before, after)).toBe(true);
		const count = made.length;
		host.set(spec());
		await tick();
		await tick();
		expect(made.length).toBe(count + 1);
		const node = made[made.length - 1];
		expect(host.active()).toBe(true);
		expect(linked(before, after)).toBe(false);
		expect(linked(before, node)).toBe(true);
		expect(linked(node, after)).toBe(true);
		expect(node.posted.at(-1)).toEqual({ chain: spec() });

		// a moved setting: a {set} with only what changed
		node.posted.length = 0;
		host.set(spec({ threshold: -24 }));
		expect(node.posted).toEqual([{ set: { id: "compressor-1", params: { threshold: -24 } } }]);
		// bypass changes the shape: one {chain}
		node.posted.length = 0;
		host.set(spec({ threshold: -24 }, false));
		expect(node.posted).toEqual([{ chain: spec({ threshold: -24 }, false) }]);
		// emptied: the node stays (the kernel cross-fades), a {chain} with nothing
		node.posted.length = 0;
		host.set(EMPTY);
		expect(node.posted).toEqual([{ chain: EMPTY }]);
		host.probe("compressor-1", true);
		expect(node.posted.at(-1)).toEqual({ probe: { id: "compressor-1", post: true, side: "post" } });

		host.dispose();
		expect(linked(before, after)).toBe(true);
		expect(linked(before, node)).toBe(false);
	});
});

describe("strip stage", () => {
	test("fader, preview and routing", async () => {
		const ctx = fakeContext();
		const input = new FakeNode("bus");
		const dest = new FakeNode("master");
		const other = new FakeNode("group");
		const stage = createStripStage(ctx, input as unknown as AudioNode, dest as unknown as AudioNode);
		stage.set({ gain: 0.5, pan: 0, chain: EMPTY });
		const output = stage.output as unknown as FakeNode;
		expect(linked(output, dest)).toBe(true);
		expect(linked(input, stage.pre as unknown as FakeNode)).toBe(true);
		stage.route(other as unknown as AudioNode);
		expect(linked(output, dest)).toBe(false);
		expect(linked(output, other)).toBe(true);
		stage.setDelay(0.003);
		expect((stage.pre as unknown as FakeNode).delayTime.value).toBeCloseTo(0.003);
		stage.setDelay(1);
		expect((stage.pre as unknown as FakeNode).delayTime.value).toBeCloseTo(0.08);
		stage.dispose();
		expect(linked(input, stage.pre as unknown as FakeNode)).toBe(false);
	});
});

describe("compensation delay", () => {
	test("a full chain on a track, a bus and the master keeps its whole latency in the preview", async () => {
		const { AudioManager } = await import("@/core/managers/audio-manager");
		const { chainLatency } = await import("../kernel");
		const chain: ChainSpec = {
			inserts: Array.from({ length: 8 }, (_, i) => ({ id: `compressor-${i}`, type: "compressor", on: true, params: { lookahead: 10 } })),
		};
		expect(chainLatency(chain, 48000) / 48000).toBeCloseTo(0.08);
		const inserts = { active: () => true, spec: () => chain };
		const stage = { inserts, setDelay: () => {} };
		const manager = Object.create(AudioManager.prototype) as unknown as InstanceType<typeof AudioManager>;
		const directDelay = new FakeNode("direct");
		Object.assign(manager, {
			audioContext: fakeContext(),
			mixActive: true,
			trackBuses: new Map([["track", { stage }]]),
			busStages: new Map([["bus", { stage }]]),
			directDelay,
			directDelayTarget: 0,
			master: { inserts, limiterOn: () => false },
			mixLatency: 0,
		});
		(manager as unknown as { compensate: () => void }).compensate();
		expect(directDelay.delayTime.value).toBeCloseTo(0.08);
		expect(manager.getMixLatency()).toBeCloseTo(0.24);
	});

	test("set at once at rest, ramped while playing (a jump of a delay clicks)", () => {
		const rest = new FakeParam();
		glideDelay({ currentTime: 0, state: "suspended" } as unknown as BaseAudioContext, rest as unknown as AudioParam, 0.004);
		expect(rest.events).toEqual(["set 0.004"]);
		const playing = new FakeParam();
		playing.value = 0.001;
		glideDelay({ currentTime: 1, state: "running" } as unknown as BaseAudioContext, playing as unknown as AudioParam, 0.006);
		expect(playing.events).toEqual(["set 0.001", "ramp 0.006"]);
	});
});

describe("window pieces", () => {
	test("the rectangle stays on the page", () => {
		expect(fitRect({ x: 5000, y: -40, w: 300, h: 100 }, 1440, 900)).toEqual({ x: 1440 - 520 - 8, y: 8, w: 520, h: 360 });
		const r = fitRect(null, 1440, 900);
		expect(r.w).toBeGreaterThanOrEqual(520);
		expect(r.x + r.w).toBeLessThanOrEqual(1440);
	});
	test("values as the controls show them", () => {
		expect(formatHz(80)).toBe("80");
		expect(formatHz(2500)).toBe("2.5k");
		expect(formatHz(12000)).toBe("12k");
		const ratio = paramOf("compressor", "ratio");
		expect(ratio && formatParam(ratio, 20)).toBe("∞");
		const threshold = paramOf("compressor", "threshold");
		expect(threshold && formatParam(threshold, -18)).toBe("−18.0");
	});
});
