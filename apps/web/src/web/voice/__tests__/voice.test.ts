import { describe, expect, test } from "bun:test";
import type { JobState } from "@/studio/server/jobs";
import { createEngine } from "../../lipsync/engine";
import { memoryPark } from "../../lipsync/park";
import { createProvider } from "../../lipsync/provider";
import { fakeMedia, fakeProvider } from "../../lipsync/__tests__/fake";
import { createVoice } from "../engine";
import { createVoiceAdapter } from "../adapter";
import { voiceStore } from "../store";
import { MODAL_TTS } from "@/modal/models";

const until = async (engine: ReturnType<typeof createEngine>, id: string): Promise<JobState> => {
	for (let i = 0; i < 500; i++) {
		const job = await engine.job(id);
		if (job && job.status !== "running") return job;
		await new Promise((resolve) => setTimeout(resolve, 2));
	}
	throw new Error("voice job did not finish");
};

describe("AI Voice sample cloning on Modal", () => {
	test("one sample-aware TTS job returns audio; the next run reuses only the upload", async () => {
		const park = memoryPark();
		const fake = fakeProvider();
		const provider = createProvider({ fetch: fake.fetch });
		const engine = createEngine({ provider, park, media: fakeMedia, hasKey: () => true, pollMs: 2 });
		const voices = voiceStore(park, { key: () => "sample1" });
		const saved = await voices.save(new Blob([JSON.stringify({ d: 10, a: true })], { type: "audio/wav" }), "hello sample", "My voice", 10);
		const voice = createVoice({ engine, provider, park, media: fakeMedia, voices, hasKey: () => true, choices: () => ({}) });

		const started = await voice.startGenerateVoice({ text: "Hello from my voice", speaker: saved.id, lang: "en" });
		const done = await until(engine, started.id);
		expect(done.status).toBe("done");
		const result = done.result as { fileId: string; name: string; duration: number };
		expect(result.name).toBe("My voice.wav");
		expect(result.duration).toBe(3.2);
		expect((await engine.file(result.fileId))?.type).toBe("audio/wav");
		expect(fake.submits(/./)).toBe(1);
		const first = [...fake.jobs.values()][0];
		const sampleHandle = first.input.audio;
		expect(first.endpoint).toBe("modal/qwen3-tts-clone");
		expect(first.input).toMatchObject({ text: "Hello from my voice", language: "English", audio: expect.stringMatching(/^modal-file:/), reference_text: "hello sample" });

		const again = await voice.startGenerateVoice({ text: "Hello from my voice", speaker: saved.id, lang: "en" });
		expect((await until(engine, again.id)).status).toBe("done");
		expect(fake.submits(/qwen3-tts-clone/)).toBe(2);
		expect(fake.calls.filter((call) => call.url.startsWith("/api/modal/upload"))).toHaveLength(1);
		expect([...fake.jobs.values()][1].input.audio).toBe(sampleHandle);
	});
});


describe("browser made-sample cache", () => {
	test("model-scoped VoiceDesign keys round-trip with their WAV type", async () => {
		const entries = new Map<string, Response>();
		const cache = {
			keys: async () => [...entries.keys()].map((key) => new Request(`http://localhost${key}`)),
			put: async (key: string, response: Response) => { entries.set(key, response); },
			match: async (key: string) => entries.get(key),
		};
		const globalCaches = globalThis as unknown as { caches?: unknown };
		const previous = globalCaches.caches;
		globalCaches.caches = { open: async () => cache };
		try {
			const adapter = createVoiceAdapter({} as never, {} as never, { hasKey: () => true, choices: () => ({}) });
			const key = `${MODAL_TTS}|vd-english-female-adult-warm-calm`;
			const path = `/api/voice-sample/${encodeURIComponent(`made:${key}`)}`;
			const kept = await adapter.answer(path, { method: "POST", body: new Blob([new Uint8Array(600)], { type: "audio/wav" }) }, new URL(path, "http://localhost"));
			expect(kept.status).toBe(200);
			const played = await adapter.answer(path, undefined, new URL(path, "http://localhost"));
			expect(played.status).toBe(200);
			expect(played.headers.get("Content-Type")).toBe("audio/wav");
			const list = await adapter.answer("/api/voice-sample/kept", undefined, new URL("/api/voice-sample/kept", "http://localhost"));
			expect(await list.json()).toEqual({ ids: [key] });
		} finally {
			if (previous === undefined) delete globalCaches.caches;
			else globalCaches.caches = previous;
		}
	});
});
