// Mixer presets (sound/presets/model.ts): a strip's chain and a whole console saved and put back, the built-in set.
import { describe, expect, test } from "bun:test";
import type { SceneTracks } from "@/timeline/types";
import { MASTER_STRIP, REVERB_BUS, busOf, insertsOf, masterInsertsOf, mixOf, findTrack, withInsert, newInsert, withSend, withTrackMix } from "../../console/model";
import { BUILTIN_PRESETS } from "../builtin";
import { applyConsolePreset, applyStripPreset, captureConsole, captureStrip, cleanPreset, projectPresetsOf, rolesOf, withProjectPreset } from "../model";

const clip = (id: string, type: "audio" | "video" = "audio") => ({ id, type, mediaId: `m-${id}`, startTime: 0, duration: 100, trimStart: 0, trimEnd: 0, params: {} });
const track = (id: string, type: "video" | "audio") => ({ id, name: id, type, muted: false, ...(type === "video" ? { hidden: false } : {}), elements: [clip(`${id}-clip`, type)] });
const tracksOf = () => ({ overlay: [], main: track("main", "video"), audio: [track("voice2", "audio"), track("music", "audio")] }) as unknown as SceneTracks;
const preset = (id: string) => {
	const p = BUILTIN_PRESETS.find((x) => x.id === id);
	if (!p) throw new Error(id);
	return p;
};

describe("the built-in set", () => {
	test("every built-in preset is clean as stored (no key or processor the registry does not know)", () => {
		for (const p of BUILTIN_PRESETS) {
			const clean = cleanPreset(p);
			expect(clean).not.toBeNull();
			const bodies = p.kind === "strip" ? [p.strip] : [p.console?.roles?.voice, p.console?.roles?.music, ...(p.console?.order ?? [])];
			const cleanBodies = clean?.kind === "strip" ? [clean.strip] : [clean?.console?.roles?.voice, clean?.console?.roles?.music, ...(clean?.console?.order ?? [])];
			bodies.forEach((body, i) => expect(cleanBodies[i]?.inserts.map((x) => x.type)).toEqual(body?.inserts.map((x) => x.type)));
		}
	});
	test("the five creator situations are there", () => {
		const names = BUILTIN_PRESETS.map((p) => p.name);
		for (const n of ["Voice clean-up", "Voice with music under it", "Podcast, two voices", "Music bed", "Phone recording rescue"]) expect(names).toContain(n);
	});
});

