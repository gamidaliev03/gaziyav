import { expect, test } from "bun:test";
import { episodeScore } from "../score";

const scenes = [
	{ action: "gather", seconds: 2.1 },
	{ action: "jump", seconds: 1.8 },
	{ action: "race", seconds: 1.7 },
	{ action: "hide", seconds: 2.3 },
	{ action: "stack", seconds: 2.3 },
	{ action: "dance", seconds: 2.1 },
	{ action: "home", seconds: 2.7 },
] as const;
const wav = episodeScore(scenes);
const rate = 24_000;

function rms(samples: Int16Array, start: number, end: number) {
	const first = Math.round(start * rate);
	const last = Math.round(end * rate);
	let power = 0;
	for (let i = first; i < last; i++) power += (samples[i] / 32768) ** 2;
	return Math.sqrt(power / (last - first));
}

test("the browser gets a complete mono PCM16 WAV timed to the whole cut", () => {
	const header = new DataView(wav.buffer);
	const tag = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
	expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
	expect(header.getUint32(4, true)).toBe(wav.length - 8);
	expect(header.getUint32(16, true)).toBe(16);
	expect([20, 22, 32, 34].map((at) => header.getUint16(at, true))).toEqual([1, 1, 2, 16]);
	expect(header.getUint32(24, true)).toBe(rate);
	expect(header.getUint32(28, true)).toBe(2 * rate);
	expect(header.getUint32(40, true)).toBe(2 * rate * 15);
	expect(wav.byteLength).toBe(44 + 2 * rate * 15);
	const fractional = scenes.map((scene) => ({ ...scene, seconds: 1.00002 }));
	expect(episodeScore(fractional).length).toBe(44 + 2 * Math.round(7 * 1.00002 * rate));
});

test("replaying the same edit is byte-identical, changing the action changes its music", () => {
	const repeat = episodeScore(scenes);
	expect(repeat.every((byte, i) => byte === wav[i])).toBe(true);
	const changed = episodeScore([{ action: "hide", seconds: 2.1 }, ...scenes.slice(1)]);
	expect(changed.length).toBe(wav.length);
	expect(changed.some((byte, i) => byte !== wav[i])).toBe(true);
});

test("the landing and the peek break the quiet in sync with the animation", () => {
	const samples = new Int16Array(wav.buffer, 44);
	const level = (start: number, seconds: number, a: number, b: number) =>
		rms(samples, start + a * seconds, start + b * seconds);
	const jump = (a: number, b: number) => level(2.1, 1.8, a, b);
	const hide = (a: number, b: number) => level(5.6, 2.3, a, b);
	expect(jump(0.76, 0.83)).toBeGreaterThan(3 * jump(0.68, 0.75));
	expect(hide(0.61, 0.7)).toBeGreaterThan(3 * hide(0.51, 0.6));
	expect(rms(samples, 3.9, 5.6)).toBeGreaterThan(1.5 * rms(samples, 5.6, 7.9));
});

test("short, normal and extended edits play through, fade to zero and leave mix headroom", () => {
	const short = scenes.map(({ action }) => ({ action, seconds: 1 }));
	const extended = scenes.map(({ action }) => ({ action, seconds: action === "home" ? 6 : 5 }));
	for (const plan of [short, scenes, extended]) {
		const samples = new Int16Array(episodeScore(plan).buffer, 44);
		let end = 0;
		for (const scene of plan) {
			expect(rms(samples, end, end + scene.seconds)).toBeGreaterThan(0.008);
			end += scene.seconds;
		}
		expect(samples.length).toBe(Math.round(end * rate));
		expect(samples[0]).toBe(0);
		expect(samples[samples.length - 1]).toBe(0);
		let peak = 0;
		let step = 0;
		for (let i = 1; i < samples.length; i++) {
			peak = Math.max(peak, Math.abs(samples[i]));
			step = Math.max(step, Math.abs(samples[i] - samples[i - 1]));
		}
		expect(peak).toBeLessThan(0.46 * 32768);
		expect(step).toBeLessThan(0.2 * 32768);
		expect(rms(samples, 0, end)).toBeLessThan(0.09);
	}
});

test("empty cuts have no PCM and invalid durations fail before buffer allocation", () => {
	expect(episodeScore([]).length).toBe(44);
	expect(episodeScore([{ action: "home", seconds: 0 }]).length).toBe(44);
	for (const seconds of [-1, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
		expect(() => episodeScore([{ action: "home", seconds }])).toThrow(RangeError);
	}
});
