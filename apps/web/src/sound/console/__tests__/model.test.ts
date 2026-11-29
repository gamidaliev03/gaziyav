import { describe, expect, test } from "bun:test";
import type { MixInsert, SceneTracks } from "@/timeline/types";
import { soundCore } from "../../dsp/core";
import { chainCore } from "../../dsp/chain";
import { cleanMaster, isNoMaster, isPlainMaster, masterOf, sameMaster, withMaster } from "../../master";
import {
	busesOf,
	busOf,
	chainSpec,
	cleanBuses,
	cleanInserts,
	cleanMix,
	copiedInserts,
	DEFAULT_BUSES,
	DELAY_BUS,
	gainOf,
	hasMixState,
	insertOf,
	insertsOf,
	isEmptyMix,
	kernelPatch,
	MASTER_STRIP,
	MAX_BUSES,
	MAX_INSERTS,
	mixOf,
	mixStateKey,
	movedInsert,
	newBus,
	newInsert,
	NO_CHAIN,
	NO_MIX,
	resolveMix,
	REVERB_BUS,
	SEND_DEFAULT_DB,
	stripKind,
	stripOf,
	trackMixOf,
	withBus,
	withInsert,
	withInsertOn,
	withInsertParams,
	withInserts,
	withoutBus,
	withoutInsert,
	withSend,
	withTrackMix,
} from "../model";
import { defaultParams, processorOf } from "../registry";

const clip = (id: string, type: "audio" | "video" = "audio") => ({ id, type, mediaId: `m-${id}`, startTime: 0, duration: 100, trimStart: 0, trimEnd: 0, params: {} });
const track = (id: string, type: "video" | "audio" | "text", extra: Record<string, unknown> = {}, elements: unknown[] = [clip(`${id}-clip`, type === "video" ? "video" : "audio")]) => ({
	id,
	name: id,
	type,
	...(type === "text" ? { hidden: false } : { muted: false }),
	...(type === "video" ? { hidden: false } : {}),
	elements: type === "text" ? [] : elements,
	...extra,
});
const tracksOf = (main: Record<string, unknown> = {}) => ({ overlay: [track("titles", "text"), track("b-roll", "video")], main: track("main", "video", main), audio: [track("voice", "audio"), track("music", "audio")] }) as unknown as SceneTracks;
const must = <T>(value: T | null | undefined): T => {
	if (value === null || value === undefined) throw new Error("expected a value");
	return value;
};