describe("a strip preset", () => {
	test("on a track: its inserts (fresh ids, the preset's settings) and fader; again on another strip: ids of their own", () => {
		const t0 = tracksOf();
		const t1 = applyStripPreset(t0, "main", preset("builtin:strip-voice").strip as never);
		const ins = insertsOf(t1, "main");
		expect(ins.map((i) => i.type)).toEqual(["eq", "compressor", "deesser"]);
		expect(ins[0].params["b1.freq"]).toBe(85);
		expect(ins[1].params.ratio).toBe(3);
		const t2 = applyStripPreset(t1, "music", preset("builtin:strip-music").strip as never);
		expect(mixOf(findTrack(t2, "music")).gainDb).toBe(-12);
		const ids = [...insertsOf(t2, "main"), ...insertsOf(t2, "music")].map((i) => i.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
	test("saved from a strip and put back on another: the same chain and sends", () => {
		let t = tracksOf();
		t = withInsert(t, "voice2", newInsert(t, "gate", { threshold: -40 }) as never);
		t = withInsert(t, "voice2", newInsert(t, "compressor", { ratio: 5 }) as never);
		t = withSend(t, "voice2", REVERB_BUS, { db: -14, pre: true });
		const body = captureStrip(t, "voice2");
		const after = applyStripPreset(t, "main", body as never);
		const a = insertsOf(after, "main");
		const b = insertsOf(after, "voice2");
		expect(a.map((i) => [i.type, i.params])).toEqual(b.map((i) => [i.type, i.params]));
		expect(mixOf(findTrack(after, "main")).sends).toEqual([{ bus: REVERB_BUS, db: -14, pre: true }]);
	});
	test("on a bus or the master: the inserts only", () => {
		const t = tracksOf();
		const m = applyStripPreset(t, MASTER_STRIP, { inserts: [{ type: "limiter", params: { ceiling: -1 } }], sends: [{ bus: REVERB_BUS, db: 0 }] });
		expect(masterInsertsOf(m).map((i) => i.type)).toEqual(["limiter"]);
		const b = applyStripPreset(t, REVERB_BUS, { inserts: [{ type: "eq", params: {} }, { type: "reverb", params: { mix: 100, decay: 4 } }] });
		expect(busOf(b, REVERB_BUS)?.inserts.map((i) => i.type)).toEqual(["eq", "reverb"]);
	});
});

describe("a console preset", () => {
	test("by role: the voice strips get the voice chain, the music strips the bed; the master its limiter", () => {
		const t = applyConsolePreset(tracksOf(), [{ id: "main", voice: true }, { id: "voice2", voice: false }, { id: "music", voice: false }], preset("builtin:console-voice-music").console as never);
		expect(insertsOf(t, "main").map((i) => i.type)).toEqual(["eq", "compressor", "deesser"]);
		expect(mixOf(findTrack(t, "music")).gainDb).toBe(-12);
		expect(masterInsertsOf(t).map((i) => i.type)).toEqual(["limiter"]);
	});
	test("a podcast: two voices even when nobody named them", () => {
		expect([...rolesOf([{ id: "a", voice: false }, { id: "b", voice: false }, { id: "c", voice: false }], 2).values()]).toEqual(["voice", "voice", "music"]);
		expect([...rolesOf([{ id: "a", voice: false }, { id: "b", voice: true }], 2).values()]).toEqual(["voice", "voice"]);
		expect([...rolesOf([{ id: "a", voice: false }, { id: "b", voice: true }]).values()]).toEqual(["music", "voice"]);
	});
	test("a whole console saved and put back on a changed timeline: faders, chains, sends, buses and master as saved", () => {
		let t = tracksOf();
		t = withTrackMix(t, "main", { gainDb: -3, pan: 10 });
		t = withInsert(t, "main", newInsert(t, "eq") as never);
		t = withSend(t, "main", REVERB_BUS, { db: -18 });
		t = withInsert(t, MASTER_STRIP, newInsert(t, "limiter") as never);
		const order = ["main", "voice2", "music"];
		const saved = captureConsole(t, order);
		const changed = withTrackMix(withTrackMix(t, "main", () => ({})), "music", { gainDb: 6 });
		const back = applyConsolePreset(changed, order.map((id) => ({ id, voice: false })), saved);
		for (const id of order) {
			const a = mixOf(findTrack(back, id));
			const b = mixOf(findTrack(t, id));
			expect(a.gainDb ?? 0).toBe(b.gainDb ?? 0);
			expect(a.pan ?? 0).toBe(b.pan ?? 0);
			expect((a.inserts ?? []).map((i) => [i.type, i.params])).toEqual((b.inserts ?? []).map((i) => [i.type, i.params]));
			expect(a.sends ?? []).toEqual(b.sends ?? []);
		}
		expect(masterInsertsOf(back).map((i) => i.type)).toEqual(["limiter"]);
	});
});

describe("kept with the project", () => {
	test("a saved preset rides on the main track; one of the same name replaces the older; the sound never reads it", () => {
		let t = tracksOf();
		t = withProjectPreset(t, { id: "user:1", name: "Mine", kind: "strip", strip: { inserts: [{ type: "eq", params: {} }] }, at: 1 });
		t = withProjectPreset(t, { id: "user:2", name: "Mine", kind: "strip", strip: { inserts: [{ type: "gate", params: {} }] }, at: 2 });
		const kept = projectPresetsOf(t);
		expect(kept.map((p) => p.id)).toEqual(["user:2"]);
		expect(mixOf(t.main)).toEqual({});
		expect(cleanPreset(JSON.parse(JSON.stringify(kept[0])))?.strip?.inserts[0].type).toBe("gate");
	});
});
