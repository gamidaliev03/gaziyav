import { expect, test } from "bun:test";
import { musicGrid } from "../music";

// A real PCM file with two seconds of silence, then a pulse every 500ms
// on the right channel only. No AudioContext or decoder mocks.
function pulseTrack() {
	const rate = 16000;
	const data = new ArrayBuffer(44 + rate * 12 * 4);
	const view = new DataView(data);
	const put = (at: number, text: string) => new Uint8Array(data, at, text.length).set(new TextEncoder().encode(text));
	put(0, "RIFF");
	view.setUint32(4, data.byteLength - 8, true);
	put(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 2, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 4, true);
	view.setUint16(32, 4, true);
	view.setUint16(34, 16, true);
	put(36, "data");
	view.setUint32(40, data.byteLength - 44, true);
	for (let i = rate * 2; i < rate * 12; i++) {
		if (i % (rate / 2) < 500) view.setInt16(46 + 4 * i, Math.sin(i * 0.1) * 16000, true);
	}
	return new File([data], "pulses.wav", { type: "audio/wav" });
}

test("stereo pulse train syncs from a source offset, with no phantom tempo in silence", async () => {
	const track = pulseTrack();
	const { signal } = new AbortController();
	const progress: number[] = [];
	const silent = await musicGrid(track, 0, 2, signal);
	expect(silent).toBeNull();
	const result = await musicGrid(track, 2, 7, signal, (fraction) => progress.push(fraction));
	expect(result?.bpm).toBeGreaterThan(116);
	expect(result?.bpm).toBeLessThan(124);
	expect(result!.beats.length).toBeGreaterThanOrEqual(12);
	expect(result!.beats.at(-1)!).toBeLessThanOrEqual(7);
	expect(progress.length).toBeGreaterThan(0);
	expect(progress.every((ratio) => ratio >= 0 && ratio <= 1)).toBe(true);
});

test("abort while reading releases the decoder and stops analysis", async () => {
	const controller = new AbortController();
	await expect(musicGrid(pulseTrack(), 0, 12, controller.signal, () => controller.abort())).rejects.toThrow();
});