describe("a track's strip", () => {
	test("nothing stored = as mixed; nothing new is written until something is said", () => {
		const t = tracksOf();
		expect(mixOf(t.main)).toBe(NO_MIX);
		expect(trackMixOf(t, "voice")).toBe(NO_MIX);
		expect(isEmptyMix(NO_MIX)).toBe(true);
		expect(hasMixState(t)).toBe(false);
		expect(mixStateKey(t)).toBe("");
		expect(withTrackMix(t, "voice", { gainDb: 0, pan: 0 })).toBe(t);
		expect(withTrackMix(t, "voice", {})).toBe(t);
		expect(resolveMix(t).active).toBe(false);
	});

	test("the fader and the balance are kept on the track, and come off again at their defaults", () => {
		const t = tracksOf();
		const set = withTrackMix(t, "voice", { gainDb: -3.456, pan: 20.4 });
		expect(trackMixOf(set, "voice")).toEqual({ gainDb: -3.46, pan: 20 });
		expect(set.audio[1]).toBe(t.audio[1]);
		expect(set.main).toBe(t.main);
		expect(set.overlay).toBe(t.overlay);
		expect(hasMixState(set)).toBe(true);
		// the same again is the same tracks (no empty undo step)
		expect(withTrackMix(set, "voice", { gainDb: -3.46 })).toBe(set);
		const back = withTrackMix(set, "voice", { gainDb: 0, pan: 0 });
		expect("mix" in back.audio[0]).toBe(false);
		expect(hasMixState(back)).toBe(false);
		// the main track and a picture track above it have strips too; a title track has none
		expect(trackMixOf(withTrackMix(t, "main", { gainDb: 2 }), "main")).toEqual({ gainDb: 2 });
		expect(trackMixOf(withTrackMix(t, "b-roll", { pan: -100 }), "b-roll")).toEqual({ pan: -100 });
		expect(withTrackMix(t, "titles", { gainDb: 2 })).toBe(t);
		expect(withTrackMix(t, "nowhere", { gainDb: 2 })).toBe(t);
	});

	test("what is stored is made safe: clamped, unknown processors dropped, ids of their own", () => {
		const dirty = {
			gainDb: 99,
			pan: -500,
			inserts: [
				{ id: "a", type: "eq", params: { "b3.gain": 50, nonsense: 1 } },
				{ id: "a", type: "compressor", on: false, params: { ratio: 0 } },
				{ id: "x", type: "vst3", params: {} },
				null,
				{ type: "gate" },
			],
			sends: [{ bus: REVERB_BUS, db: -200 }, { bus: "", db: 0 }, { bus: REVERB_BUS, db: -6, pre: true }, { bus: MASTER_STRIP, db: 0 }],
			out: MASTER_STRIP,
			colour: "red",
		};
		expect(cleanMix(dirty)).toEqual({
			gainDb: 12,
			pan: -100,
			inserts: [
				{ id: "a", type: "eq", params: { "b3.gain": 24 } },
				{ id: "compressor-1", type: "compressor", on: false, params: { ratio: 1 } },
				{ id: "gate-1", type: "gate", params: {} },
			],
			sends: [{ bus: REVERB_BUS, db: -6, pre: true }],
		});
		expect(cleanMix(null)).toBe(NO_MIX);
		expect(cleanMix({ gainDb: Number.NaN, inserts: "eq" })).toBe(NO_MIX);
		expect(cleanInserts(Array.from({ length: 20 }, () => ({ type: "eq", params: {} }))).length).toBe(MAX_INSERTS);
		// a level at the bottom of the fader is silence
		expect(gainOf(-60)).toBe(0);
		expect(gainOf(0)).toBe(1);
		expect(gainOf(-6)).toBeCloseTo(0.5012, 4);
	});
});

