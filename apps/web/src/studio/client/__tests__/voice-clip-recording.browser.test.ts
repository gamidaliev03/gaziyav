import { expect, test } from "bun:test";
import { withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";

test("timeline Recording uploads only the picked audio, preserves retime and durable Media identity, and rejects stale work", async () => {
	const entrySource = await Bun.file(new URL("./voice-clip-recording.browser.fixture.ts", import.meta.url)).text();
	await withBrowserFixture({
		entrySource,
		stubs: {
			"@/wasm": "export const TICKS_PER_SECOND = 120000;",
			"./api": "export const uploadOnce = (_key, file) => window.__recordingQA.upload(file);",
			"./studio-store": "export const useStudioStore = { getState: () => ({ patch: (...args) => window.__recordingQA.patch(...args) }) };",
			"@/media/processing": "export const processMediaAssets = ({files}) => window.__recordingQA.process(files[0]);",
		},
	}, async (browser) => {
		const r = await browser.evaluate<Record<string, any>>("window.__recordingRun()");
		expect(r.trim.upload.duration).toBeCloseTo(3, 4);
		expect(r.trim.upload.bytes).toBe(44 + 44100 * 3 * 2);
		expect(r.trim.upload.first).toBeCloseTo(0.6, 3);
		expect(r.trim.upload.middle).toBeCloseTo(0.6, 3);
		expect(r.trim.upload.last).toBeCloseTo(0.6, 3);
		expect(r.trim.speech.seconds).toBeCloseTo(3, 4);
		expect(r.trim.speech.recordingSource).toEqual({ elementId: "audio-clip", mediaId: "source-audio", name: "original.wav", from: 2, length: 3 });
		expect(r.trim.originalKept).toBe(true);
		expect(r.trim.imports).toBe(1);
		expect(r.trim.patches).toBe(1);
		expect(r.restore.sourceIsDerived).toBe(true);
		expect(r.restore.file.duration).toBe(3);
		expect(r.restore.file.first).toBeCloseTo(0.6, 3);
		expect(r.restore.metadata).toEqual(r.trim.speech.recordingSource);
		expect(r.fast.seconds).toBe(3);
		expect(r.fast.file.first).toBeCloseTo(0.6, 3);
		expect(r.fast.file.last).toBeCloseTo(0.9, 3);
		expect(r.fast.range.length).toBe(6);
		expect(r.slow.seconds).toBe(6);
		expect(r.slow.file.first).toBeCloseTo(0.6, 3);
		expect(r.slow.file.last).toBeCloseTo(0.6, 3);
		expect(r.pitch.seconds).toBe(3);
		expect(r.pitch.file.first).toBeCloseTo(0.6, 2);
		expect(r.pitch.file.last).toBeCloseTo(0.9, 2);
		expect(r.curve.seconds).toBeCloseTo(r.curve.expected, 4);
		expect(r.curve.file.first).toBeCloseTo(0.6, 3);
		expect(r.curve.file.last).toBeCloseTo(0.9, 3);
		expect(r.fallback.seconds).toBe(3);
		expect(r.fallback.range).toEqual({ elementId: "audio-clip", mediaId: "source-audio", name: "original.wav", from: 2, length: 6 });
		expect(r.preAbort).toEqual({ name: "AbortError", uploads: 0, imports: 0, patches: 0 });
		expect(r.uploadAbort).toEqual({ name: "AbortError", uploads: 1, imports: 0, patches: 0 });
		expect(r.projectDuringUpload).toEqual({ name: "AbortError", imports: 0, patches: 0 });
		expect(r.projectDuringImport).toEqual({ name: "AbortError", imports: 0, patches: 0 });
		for (const name of ["missing", "outOfBounds", "empty"]) {
			expect(r[name]).toEqual({ name: "Error", uploads: 0, patches: 0 });
		}
	});
}, 60000);
