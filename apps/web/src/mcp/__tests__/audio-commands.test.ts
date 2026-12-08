import { beforeAll, beforeEach, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { AudioElement, AudioTrack } from "@/timeline/types";

let core: typeof import("@/core");
let run: typeof import("../edit-tools").runEditTool;
let resolveTarget: typeof import("../run").resolveTarget;
let scenes: typeof import("@/timeline/scenes");
let ticks: number;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	({ runEditTool: run } = await import("../edit-tools"));
	({ resolveTarget } = await import("../run"));
	({ TICKS_PER_SECOND: ticks } = await import("@/wasm"));
});

function clip(id: string, name: string, start: number): AudioElement {
	return { type: "audio", sourceType: "upload", id, name, mediaId: id, startTime: start * ticks, duration: 2 * ticks, trimStart: 0, trimEnd: 0, params: {} } as AudioElement;
}

beforeEach(() => {
	core.EditorCore.reset();
	const ed = core.EditorCore.getInstance();
	ed.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const track = (id: string, elements: AudioElement[]): AudioTrack => ({ id, name: id, type: "audio", muted: false, elements });
	scene.tracks.audio = [
		track("sound-one", [clip("speech01", "Voiceover_take.wav", 0), clip("speech02", "Озвучка.wav", 2)]),
		track("sound-two", [clip("unknown1", "Track_01.wav", 0)]),
	];
	const project = { metadata: { id: "test-mixer", name: "Mixer", createdAt: new Date(), updatedAt: new Date() }, scenes: [scene], currentSceneId: scene.id, version: 1, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as TProject;
	ed.project.setActiveProject({ project });
	ed.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
});

test("an audio role never falls back to speech or an unidentified recording, and a time selects the correct voice", () => {
	expect(() => resolveTarget("музыка")).toThrow(/no music/);
	expect(() => resolveTarget("voice")).toThrow(/2 voice clips/);
	expect(resolveTarget("голос на 2 сек")).toEqual(["speech02"]);
	expect(resolveTarget("voice at 0:01")).toEqual(["speech01"]);
	expect(() => resolveTarget("voice at 4")).toThrow(/no voice/);
});

test("mixer track, clip and master values are separate, setting the same solo twice is one edit", () => {
	const ed = core.EditorCore.getInstance();
	const tracks = () => ed.scenes.getActiveScene().tracks;
	const set = (track: string, control: string, value: unknown) => run("mix_track", { track, control, value });
	const depth = ed.command.depth();
	expect(() => set("sound-", "gainDb", -6)).toThrow(/unique/);
	expect(() => set("sound-one", "muted", "false")).toThrow(/true or false/);
	expect(() => set("master", "pan", 100)).toThrow(/master fader/);
	expect(ed.command.depth()).toBe(depth);
	set("sound-one", "gainDb", -6);
	set("sound-two", "pan", -35);
	set("sound-one", "solo", true);
	set("sound-one", "solo", true);
	set("sound-two", "muted", true);
	set("master", "gainDb", -3);
	expect(ed.command.depth()).toBe(depth + 5);
	expect(tracks().audio[0].mix?.gainDb).toBe(-6);
	expect(tracks().audio[0].elements[0].params.volume).toBeUndefined();
	expect(tracks().audio[0].solo).toBe(true);
	expect(tracks().audio[1].muted).toBe(true);
	expect(tracks().audio[1].mix?.pan).toBe(-35);
	expect(tracks().main.master?.gainDb).toBe(-3);
	ed.command.undo();
	expect(tracks().main.master?.gainDb ?? 0).toBe(0);
});

test("invalid audio keyframes cannot leave partial edits or a silent fade key", () => {
	const ed = core.EditorCore.getInstance();
	const depth = ed.command.depth();
	const keys = (key: string, points: unknown[]) => run("keyframes", { id: "speech01", key, points });
	expect(() => keys("fadeIn", [{ time: 0, value: 1 }])).toThrow(/Cannot keyframe/);
	expect(() => keys("volume", [{ time: 0, value: -6 }, { time: 1, value: null }])).toThrow(/finite/);
	expect(() => keys("volume", [{ time: 3, value: -2 }])).toThrow(/outside/);
	expect(ed.command.depth()).toBe(depth);
	keys("volume", [{ time: 0, value: -9 }, { time: 1, value: -3 }]);
	expect(ed.command.depth()).toBe(depth + 1);
	const element = () => ed.scenes.getActiveScene().tracks.audio[0].elements[0];
	expect(element().animations?.volume).toMatchObject({ keys: [{ value: -9 }, { value: -3 }] });
	ed.command.undo();
	expect(element().animations?.volume).toBeUndefined();
});