describe("inserts", () => {
	test("a new insert has every setting written out and an id no other has", () => {
		const t = tracksOf();
		const eq = must(newInsert(t, "eq"));
		expect(eq.id).toBe("eq-1");
		expect(eq.params).toEqual(defaultParams("eq"));
		expect(newInsert(t, "denoise")).toBeNull();
		const one = withInsert(t, "voice", eq);
		const second = must(newInsert(one, "eq", { "b3.gain": 4, junk: 1 }));
		expect(second.id).toBe("eq-2");
		expect(second.params["b3.gain"]).toBe(4);
		expect("junk" in second.params).toBe(false);
		// an id taken elsewhere in the timeline is not used twice
		const two = withInsert(one, "music", eq);
		expect(insertsOf(two, "music")[0].id).toBe("eq-2");
	});

	test("add, add at a place, move, change, bypass, remove — on a track, a bus and the master alike", () => {
		for (const strip of ["voice", "main", REVERB_BUS, MASTER_STRIP]) {
			const t = tracksOf();
			const before = insertsOf(t, strip).length;
			let now = withInsert(t, strip, must(newInsert(t, "eq")));
			now = withInsert(now, strip, must(newInsert(now, "compressor")));
			now = withInsert(now, strip, must(newInsert(now, "limiter")), before);
			const added = insertsOf(now, strip).slice(before);
			expect(added.map((i) => i.type), strip).toEqual(["limiter", "eq", "compressor"]);
			expect(hasMixState(now), strip).toBe(strip !== REVERB_BUS);
			// move the limiter to the end
			const limiter = added[0].id;
			const moved = movedInsert(now, strip, limiter, 99);
			expect(insertsOf(moved, strip).map((i) => i.type).slice(-3), strip).toEqual(["eq", "compressor", "limiter"]);
			expect(movedInsert(moved, strip, limiter, insertsOf(moved, strip).length - 1), strip).toBe(moved);
			expect(movedInsert(moved, strip, "nobody", 0), strip).toBe(moved);
			// settings: only this processor's, inside the range
			const changed = withInsertParams(moved, strip, limiter, { ceiling: -3, release: 5, drive: 9 });
			expect(must(insertOf(changed, strip, limiter)).params.ceiling, strip).toBe(-3);
			expect(must(insertOf(changed, strip, limiter)).params.release, strip).toBe(10);
			expect("drive" in must(insertOf(changed, strip, limiter)).params, strip).toBe(false);
			expect(withInsertParams(changed, strip, limiter, { ceiling: -3 }), strip).toBe(changed);
			// bypass and back
			const off = withInsertOn(changed, strip, limiter, false);
			expect(must(insertOf(off, strip, limiter)).on, strip).toBe(false);
			expect(withInsertOn(off, strip, limiter, false), strip).toBe(off);
			const on = withInsertOn(off, strip, limiter, true);
			expect("on" in must(insertOf(on, strip, limiter)), strip).toBe(false);
			// remove all three: the strip is as it was, and nothing is left in the project
			let gone = on;
			for (const insert of added) gone = withoutInsert(gone, strip, insert.id);
			expect(insertsOf(gone, strip).length, strip).toBe(before);
			expect(JSON.stringify(gone), strip).toBe(JSON.stringify(t));
			expect(withoutInsert(gone, strip, limiter), strip).toBe(gone);
		}
	});

	test("a strip takes eight inserts and no more; a strip that does not exist takes none", () => {
		let t = tracksOf();
		for (let i = 0; i < 12; i++) t = withInsert(t, "voice", must(newInsert(t, "eq")));
		expect(insertsOf(t, "voice").length).toBe(MAX_INSERTS);
		expect(new Set(insertsOf(t, "voice").map((i) => i.id)).size).toBe(MAX_INSERTS);
		const plain = tracksOf();
		expect(withInsert(plain, "titles", must(newInsert(plain, "eq")))).toBe(plain);
		expect(withInsert(plain, "nowhere", must(newInsert(plain, "eq")))).toBe(plain);
		expect(withInsert(plain, "voice", { id: "x", type: "vst3", params: {} })).toBe(plain);
		expect(stripKind(plain, "voice")).toBe("track");
		expect(stripKind(plain, REVERB_BUS)).toBe("bus");
		expect(stripKind(plain, MASTER_STRIP)).toBe("master");
		expect(stripKind(plain, "titles")).toBeNull();
	});

	test("a chain copied to another strip gets ids of its own", () => {
		let t = tracksOf();
		t = withInsert(t, "voice", must(newInsert(t, "eq", { "b2.gain": -3 })));
		t = withInsert(t, "voice", must(newInsert(t, "compressor")));
		const pasted = withInserts(t, "music", copiedInserts(t, insertsOf(t, "voice")));
		expect(insertsOf(pasted, "music").map((i) => [i.id, i.type])).toEqual([["eq-2", "eq"], ["compressor-2", "compressor"]]);
		expect(insertsOf(pasted, "music")[0].params).toEqual(insertsOf(pasted, "voice")[0].params);
		expect(insertsOf(pasted, "voice")).toBe(insertsOf(t, "voice"));
	});

	test("the kernel's spec: every setting a number, choices by their place, the same object for the same chain", () => {
		let t = tracksOf();
		t = withInsert(t, "voice", must(newInsert(t, "eq", { "b3.type": "notch" })));
		t = withInsert(t, "voice", must(newInsert(t, "compressor", { detector: "rms" })));
		t = withInsertOn(t, "voice", "compressor-1", false);
		const spec = chainSpec(insertsOf(t, "voice"));
		expect(spec.inserts.map((i) => [i.id, i.type, i.on])).toEqual([["eq-1", "eq", true], ["compressor-1", "compressor", false]]);
		expect(spec.inserts[0].params["b3.type"]).toBe(5);
		expect(spec.inserts[1].params.detector).toBe(1);
		for (const insert of spec.inserts) {
			expect(Object.keys(insert.params).sort()).toEqual((processorOf(insert.type)?.params ?? []).map((p) => p.key).sort());
			for (const value of Object.values(insert.params)) expect(typeof value).toBe("number");
		}
		expect(chainSpec(insertsOf(t, "voice"))).toBe(spec);
		expect(chainSpec(undefined)).toBe(NO_CHAIN);
		expect(chainSpec([])).toBe(NO_CHAIN);
		// a hand-written insert with few settings gets the defaults for the rest
		const sparse: MixInsert[] = [{ id: "c", type: "compressor", params: { ratio: 8 } }];
		expect(chainSpec(sparse).inserts[0].params).toMatchObject({ ratio: 8, threshold: -18, mix: 100 });
		// and the kernel takes it
		const chain = chainCore(soundCore()).makeChain(48000, spec);
		expect(Object.keys(chain.meters().gr)).toEqual(["eq-1", "compressor-1"]);
		// a dragged control, before the project is written
		expect(kernelPatch("eq", { "b3.type": "bell", "b3.gain": 99, junk: 1 })).toEqual({ "b3.type": 0, "b3.gain": 24 });
		expect(kernelPatch("deesser", { listen: true })).toEqual({ listen: 1 });
	});
});

