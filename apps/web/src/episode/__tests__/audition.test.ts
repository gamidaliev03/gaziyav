import { describe, expect, test } from "bun:test";
import { speechWav } from "../../web/local/tts-wav";
import { playLine, voiceSession } from "../audition";
import type { Role } from "../plan";
import { takeFor } from "../speech";

const wav = () => speechWav([new Float32Array(800).fill(0.2)]);
const line = "Я поймал ночь!";
function request({ lines = [line], roles = ["kid"], signal = new AbortController().signal }: {
	lines?: string[]; roles?: Role[]; signal?: AbortSignal;
} = {}) {
	return { lines, roles, signal, progress: () => {} };
}

describe("Episode voice session", () => {
	test("audition and apply share a take, batch only unvoiced roles and restore scene order", async () => {
		const calls: unknown[] = [];
		const render = voiceSession(async (lines, { readings }) => {
			calls.push({ lines, readings });
			return lines.map(wav);
		});
		const [sample] = await render(request());
		const [again] = await render(request({ lines: ["  я  поймал НОЧЬ! "] }));
		expect(again).toBe(sample);
		const final = await render(request({ lines: ["Где свет?", line, line, line], roles: ["mom", "kid", "dad", "dad"] }));
		expect(calls).toEqual([
			{ lines: [line], readings: ["bright"] },
			{ lines: ["Где свет?", line], readings: [0, 1] },
		]);
		expect(final[1]).toBe(sample);
		expect(final[2]).not.toBe(sample);
		expect(final[3]).toBe(final[2]);
		expect(final.map(t => t.role)).toEqual(["mom", "kid", "dad", "dad"]);
		expect((await render(request({ lines: ["Я поймал ночь?"] })))[0]).not.toBe(sample);
	});
	test("does not load a model for invalid or cancelled requests", async () => {
		let calls = 0;
		const render = voiceSession(async () => { calls++; return [wav()]; });
		await expect(render(request({ lines: ["раз, 2"] }))).rejects.toThrow("числа");
		await expect(render(request({ lines: ["English"] }))).rejects.toThrow("русском");
		await expect(render(request({ roles: [] }))).rejects.toThrow();
		await expect(render(request({ lines: Array(9).fill(line), roles: Array(9).fill("kid") }))).rejects.toThrow();
		await expect(render(request({ signal: AbortSignal.abort() }))).rejects.toThrow();
		expect(calls).toBe(0);
	});
	test("expired work never enters the cache and panels do not share takes", async () => {
		let calls = 0;
		const job = new AbortController();
		const synthesize = async () => {
			if (++calls === 1) job.abort();
			return [wav()];
		};
		const render = voiceSession(synthesize);
		await expect(render(request({ signal: job.signal }))).rejects.toThrow();
		await render(request());
		await voiceSession(synthesize)(request());
		expect(calls).toBe(3);
	});
});

function audio() {
	const events: string[] = [];
	const source = {
		onended: null as null | (() => void),
		connect() {},
		start() { events.push("start"); },
		stop() { events.push("stop"); },
		disconnect() { events.push("disconnect"); },
	};
	// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- Only the Web Audio calls under test exist in Bun.
	const context = {
		state: "running",
		currentTime: 12,
		resume: async () => { events.push("resume"); },
		createBufferSource: () => source,
		decodeAudioData: async () => ({ duration: 1.5 }),
		close: async () => { events.push("close"); },
	} as unknown as AudioContext;
	return { context, events, source };
}

describe("Episode line playback", () => {
	test("a suspended device never triggers a model download", async () => {
		const { context, events } = audio();
		Object.assign(context, { state: "suspended" });
		await expect(playLine({
			context, signal: new AbortController().signal,
			load: () => { throw new Error("unexpected load"); },
			started: () => {},
		})).rejects.toThrow("audio");
		expect(events).toEqual(["resume", "close"]);
	});
	test("an incoming audio interruption releases the device without waiting for onended", async () => {
		const { context, events } = audio();
		await expect(playLine({
			context, signal: new AbortController().signal,
			load: () => takeFor(wav(), "mom"),
			started: () => {
				Object.assign(context, { state: "interrupted" });
				context.onstatechange?.(new Event("statechange"));
			},
		})).rejects.toThrow("audio");
		expect(context.onstatechange).toBeNull();
		expect(events.at(-1)).toBe("close");
	});
	test("unlocks audio on tap before synthesis and drives the speaker from the audio clock", async () => {
		const { events, context, source } = audio();
		const done = playLine({
			context, signal: new AbortController().signal,
			load: () => { events.push("load"); return takeFor(wav(), "mom"); },
			started: ({ take, elapsed, duration }) => {
				expect(take.role).toBe("mom");
				expect(duration).toBe(1.5);
				Object.assign(context, { currentTime: 12.5 });
				expect(elapsed()).toBe(0.5);
				source.onended?.();
			},
		});
		expect(events).toEqual(["resume"]);
		await done;
		expect(events).toEqual(["resume", "load", "start", "stop", "disconnect", "close"]);
		expect(source.onended).toBeNull();
	});
	for (const stage of ["resume", "synthesis", "playback"]) {
		test("cancel during " + stage + " closes the context without subsequent playback", async () => {
			const { context, events } = audio();
			const job = new AbortController();
			if (stage === "resume") context.resume = () => new Promise(() => {});
			const done = playLine({
				context, signal: job.signal,
				load: () => {
					events.push("load");
					if (stage === "synthesis") job.abort();
					return takeFor(wav(), "kid");
				},
				started: () => job.abort(),
			});
			if (stage === "resume") job.abort();
			await expect(done).rejects.toThrow();
			expect(events.includes("load")).toBe(stage !== "resume");
			expect(events.includes("start")).toBe(stage === "playback");
			expect(events.includes("disconnect")).toBe(stage === "playback");
			expect(events.at(-1)).toBe("close");
		});
	}
});
