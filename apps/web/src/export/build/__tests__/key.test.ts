import { describe, expect, test } from "bun:test";
import { busOf, MASTER_STRIP, newInsert, REVERB_BUS, withBus, withInsert, withInsertParams, withSend, withTrackMix } from "@/sound/console/model";
import { withMaster } from "@/sound/master";
import type { SceneTracks } from "@/timeline/types";
import { assetIdentities, audioKey, canonical, KEY_VERSION, type TracksLike, transitionReach, videoKeys } from "../key";
import { cutFrames, segmentRanges } from "../segments";
import { sha256 } from "../sha256";
import { BUILD_DEFAULT_ON, buildExportOn } from "../switch";

const TPS = 120000;
const TPF = 4000;
const sec = (s: number) => Math.round(s * TPS);
const file = (text: string, size = 4000) => new Blob([text.padEnd(size, "x")], { type: "video/mp4" });

function project() {
	const assets = [
		{ id: "aaaaaaaa-0000-4000-8000-000000000001", name: "A.mp4", type: "video", duration: 600, width: 1280, height: 720, file: file("clip A") },
		{ id: "aaaaaaaa-0000-4000-8000-000000000002", name: "B.mp4", type: "video", duration: 600, width: 1280, height: 720, file: file("clip B") },
	];
	const tracks: TracksLike = {
		main: {
			id: "main",
			type: "video",
			muted: false,
			hidden: false,
			elements: [
				{ id: "v1", type: "video", mediaId: assets[0].id, startTime: 0, duration: sec(300), trimStart: 0, trimEnd: 0, params: { opacity: 1, volume: 1 } },
				{ id: "v2", type: "video", mediaId: assets[1].id, startTime: sec(300), duration: sec(300), trimStart: 0, trimEnd: 0, params: { opacity: 1, volume: 1 } },
			],
		},
		overlay: [
			{
				id: "titles",
				type: "text",
				hidden: false,
				elements: [
					{ id: "t1", type: "text", startTime: sec(60), duration: sec(3), trimStart: 0, trimEnd: 0, params: { content: "Chapter one" } },
					{ id: "t2", type: "text", startTime: sec(400), duration: sec(3), trimStart: 0, trimEnd: 0, params: { content: "Chapter two" } },
				],
			},
		],
		audio: [{ id: "music", type: "audio", muted: false, elements: [{ id: "m1", type: "audio", sourceType: "upload", mediaId: assets[1].id, startTime: 0, duration: sec(600), trimStart: 0, trimEnd: 0, params: { volume: 0.5 } }] }],
	};
	return { assets, tracks };
}
const visual = (tracks: TracksLike) => [...tracks.overlay, tracks.main].flatMap((t) => t.elements);
const frames = (tracks: TracksLike) => Math.ceil(Math.max(...visual(tracks).map((e) => e.startTime + e.duration)) / TPF);
const rangesOf = (tracks: TracksLike) => segmentRanges({ cuts: cutFrames({ elements: visual(tracks), ticksPerFrame: TPF, frameCount: frames(tracks) }), frameCount: frames(tracks), fps: 30 });
const keysOf = (p: ReturnType<typeof project>, global: unknown = { size: [1280, 720] }) => videoKeys({ tracks: p.tracks, assets: p.assets, ranges: rangesOf(p.tracks), ticksPerFrame: TPF, ticksPerSecond: TPS, global });
const clone = <T>(p: T): T => structuredClone(p);