describe("buses and sends", () => {
	test("the Reverb and Delay buses exist without being stored, their processor all effect", () => {
		const t = tracksOf();
		expect(busesOf(t)).toBe(DEFAULT_BUSES);
		expect(busesOf(t).map((b) => [b.id, b.kind, b.inserts[0].type, b.inserts[0].params.mix])).toEqual([[REVERB_BUS, "reverb", "reverb", 100], [DELAY_BUS, "delay", "delay", 100]]);
		expect("master" in t.main).toBe(false);
		expect(cleanBuses([...DEFAULT_BUSES])).toEqual([]);
	});

	test("a send: added at a modest level, changed, taken before the fader, removed", () => {
		const t = tracksOf();
		const sent = withSend(t, "voice", REVERB_BUS, {});
		expect(trackMixOf(sent, "voice").sends).toEqual([{ bus: REVERB_BUS, db: SEND_DEFAULT_DB }]);
		expect(hasMixState(sent)).toBe(true);
		const louder = withSend(sent, "voice", REVERB_BUS, { db: -4.26 });
		expect(trackMixOf(louder, "voice").sends).toEqual([{ bus: REVERB_BUS, db: -4.3 }]);
		const pre = withSend(louder, "voice", REVERB_BUS, { pre: true });
		expect(trackMixOf(pre, "voice").sends).toEqual([{ bus: REVERB_BUS, db: -4.3, pre: true }]);
		expect(trackMixOf(withSend(pre, "voice", REVERB_BUS, { pre: false }), "voice").sends).toEqual([{ bus: REVERB_BUS, db: -4.3 }]);
		const two = withSend(pre, "voice", DELAY_BUS, { db: -20 });
		expect(trackMixOf(two, "voice").sends?.map((s) => s.bus)).toEqual([REVERB_BUS, DELAY_BUS]);
		expect(withSend(two, "voice", DELAY_BUS, { db: -20 })).toBe(two);
		const gone = withSend(withSend(two, "voice", DELAY_BUS, null), "voice", REVERB_BUS, null);
		expect(JSON.stringify(gone)).toBe(JSON.stringify(t));
		// a bus that is not there takes no send
		expect(withSend(t, "voice", "bus-9", { db: 0 })).toBe(t);
		expect(withSend(t, "titles", REVERB_BUS, { db: 0 })).toBe(t);
	});

	test("a changed bus is stored on the master; back at its default it is not", () => {
		const t = tracksOf();
		const reverb = must(busOf(t, REVERB_BUS));
		const quieter = withBus(t, { ...reverb, gainDb: -6, muted: true });
		expect(must(busOf(quieter, REVERB_BUS))).toMatchObject({ gainDb: -6, muted: true, kind: "reverb" });
		expect(masterOf(quieter).buses?.map((b) => b.id)).toEqual([REVERB_BUS]);
		expect(busesOf(quieter).map((b) => b.id)).toEqual([REVERB_BUS, DELAY_BUS]);
		expect(withBus(quieter, must(busOf(quieter, REVERB_BUS)))).toBe(quieter);
		const back = withBus(quieter, reverb);
		expect("master" in back.main).toBe(false);
		// its own processor is changed like any insert
		const longer = withInsertParams(t, REVERB_BUS, reverb.inserts[0].id, { decay: 4 });
		expect(must(busOf(longer, REVERB_BUS)).inserts[0].params.decay).toBe(4);
		// a stored bus does not by itself make the mixer «heard»
		expect(hasMixState(longer)).toBe(false);
	});

	test("group buses are added by hand, tracks play into them, and a removed one leaves nothing behind", () => {
		const t = tracksOf();
		const group = must(newBus(t));
		expect(group).toEqual({ id: "bus-1", name: "Bus 1", kind: "group", gainDb: 0, inserts: [] });
		let now = withBus(t, group);
		expect(busesOf(now).map((b) => b.id)).toEqual([REVERB_BUS, DELAY_BUS, "bus-1"]);
		now = withTrackMix(now, "voice", { out: "bus-1" });
		now = withSend(now, "music", "bus-1", { db: -3 });
		now = withSend(now, "music", REVERB_BUS, { db: -9 });
		now = withInsert(now, "bus-1", must(newInsert(now, "compressor")));
		expect(must(busOf(now, "bus-1")).inserts.map((i) => i.type)).toEqual(["compressor"]);
		const second = must(newBus(now, "reverb", "Hall"));
		expect([second.id, second.name, second.kind, second.inserts[0].type, second.inserts[0].params.mix]).toEqual(["bus-2", "Hall", "reverb", "reverb", 100]);
		expect(must(newBus(now, "group")).name).toBe("Bus 2");
		expect(must(newBus(now, "delay")).name).toBe("Delay 2");
		const gone = withoutBus(now, "bus-1");
		expect(busOf(gone, "bus-1")).toBeNull();
		expect(trackMixOf(gone, "voice")).toBe(NO_MIX);
		expect(trackMixOf(gone, "music").sends).toEqual([{ bus: REVERB_BUS, db: -9 }]);
		expect("master" in gone.main).toBe(false);
		expect(withoutBus(gone, "bus-1")).toBe(gone);
		// the two that always exist only go back to their defaults
		const changed = withBus(gone, { ...must(busOf(gone, REVERB_BUS)), gainDb: 3 });
		const reset = withoutBus(changed, REVERB_BUS);
		expect(must(busOf(reset, REVERB_BUS)).gainDb).toBe(0);
		expect(trackMixOf(reset, "music").sends).toEqual([{ bus: REVERB_BUS, db: -9 }]);
	});

	test("no more than eight buses", () => {
		let t = tracksOf();
		for (let i = 0; i < 12; i++) {
			const bus = newBus(t);
			if (bus) t = withBus(t, bus);
		}
		expect(busesOf(t).length).toBe(MAX_BUSES);
		expect(newBus(t)).toBeNull();
		expect(withBus(t, { id: "extra", name: "Extra", kind: "group", gainDb: 0, inserts: [] })).toBe(t);
		expect(new Set(busesOf(t).map((b) => b.id)).size).toBe(MAX_BUSES);
	});
});

