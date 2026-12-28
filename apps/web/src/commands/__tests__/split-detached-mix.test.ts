import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "./wasm-setup";
import type { VideoElement, UploadAudioElement } from "@/timeline/types";

let core: typeof import("@/core");
let retime: typeof import("@/retime");
let wasm: typeof import("@/wasm");
let mix: typeof import("@/sounds/mix/pan");
let fx: typeof import("@/sounds/mix/fx");
let fades: typeof import("@/sounds/mix/fades");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	retime = await import("@/retime");
	wasm = await import("@/wasm");
	mix = await import("@/sounds/mix/pan");
	fx = await import("@/sounds/mix/fx");
	fades = await import("@/sounds/mix/fades");
});

const sec = (s: number) =>
	wasm.mediaTime({ ticks: Math.round(s * wasm.TICKS_PER_SECOND) });

function setup() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } =
		require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "fixture", isMain: true });
	const curve = retime.buildCurve("flashIn");
	const channel = (id: string, from: number, to: number) => ({
		keys: [from, to].map((value, i) => ({
			id: id + i,
			time: sec(i * 3),
			value,
			segmentToNext: "linear" as const,
			tangentMode: "auto" as const,
		})),
	});
	const clip: VideoElement = {
		id: "v",
		type: "video",
		name: "synth",
		mediaId: "tone",
		startTime: sec(0),
		duration: sec(4),
		trimStart: sec(0),
		trimEnd: sec(0),
		animations: {
			pan: channel("p", -80, 55),
			volume: channel("v", -9, 0),
			opacity: channel("o", 0, 1),
		},
		params: {
			volume: -6,
			pan: 55,
			muted: false,
			fadeIn: 1,
			fadeOut: 0.25,
			duckUnderVoice: true,
			voiceRole: "no",
			"fx.denoise": true,
			"fx.denoise.amount": 18,
			"fx.applied.reverb": true,
			opacity: 0.4,
		},
		retime: {
			mode: "curve",
			rate: retime.getCurveTable(curve).rate,
			curve,
			maintainPitch: true,
			fpsBoost: 2,
		},
	};
	const input = {
		...scene,
		tracks: {
			...scene.tracks,
			main: { ...scene.tracks.main, elements: [clip] },
		},
	};
	editor.project.setActiveProject({
		project: {
			metadata: {
				id: "detach-qa",
				name: "detach-qa",
				createdAt: new Date(0),
				updatedAt: new Date(0),
			},
			scenes: [input],
			currentSceneId: input.id,
			settings: {
				fps: { numerator: 25, denominator: 1 },
				canvasSize: { width: 480, height: 270 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [input], activeSceneId: input.id });
	(editor.media as unknown as { getAssets: () => unknown[] }).getAssets =
		() => [{ id: "tone", type: "video", hasAudio: true }];
	const detach = () =>
		editor.timeline.toggleSourceAudioSeparation({
			trackId: input.tracks.main.id,
			elementId: clip.id,
		});
	detach();
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const sound = () =>
		tracks().audio.flatMap((t) => t.elements)[0] as UploadAudioElement;
	return { editor, clip, detach, tracks, sound };
}

describe("timeline Extract audio keeps the mix and source clock", () => {
	test("same pan, fades, ducking, voice role and FX; picture properties do not migrate", () => {
		const { clip, sound } = setup();
		expect(fades.readMixSettings(sound())).toEqual(fades.readMixSettings(clip));
		expect(sound().params.pan).toBe(55);
		expect(sound().params.voiceRole).toBe("no");
		expect(fx.readFxChain(sound())).toEqual(fx.readFxChain(clip));
		expect(fx.fxSettingsOf(sound())).toEqual(fx.fxSettingsOf(clip));
		expect(sound().params["fx.applied.reverb"]).toBe(true);
		expect(sound().params.opacity).toBeUndefined();
		for (const at of [0, 0.1, 0.5, 2, 3.8, 4]) {
			expect(
				fades.fadeGainAt(fades.readMixSettings(sound()), at, 4),
			).toBeCloseTo(fades.fadeGainAt(fades.readMixSettings(clip), at, 4), 8);
		}
	});
	test("pan and gain automation get independent ids, no visual automation", () => {
		const { clip, sound } = setup();
		for (const at of [0, 0.5, 1, 2, 3])
			expect(mix.panAt(sound(), at)).toBeCloseTo(mix.panAt(clip, at), 5);
		expect(Object.keys(sound().animations ?? {}).sort()).toEqual([
			"pan",
			"volume",
		]);
		const ids = (anim: VideoElement["animations"], key: string) =>
			(anim?.[key] as { keys: Array<{ id: string }> }).keys.map((k) => k.id);
		for (const key of ["pan", "volume"]) {
			expect(ids(sound().animations, key).length).toBe(2);
			expect(
				ids(sound().animations, key).some((k) =>
					ids(clip.animations, key).includes(k),
				),
			).toBe(false);
		}
	});
	test("each source timestamp follows the picture's speed ramp across a cut; undo restores the original silent/active states", () => {
		const { editor, clip, tracks, sound } = setup();
		const sourceAt = (t: VideoElement | UploadAudioElement, at: number) =>
			t.trimStart +
			retime.getSourceTimeAtClipTime({
				clipTime: sec(at),
				duration: t.duration,
				retime: t.retime,
			});
		for (const at of [0.25, 1, 1.25, 2, 3.75])
			expect(sourceAt(sound(), at)).toBeCloseTo(sourceAt(clip, at), 5);
		expect(sound().retime?.fpsBoost).toBeUndefined();
		expect(sound().retime?.maintainPitch).toBe(true);
		editor.timeline.splitElements({
			elements: [{ trackId: tracks().main.id, elementId: clip.id }],
			splitTime: sec(1.25),
		});
		const pictures = [...tracks().main.elements].sort(
			(a, b) => a.startTime - b.startTime,
		) as VideoElement[];
		const sounds = tracks()
			.audio.flatMap((t) => t.elements)
			.sort((a, b) => a.startTime - b.startTime) as UploadAudioElement[];
		expect([pictures.length, sounds.length]).toEqual([2, 2]);
		for (let i = 0; i < 2; i++)
			for (const at of [0, 0.25, 0.5])
				expect(sourceAt(sounds[i], at)).toBeCloseTo(
					sourceAt(pictures[i], at),
					4,
				);
		editor.command.undo();
		expect(tracks().audio.flatMap((t) => t.elements)).toHaveLength(1);
		editor.command.undo();
		expect(tracks().audio.flatMap((t) => t.elements)).toHaveLength(0);
		expect(
			(tracks().main.elements[0] as VideoElement).isSourceAudioEnabled,
		).not.toBe(false);
	});
});