describe("what a stretch of the film is", () => {
	test("the same content is the same text, whatever the order of its fields", () => {
		expect(canonical({ b: 1, a: [1, { d: 2, c: undefined, e: () => 1 }], url: "blob:http://x/1" })).toBe(canonical({ url: "blob:http://x/2", a: [1, { d: 2 }], b: 1 }));
		expect(canonical({ a: 1 })).not.toBe(canonical({ a: 1, later: true }));
		expect(canonical(new Float32Array([1, 2, 3]))).not.toBe(canonical(new Float32Array([1, 2, 4])));
	});
	test("two exports of the same project have the same keys", async () => {
		const a = await keysOf(project());
		const b = await keysOf(project());
		expect(a.length).toBeGreaterThan(100);
		expect(new Set(a).size).toBeGreaterThan(1);
		expect(b).toEqual(a);
	});
	test("one changed title changes only the stretches it can reach", async () => {
		const before = project();
		const after = project();
		(after.tracks.overlay[0].elements[0].params as { content: string }).content = "Chapter 1";
		const ranges = rangesOf(before.tracks);
		const [a, b] = [await keysOf(before), await keysOf(after)];
		const changed = ranges.filter((_r, i) => a[i] !== b[i]);
		expect(changed.length).toBeGreaterThan(0);
		// the title is at 60–63 s; a transition's reach here is 1 s: nothing outside 59–64 s is made again
		for (const r of changed) {
			expect((r.start + r.frames) / 30).toBeGreaterThan(59);
			expect(r.start / 30).toBeLessThan(64);
		}
		expect(changed.length).toBeLessThanOrEqual(3);
	});
	test("a part that only moved by whole frames keeps its keys; moved by part of a frame it does not", async () => {
		const before = project();
		const moved = (ticks: number) => {
			const p = project();
			const [v1, v2] = p.tracks.main.elements as unknown as Array<{ startTime: number; duration: number }>;
			v1.duration -= ticks;
			v2.startTime -= ticks;
			(p.tracks.overlay[0].elements[1] as { startTime: number }).startTime -= ticks;
			return p;
		};
		const tail = async (p: ReturnType<typeof project>, fromSeconds: number) => {
			const ranges = rangesOf(p.tracks);
			const keys = await keysOf(p);
			return keys.filter((_k, i) => ranges[i].start / 30 >= fromSeconds);
		};
		const whole = moved(sec(2));
		expect(await tail(whole, 300)).toEqual(await tail(before, 302));
		const part = moved(sec(2) + 1234);
		expect(await tail(part, 300)).not.toEqual(await tail(before, 302));
	});
	test("a file that holds something else under the same id and size is another file", async () => {
		const before = project();
		const after = project();
		after.assets[1].file = file("clip B, made again");
		const ranges = rangesOf(before.tracks);
		const [a, b] = [await keysOf(before), await keysOf(after)];
		for (let i = 0; i < ranges.length; i++) {
			// the second clip starts at 300 s (and reaches 1 s before it)
			if (ranges[i].start / 30 >= 300) expect(b[i]).not.toBe(a[i]);
			if ((ranges[i].start + ranges[i].frames) / 30 <= 298) expect(b[i]).toBe(a[i]);
		}
	});
	test("a field nobody knew of, a hidden track, the export's size: each makes other keys", async () => {
		const base = await keysOf(project());
		const extra = project();
		(extra.tracks.main.elements[0] as Record<string, unknown>).somethingNew = { strength: 0.3 };
		expect((await keysOf(extra))[0]).not.toBe(base[0]);
		const hidden = project();
		(hidden.tracks.overlay[0] as Record<string, unknown>).hidden = true;
		expect((await keysOf(hidden))[5]).not.toBe(base[5]);
		expect((await keysOf(project(), { size: [1920, 1080] }))[0]).not.toBe(base[0]);
		// a track's name, a clip's name or group: nothing on the picture
		const named = project();
		(named.tracks.main as Record<string, unknown>).name = "A-roll";
		(named.tracks.main.elements[0] as Record<string, unknown>).name = "Interview";
		expect(await keysOf(named)).toEqual(base);
	});
	test("what is only heard — level, pan, fades, audio effects, their keys — leaves the picture's keys alone", async () => {
		const base = await keysOf(project());
		const heard = project();
		const clip = heard.tracks.main.elements[0] as Record<string, unknown>;
		clip.params = { ...(clip.params as object), volume: -6, pan: 0.3, muted: true, fadeIn: 1.5, fadeOut: 2, duckUnderVoice: true, voiceRole: "voice", "fx.denoise": true, "fx.denoise.amount": 12 };
		clip.animations = { volume: { keys: [{ time: 0, value: 0 }, { time: 120000, value: -12 }] } };
		clip.isSourceAudioEnabled = false;
		expect(await keysOf(heard)).toEqual(base);
		// what is seen still counts: the same clip a little less opaque, or with a key on its opacity
		const seen = project();
		(seen.tracks.main.elements[0].params as Record<string, unknown>).opacity = 0.9;
		expect((await keysOf(seen))[0]).not.toBe(base[0]);
		const keyed = project();
		(keyed.tracks.main.elements[0] as Record<string, unknown>).animations = { opacity: { keys: [{ time: 0, value: 1 }] } };
		expect((await keysOf(keyed))[0]).not.toBe(base[0]);
		// a title's own «fadeIn» (were there one) is not a clip's sound: only clips with sound are read this way
		const title = project();
		(title.tracks.overlay[0].elements[0].params as Record<string, unknown>).fadeIn = 1;
		const ranges = rangesOf(title.tracks);
		const changed = (await keysOf(title)).filter((k, i) => k !== base[i] && ranges[i]);
		expect(changed.length).toBeGreaterThan(0);
	});
	test("a transition reaches across its cut", async () => {
		const p = project();
		expect(transitionReach(p.tracks, TPS)).toBe(TPS);
		const withTransition = { assets: p.assets, tracks: clone(p.tracks) };
		(withTransition.tracks.main as Record<string, unknown>).transitions = [{ id: "x1", type: "studio.transition.whip", fromElementId: "v1", toElementId: "v2", duration: sec(4), params: {} }];
		expect(transitionReach(withTransition.tracks, TPS)).toBe(sec(4));
		const ranges = rangesOf(p.tracks);
		const [a, b] = [await keysOf(p), await keysOf(withTransition)];
		const changed = ranges.filter((_r, i) => a[i] !== b[i]).map((r) => [r.start / 30, (r.start + r.frames) / 30]);
		expect(changed.some(([from, to]) => from <= 299 && to >= 299)).toBe(true);
		expect(changed.some(([from, to]) => from <= 301 && to >= 301)).toBe(true);
	});
	test("a purely visual opacity edit does not require encoding the unchanged audio mix again", async () => {
		const keyOf = (p: ReturnType<typeof project>) => audioKey({
			elements: [...p.tracks.main.elements, ...p.tracks.audio[0].elements],
			tracks: p.tracks, assets: p.assets, global: { lufs: -14 },
		});
		const base = await keyOf(project());
		const opacity = project();
		(opacity.tracks.main.elements[0].params as Record<string, unknown>).opacity = 0.25;
		expect(await keyOf(opacity)).toBe(base);
		const keyed = project();
		(keyed.tracks.main.elements[0] as Record<string, unknown>).animations = {
			opacity: { keys: [{ time: 0, value: 0.1 }, { time: 120000, value: 0.8 }] },
		};
		expect(await keyOf(keyed)).toBe(base);
		const volume = project();
		(volume.tracks.main.elements[0].params as Record<string, unknown>).volume = -12;
		expect(await keyOf(volume)).not.toBe(base);
		const audioKeyed = project();
		(audioKeyed.tracks.main.elements[0] as Record<string, unknown>).animations = {
			volume: { keys: [{ time: 0, value: 0 }, { time: 120000, value: -12 }] },
		};
		expect(await keyOf(audioKeyed)).not.toBe(base);
		const unknown = project();
		(unknown.tracks.main.elements[0].params as Record<string, unknown>).futureAudioParam = 1;
		expect(await keyOf(unknown)).not.toBe(base);
	});
	test("the mix has one key: a title does not change it, a volume does, a muted track does", async () => {
		const audible = (p: ReturnType<typeof project>) => [...p.tracks.main.elements, ...p.tracks.audio[0].elements];
		const keyOf = (p: ReturnType<typeof project>) => audioKey({ elements: audible(p), tracks: p.tracks, assets: p.assets, global: { lufs: -14 } });
		const base = await keyOf(project());
		const title = project();
		(title.tracks.overlay[0].elements[0].params as { content: string }).content = "Another title";
		expect(await keyOf(title)).toBe(base);
		const quiet = project();
		(quiet.tracks.audio[0].elements[0].params as { volume: number }).volume = 0.25;
		expect(await keyOf(quiet)).not.toBe(base);
		const muted = project();
		(muted.tracks.audio[0] as Record<string, unknown>).muted = true;
		expect(await keyOf(muted)).not.toBe(base);
	});
});