describe("the mixer resolved for the player and the export", () => {
	test("faders as gains, chains as specs, sends and outputs only to buses that exist", () => {
		let t = tracksOf();
		t = withBus(t, must(newBus(t)));
		t = withTrackMix(t, "voice", { gainDb: -6, pan: 30, out: "bus-1", sends: [{ bus: REVERB_BUS, db: -12, pre: true }, { bus: "bus-gone", db: 0 }] });
		t = withInsert(t, "voice", must(newInsert(t, "eq")));
		t = withTrackMix(t, "music", { out: "bus-gone" });
		t = withInsert(t, MASTER_STRIP, must(newInsert(t, "limiter")));
		const mix = resolveMix(t);
		expect(resolveMix(t)).toBe(mix);
		expect(mix.active).toBe(true);
		const voice = stripOf(mix, "voice");
		expect(voice.gain).toBeCloseTo(10 ** (-6 / 20), 9);
		expect([voice.gainDb, voice.pan, voice.out]).toEqual([-6, 30, "bus-1"]);
		expect(voice.sends).toEqual([{ bus: REVERB_BUS, db: -12, gain: 10 ** (-12 / 20), pre: true }]);
		expect(voice.chain.inserts.map((i) => i.type)).toEqual(["eq"]);
		expect(voice.chain).toBe(chainSpec(insertsOf(t, "voice")));
		// a route to a bus that is gone plays into the master
		expect(stripOf(mix, "music").out).toBe(MASTER_STRIP);
		// a track without a strip of its own is plain
		expect(stripOf(mix, "main")).toEqual({ id: "main", gainDb: 0, gain: 1, pan: 0, chain: NO_CHAIN, sends: [], out: MASTER_STRIP });
		expect(mix.buses.map((b) => [b.id, b.used])).toEqual([[REVERB_BUS, true], [DELAY_BUS, false], ["bus-1", true]]);
		expect(mix.buses[0].chain.inserts[0].params.mix).toBe(100);
		expect(mix.master.inserts.map((i) => i.type)).toEqual(["limiter"]);
	});
});

