// The one sound preview of the Audio lists: it starts at any point of a sound, jumps inside the playing one, follows a
// drag along the wave (also while the file's length is not known yet), only one sound is ever loaded, and the timeline
// and the preview never play together.
import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { stopPreviews } from "@/preview/audio-focus";

// The preview only asks the editor's core to pause the timeline. A spy on the real core, put back after the file: a
// mock.module of "@/core" would stay for every later test file of the same run (undo, magnet, paste… lost EditorCore.reset).
await installOpenCutWasm();
const { EditorCore } = await import("@/core");
const timeline = { playing: false, paused: 0 };
const coreSpy = spyOn(EditorCore, "getInstance").mockImplementation(
	() =>
		({
			playback: {
				getIsPlaying: () => timeline.playing,
				pause: () => {
					timeline.playing = false;
					timeline.paused++;
				},
			},
		}) as unknown as ReturnType<typeof EditorCore.getInstance>,
);
afterAll(() => coreSpy.mockRestore());

class FakeAudio {
	static made: FakeAudio[] = [];
	src = "";
	crossOrigin: string | null = null;
	currentTime = 0;
	duration = Number.NaN;
	paused = true;
	readyState = 0;
	onended: (() => void) | null = null;
	listeners = new Map<string, Array<() => void>>();
	constructor() {
		FakeAudio.made.push(this);
	}
	addEventListener(type: string, fn: () => void) {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
	}
	play() {
		this.paused = false;
		return Promise.resolve();
	}
	pause() {
		this.paused = true;
	}
	/** The file's length arrived. */
	loaded(seconds: number) {
		this.duration = seconds;
		this.readyState = 1;
		for (const fn of this.listeners.get("loadedmetadata") ?? []) fn();
	}
}

const g = globalThis as unknown as Record<string, unknown>;
const saved = { Audio: g.Audio, raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame };
g.Audio = FakeAudio;
g.requestAnimationFrame = () => 0;
g.cancelAnimationFrame = () => {};
const { preview } = await import("@/sounds/preview");
const row = (id: string, dur = 10) => ({ id, url: `/api/library/file/${id}`, dur });
const last = () => FakeAudio.made.at(-1) as FakeAudio;

beforeEach(() => {
	preview.stop();
	FakeAudio.made = [];
	timeline.playing = false;
	timeline.paused = 0;
});
afterAll(() => {
	preview.stop();
	g.Audio = saved.Audio;
	g.requestAnimationFrame = saved.raf;
	g.cancelAnimationFrame = saved.caf;
});

describe("the sound preview", () => {
	test("▶ plays from the start, ▶ again stops", () => {
		preview.toggle(row("a"));
		expect(preview.id).toBe("a");
		expect(last().src).toBe("/api/library/file/a");
		expect(last().paused).toBe(false);
		preview.toggle(row("a"));
		expect(preview.id).toBeNull();
		expect(last().paused).toBe(true);
	});

	test("a click at 60 % of a row that is not playing starts it there once its length is known", () => {
		preview.seek(row("a"), 0.6);
		expect(preview.id).toBe("a");
		expect(preview.progress).toBeCloseTo(0.6);
		last().loaded(20);
		expect(last().currentTime).toBeCloseTo(12);
		preview.tick();
		expect(preview.progress).toBeCloseTo(0.6);
	});

	test("a click in the playing row jumps inside the same sound", () => {
		preview.seek(row("a"), 0.75);
		const a = last();
		a.loaded(8);
		preview.seek(row("a"), 0.2);
		expect(FakeAudio.made.length).toBe(1);
		expect(a.currentTime).toBeCloseTo(1.6);
		expect(preview.progress).toBeCloseTo(0.2);
	});

	test("a drag along the wave before the file has come: the sound starts at the last point, not the first", () => {
		preview.seek(row("cloud"), 0.2);
		preview.seek(row("cloud"), 0.5);
		preview.seek(row("cloud"), 0.8);
		expect(FakeAudio.made.length).toBe(1);
		expect(preview.progress).toBeCloseTo(0.8);
		last().loaded(100);
		expect(last().currentTime).toBeCloseTo(80);
	});

	test("the wave of another row: the first sound stops, one sound is left", () => {
		preview.seek(row("a"), 0.5);
		const a = last();
		a.loaded(10);
		preview.seek(row("b"), 0.5);
		expect(FakeAudio.made.length).toBe(2);
		expect(a.paused).toBe(true);
		expect(preview.id).toBe("b");
		// the first sound's late events change nothing
		a.loaded(10);
		expect(last().currentTime).toBe(0);
	});

	test("a drag to the very end does not end the sound under the pointer; a paused one plays again", () => {
		preview.seek(row("a"), 0.1);
		const a = last();
		a.loaded(10);
		a.pause();
		preview.seek(row("a"), 1);
		expect(a.currentTime).toBeLessThan(10);
		expect(a.currentTime).toBeGreaterThan(9.9);
		expect(a.paused).toBe(false);
	});

	test("the sound ending clears the row; a point outside 0…1 stays inside", () => {
		preview.seek(row("a"), 7);
		expect(preview.progress).toBe(1);
		preview.seek(row("b"), -2);
		expect(preview.progress).toBe(0);
		last().onended?.();
		expect(preview.id).toBeNull();
		expect(preview.progress).toBe(0);
	});

	test("one sound at a time with the timeline: a preview pauses it, the timeline starting stops the preview", () => {
		timeline.playing = true;
		preview.seek(row("a"), 0.5);
		expect(timeline.paused).toBe(1);
		expect(timeline.playing).toBe(false);
		// a jump inside the playing sound does not touch the timeline again
		preview.seek(row("a"), 0.6);
		expect(timeline.paused).toBe(1);
		// what the playback manager calls when the timeline starts
		stopPreviews();
		expect(preview.id).toBeNull();
		expect(last().paused).toBe(true);
	});

	test("the rows hear about every change", () => {
		let n = 0;
		const fn = () => n++;
		preview.listeners.add(fn);
		preview.seek(row("a"), 0.3);
		const afterStart = n;
		preview.seek(row("a"), 0.4);
		preview.stop();
		preview.listeners.delete(fn);
		expect(afterStart).toBeGreaterThan(0);
		expect(n).toBeGreaterThan(afterStart + 1);
	});
});