// The mixer (27.11): the strips, the buses and the master are heard and never seen.
describe("the mix's key and the mixer", () => {
	const audible = (p: ReturnType<typeof project>) => [...p.tracks.main.elements, ...p.tracks.audio[0].elements];
	const keyOf = (p: ReturnType<typeof project>) => audioKey({ elements: audible(p), tracks: p.tracks, assets: p.assets, global: { lufs: -14 } });
	/** The project with its tracks changed by the mixer's own functions. */
	const mixed = (change: (tracks: SceneTracks) => SceneTracks) => {
		const p = project();
		return { ...p, tracks: change(p.tracks as unknown as SceneTracks) as unknown as TracksLike };
	};

	test("a timeline without mixer or master keeps the key it had before the mixer existed", async () => {
		const p = project();
		// the key as it was made on the morning of 27.11
		const identities = await assetIdentities(p.assets);
		const lines: string[] = [canonical({ v: KEY_VERSION, global: { lufs: -14 } })];
		const trackOf = new Map<string, string>();
		for (const track of [...p.tracks.overlay, p.tracks.main, ...p.tracks.audio]) for (const element of track.elements) trackOf.set(element.id, canonical({ type: track.type, muted: track.muted }));
		const named = new Set<string>();
		for (const element of [...audible(p)].sort((a, b) => a.startTime - b.startTime || (a.id < b.id ? -1 : 1))) {
			const body = canonical(element, new Set(["name", "groupId", "beats", "buffer"]));
			lines.push(`E:${trackOf.get(element.id) ?? ""}:${body}`);
			for (const id of identities.keys()) if (body.includes(id)) named.add(id);
		}
		for (const id of [...named].sort()) lines.push(`A:${identities.get(id) ?? id}`);
		expect(await keyOf(p)).toBe(sha256(lines.join("\n")));
	});

	test("a change of the master alone changes it: the fader, the limiter, an insert, an insert's setting", async () => {
		const base = await keyOf(project());
		const seen = new Set([base]);
		const once = async (what: string, p: ReturnType<typeof project>) => {
			const key = await keyOf(p);
			expect(seen.has(key), what).toBe(false);
			seen.add(key);
		};
		await once("fader", mixed((t) => withMaster(t, { gainDb: -3 })));
		await once("fader, another level", mixed((t) => withMaster(t, { gainDb: -4 })));
		await once("limiter", mixed((t) => withMaster(t, { gainDb: 0, ceilingDb: -1 })));
		await once("limiter, another ceiling", mixed((t) => withMaster(t, { gainDb: 0, ceilingDb: -2 })));
		await once("insert", mixed((t) => withInsert(t, MASTER_STRIP, newInsert(t, "compressor")!)));
		await once("insert's setting", mixed((t) => withInsertParams(withInsert(t, MASTER_STRIP, newInsert(t, "compressor")!), MASTER_STRIP, "compressor-1", { ratio: 8 })));
		// the same master again is the same key
		expect(await keyOf(mixed((t) => withMaster(t, { gainDb: -3 })))).toBe(await keyOf(mixed((t) => withMaster(t, { gainDb: -3 }))));
	});

	test("each sounding track's strip changes it: fader, balance, insert, send, the bus a send reaches", async () => {
		const base = await keyOf(project());
		const seen = new Set([base]);
		const once = async (what: string, p: ReturnType<typeof project>) => {
			const key = await keyOf(p);
			expect(seen.has(key), what).toBe(false);
			seen.add(key);
		};
		await once("fader", mixed((t) => withTrackMix(t, "music", { gainDb: -6 })));
		await once("balance", mixed((t) => withTrackMix(t, "music", { pan: 40 })));
		await once("main's fader", mixed((t) => withTrackMix(t, "main", { gainDb: -6 })));
		await once("insert", mixed((t) => withInsert(t, "music", newInsert(t, "eq")!)));
		await once("insert's setting", mixed((t) => withInsertParams(withInsert(t, "music", newInsert(t, "eq")!), "music", "eq-1", { "b3.gain": -4 })));
		await once("send", mixed((t) => withSend(t, "music", REVERB_BUS, { db: -12 })));
		await once("the reached bus", mixed((t) => {
			const sent = withSend(t, "music", REVERB_BUS, { db: -12 });
			return withBus(sent, { ...busOf(sent, REVERB_BUS)!, gainDb: -3 });
		}));
	});

	test("what is not heard does not change it: a name, a bus nothing reaches", async () => {
		const base = await keyOf(project());
		const renamed = project();
		(renamed.tracks.audio[0] as Record<string, unknown>).name = "Score";
		expect(await keyOf(renamed)).toBe(base);
		expect(await keyOf(mixed((t) => withBus(t, { ...busOf(t, REVERB_BUS)!, gainDb: -3 })))).toBe(base);
	});

	test("the picture's keys never change for the mixer, the master or a solo", async () => {
		const base = await keysOf(project());
		const changes: Array<(t: SceneTracks) => SceneTracks> = [
			(t) => withTrackMix(t, "main", { gainDb: -6, pan: 10 }),
			(t) => withInsert(t, "main", newInsert(t, "compressor")!),
			(t) => withMaster(t, { gainDb: -3, ceilingDb: -1 }),
			(t) => withInsert(t, MASTER_STRIP, newInsert(t, "limiter")!),
			(t) => ({ ...t, main: { ...t.main, solo: true } }),
		];
		for (const change of changes) expect(await keysOf(mixed(change))).toEqual(base);
	});
});