describe("the key of what the mixer does to the sound", () => {
	const base = () => {
		let t = tracksOf();
		t = withInsert(t, "voice", must(newInsert(t, "compressor")));
		t = withSend(t, "voice", REVERB_BUS, { db: -12 });
		return t;
	};
	test("changes with a fader, a balance, an insert's setting, its switch, its place, a send, a route, a used bus, a master insert", () => {
		const t = base();
		const key = mixStateKey(t);
		expect(key.length).toBeGreaterThan(0);
		expect(mixStateKey(base())).toBe(key);
		const changes: Array<[string, SceneTracks]> = [
			["fader", withTrackMix(t, "voice", { gainDb: -1 })],
			["balance", withTrackMix(t, "voice", { pan: 10 })],
			["setting", withInsertParams(t, "voice", "compressor-1", { threshold: -20 })],
			["switch", withInsertOn(t, "voice", "compressor-1", false)],
			["order", movedInsert(withInsert(t, "voice", must(newInsert(t, "eq"))), "voice", "eq-1", 0)],
			["send level", withSend(t, "voice", REVERB_BUS, { db: -6 })],
			["send place", withSend(t, "voice", REVERB_BUS, { pre: true })],
			["another strip", withTrackMix(t, "music", { gainDb: 3 })],
			["bus fader", withBus(t, { ...must(busOf(t, REVERB_BUS)), gainDb: -3 })],
			["bus setting", withInsertParams(t, REVERB_BUS, must(busOf(t, REVERB_BUS)).inserts[0].id, { decay: 5 })],
			["bus mute", withBus(t, { ...must(busOf(t, REVERB_BUS)), muted: true })],
			["master insert", withInsert(t, MASTER_STRIP, must(newInsert(t, "eq")))],
		];
		const seen = new Set([key]);
		for (const [what, changed] of changes) {
			const next = mixStateKey(changed);
			expect(seen.has(next), what).toBe(false);
			seen.add(next);
		}
	});
	test("does not change with a name, a bus nobody reaches, a silent track's strip, or the master's fader and limiter", () => {
		const t = base();
		const key = mixStateKey(t);
		const renamed = { ...t, audio: t.audio.map((a) => ({ ...a, name: `${a.name}!` })) } as SceneTracks;
		expect(mixStateKey(renamed)).toBe(key);
		expect(mixStateKey(withBus(t, { ...must(busOf(t, DELAY_BUS)), gainDb: -3 }))).toBe(key);
		expect(mixStateKey(withMaster(t, { gainDb: -2, ceilingDb: -1 }))).toBe(key);
		const mutedMusic = { ...t, audio: t.audio.map((a) => (a.id === "music" ? { ...a, muted: true } : a)) } as SceneTracks;
		expect(mixStateKey(withTrackMix(mutedMusic, "music", { gainDb: 6 }))).toBe(mixStateKey(mutedMusic));
		// the caller says which tracks are silent (solo): the same rule
		const soloVoice = (tr: { id: string }) => tr.id !== "voice";
		expect(mixStateKey(withTrackMix(t, "music", { gainDb: 6 }), soloVoice)).toBe(mixStateKey(t, soloVoice));
	});
});

describe("the master keeps the mixer's inserts and buses", () => {
	const withChain = () => {
		let t = tracksOf();
		t = withInsert(t, MASTER_STRIP, must(newInsert(t, "compressor", { ratio: 2 })));
		t = withBus(t, { ...must(busOf(t, DELAY_BUS)), gainDb: -4 });
		return t;
	};
	test("cleanMaster keeps and cleans them; a master with only them is not «no master» but its last stage is plain", () => {
		const t = withChain();
		const master = masterOf(t);
		expect(master.gainDb).toBe(0);
		expect(master.inserts?.map((i) => i.type)).toEqual(["compressor"]);
		expect(master.buses?.map((b) => b.id)).toEqual([DELAY_BUS]);
		expect(isNoMaster(master)).toBe(false);
		expect(isPlainMaster(master)).toBe(true);
		expect(masterOf(t)).toBe(master);
		expect(cleanMaster({ gainDb: 99, inserts: [{ id: "a", type: "vst3", params: {} }, { id: "b", type: "eq", params: { output: 100 } }], buses: [{ id: "bus-1", name: "  ", kind: "nope", gainDb: -100, inserts: "x" }] })).toEqual({
			gainDb: 24,
			inserts: [{ id: "b", type: "eq", params: { output: 24 } }],
			buses: [{ id: "bus-1", name: "Bus", kind: "group", gainDb: -60, inserts: [] }],
		});
		expect(cleanMaster({ gainDb: 1, inserts: [], buses: [] })).toEqual({ gainDb: 1 });
	});
	test("setting the fader or the limiter (Bring to target, Balance, Reset) never takes the chain away", () => {
		const t = withChain();
		const before = masterOf(t);
		const brought = withMaster(t, { gainDb: 3.2, ceilingDb: -1 });
		expect(masterOf(brought)).toEqual({ gainDb: 3.2, ceilingDb: -1, inserts: before.inserts, buses: before.buses });
		expect(insertsOf(brought, MASTER_STRIP)).toEqual(insertsOf(t, MASTER_STRIP));
		const reset = withMaster(brought, { gainDb: 0 });
		expect(masterOf(reset)).toEqual({ gainDb: 0, inserts: before.inserts, buses: before.buses });
		expect(sameMaster(masterOf(reset), before)).toBe(true);
		expect(withMaster(reset, { gainDb: 0 })).toBe(reset);
		// named, they are replaced; named empty, they go — and a master that then says nothing leaves the track
		const cleared = withMaster(reset, { gainDb: 0, inserts: [], buses: [] });
		expect("master" in cleared.main).toBe(false);
		// the other way round: changing the chain never touches the fader and the limiter
		const chained = withInsert(withMaster(tracksOf(), { gainDb: -2, ceilingDb: -1 }), MASTER_STRIP, must(newInsert(null, "eq")));
		expect(masterOf(chained)).toMatchObject({ gainDb: -2, ceilingDb: -1 });
		expect(masterOf(withoutInsert(chained, MASTER_STRIP, "eq-1"))).toEqual({ gainDb: -2, ceilingDb: -1 });
	});
	test("sameMaster sees a change in the chain or a bus", () => {
		const t = withChain();
		const a = masterOf(t);
		expect(sameMaster(a, masterOf(withChain()))).toBe(true);
		expect(sameMaster(a, masterOf(withInsertParams(t, MASTER_STRIP, "compressor-1", { ratio: 4 })))).toBe(false);
		expect(sameMaster(a, masterOf(withBus(t, { ...must(busOf(t, DELAY_BUS)), gainDb: -5 })))).toBe(false);
		expect(sameMaster({ gainDb: 0 }, { gainDb: 0, inserts: [] })).toBe(true);
	});
});