describe("FX-21: strengthen incremental export cache identities before rollout", () => {
	test("build export switch stays off by default and key version is bumped", () => {
		expect(BUILD_DEFAULT_ON).toBe(false);
		expect(buildExportOn()).toBe(false);
		expect(KEY_VERSION).toBeGreaterThanOrEqual(2);
	});

	test("middle-only mutation at offset 98304 in a 196608-byte file invalidates audio key and dependent video ranges while retaining untouched hits", async () => {
		const makeBlob = (midByte: number) => {
			const bytes = new Uint8Array(196_608);
			bytes.fill(0x2a);
			bytes[98_304] = midByte;
			return new Blob([bytes], { type: "video/mp4" });
		};
		const before = project();
		const after = project();
		before.assets[1].file = makeBlob(0x11);
		after.assets[1].file = makeBlob(0x22);

		// Identities differ despite identical first 64 KiB, last 64 KiB, and byte size
		const idA = await assetIdentities([before.assets[1]]);
		const idB = await assetIdentities([after.assets[1]]);
		expect(idA.get(before.assets[1].id)).not.toBe(idB.get(after.assets[1].id));

		// Audio key invalidates
		const audible = (p: ReturnType<typeof project>) => [...p.tracks.main.elements, ...p.tracks.audio[0].elements];
		const audioA = await audioKey({ elements: audible(before), tracks: before.tracks, assets: before.assets, global: { lufs: -14 } });
		const audioB = await audioKey({ elements: audible(after), tracks: after.tracks, assets: after.assets, global: { lufs: -14 } });
		expect(audioB).not.toBe(audioA);

		// Dependent video ranges (>= 300s) invalidate while untouched ranges (<= 298s) retain hits
		const ranges = rangesOf(before.tracks);
		const [vidA, vidB] = [await keysOf(before), await keysOf(after)];
		for (let i = 0; i < ranges.length; i++) {
			if (ranges[i].start / 30 >= 300) expect(vidB[i]).not.toBe(vidA[i]);
			if ((ranges[i].start + ranges[i].frames) / 30 <= 298) expect(vidB[i]).toBe(vidA[i]);
		}
	});

	test("LUT binary table changes invalidate video keys", async () => {
		const lutA = new Float32Array(33 * 33 * 33 * 3);
		const lutB = new Float32Array(lutA);
		lutB[5000] = 0.5;
		const pA = project();
		const pB = project();
		(pA.tracks.main.elements[0] as Record<string, unknown>).effects = [{ id: "fx-color", type: "studio.color", params: { lutData: lutA } }];
		(pB.tracks.main.elements[0] as Record<string, unknown>).effects = [{ id: "fx-color", type: "studio.color", params: { lutData: lutB } }];
		expect((await keysOf(pA))[0]).not.toBe((await keysOf(pB))[0]);
	});

	test("unused media pool blobs are not read by either export key", async () => {
		const p = project();
		const baselineVideo = await keysOf(p);
		const keyAudio = () => audioKey({ elements: [...p.tracks.main.elements, ...p.tracks.audio.flatMap(t => t.elements)], tracks: p.tracks, assets: p.assets, global: {} });
		const baselineAudio = await keyAudio();
		let reads = 0;
		const unused = new Blob([new Uint8Array(16 * 1024 * 1024)]);
		const slice = unused.slice.bind(unused);
		Object.defineProperty(unused, "slice", { value: (...args: Parameters<Blob["slice"]>) => { reads++; return slice(...args); } });
		p.assets.push({ ...p.assets[0], id: "unused-media", name: "Unused.mp4", file: unused });
		expect(await keysOf(p)).toEqual(baselineVideo);
		expect(await keyAudio()).toEqual(baselineAudio);
		expect(reads).toBe(0);
		const broken = new Blob(["broken"]);
		Object.defineProperty(broken, "slice", { value: () => ({ arrayBuffer: () => Promise.reject(new Error("EIO")) }) });
		p.assets[0].file = broken;
		await expect(keysOf(p)).rejects.toThrow("EIO");
		await expect(keyAudio()).rejects.toThrow("EIO");
	});

	test("derived picture media remains a verified cache dependency", async () => {
		const p = project();
		const derived = { ...p.assets[0], id: "derived-media", sourceId: p.assets[0].id, file: file("derived A") };
		p.assets.push(derived);
		const before = await keysOf(p);
		derived.file = file("derived B");
		const after = await keysOf(p);
		expect(after[0]).not.toBe(before[0]);
		expect(after.at(-1)).toBe(before.at(-1));
	});

	test("unreadable asset file rejects instead of inventing a random cache key", async () => {
		const unreadable = new Blob([new Uint8Array(128)]);
		Object.defineProperty(unreadable, "slice", {
			value: () => ({
				arrayBuffer: () => Promise.reject(new Error("EIO: disk read error")),
			}),
		});
		await expect(assetIdentities([{ id: "bad-asset", file: unreadable }])).rejects.toThrow("EIO");
	});

	test("live Blob identities are reused across aliases and later lookups", async () => {
		let reads = 0;
		const tracked = () => {
			const blob = new Blob(["same content"]);
			const slice = blob.slice.bind(blob);
			Object.defineProperty(blob, "slice", { value: (...args: Parameters<Blob["slice"]>) => { reads++; return slice(...args); } });
			return blob;
		};
		const live = tracked();
		const initial = await assetIdentities([{ id: "a", file: live }, { id: "b", file: live }]);
		expect(reads).toBe(1);
		expect((await assetIdentities([{ id: "a", file: live }])).get("a")).toBe(initial.get("a"));
		expect(reads).toBe(1);
		const replacement = tracked();
		expect((await assetIdentities([{ id: "a", file: replacement }])).get("a")).toBe(initial.get("a"));
		expect(reads).toBe(2);
	});

	test("one failed asset digest stops further reads by sibling workers", async () => {
		let releaseSlow!: () => void;
		const gate = new Promise<void>(resolve => { releaseSlow = resolve; });
		const slow = new Blob([new Uint8Array(4 * 1024 * 1024)]);
		const orig = slow.slice.bind(slow);
		let reads = 0;
		Object.defineProperty(slow, "slice", { value: (start?: number, end?: number) => {
			reads++;
			return { arrayBuffer: async () => { await gate; return orig(start,end).arrayBuffer(); } };
		} });
		const bad = new Blob(["bad"]);
		Object.defineProperty(bad, "slice", { value: () => ({ arrayBuffer: async () => { throw new Error("EIO"); } }) });
		const result = assetIdentities([{ id: "slow", file: slow }, { id: "bad", file: bad }], { concurrency: 2 });
		await expect(result).rejects.toThrow("EIO");
		expect(reads).toBe(1);
		releaseSlow();
		await new Promise(resolve => setTimeout(resolve, 80));
		expect(reads).toBe(1);
		// A later valid retry must read all four chunks, not reuse a partial digest.
		expect((await assetIdentities([{ id: "slow", file: slow }])).size).toBe(1);
		expect(reads).toBe(5);
	});

	test("cancelled digest rejects with AbortError, admits no partial key, and enforces bounded concurrency", async () => {
		// 1. Pre-aborted and mid-stream cancellation
		const abort = new AbortController();
		let slicesRead = 0;
		const multiChunk = new Blob([new Uint8Array(3 * 1024 * 1024)]);
		const origSlice = multiChunk.slice.bind(multiChunk);
		Object.defineProperty(multiChunk, "slice", {
			value: (start?: number, end?: number) => {
				slicesRead++;
				if (slicesRead === 2) abort.abort();
				return origSlice(start, end);
			},
		});
		await expect(assetIdentities([{ id: "cancel-asset", file: multiChunk }], { signal: abort.signal })).rejects.toThrow();
		expect(slicesRead).toBe(2);

		// A fresh non-cancelled call must still hash all 3 chunks cleanly (no partial key was cached)
		slicesRead = 0;
		const ok = await assetIdentities([{ id: "cancel-asset", file: multiChunk }]);
		expect(ok.get("cancel-asset")).toBeTruthy();
		expect(slicesRead).toBe(3);

		// 2. Bounded concurrency
		let active = 0;
		let peak = 0;
		const many = Array.from({ length: 8 }, (_, idx) => {
			const b = new Blob([new Uint8Array(64).fill(idx)]);
			const realSlice = b.slice.bind(b);
			Object.defineProperty(b, "slice", {
				value: (start?: number, end?: number) => ({
					arrayBuffer: async () => {
						active++;
						peak = Math.max(peak, active);
						await new Promise((r) => setTimeout(r, 5));
						try {
							return await realSlice(start, end).arrayBuffer();
						} finally {
							active--;
						}
					},
				}),
			});
			return { id: `asset-${idx}`, file: b };
		});
		await assetIdentities(many, { concurrency: 2 });
		expect(peak).toBeLessThanOrEqual(2);
	});
});
