import { beforeAll, expect, test } from "bun:test";
import { findSpeech, speechCuts, speechPhrases } from "@/agent/director/speech-plan";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { findCuts } from "@/silence/detect";
import type { VideoElement } from "@/timeline/types";
import { alignWords } from "@/transcribe/align";

let subtitlePhrases: typeof import("@/agent/director/speech-subtitles").subtitlePhrases;
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	wasm = await import("@/wasm");
	({ subtitlePhrases } = await import("@/agent/director/speech-subtitles"));
});

test("leading dashes stay with their English turns and the pause cut stays between them", () => {
	const speech = [{ start: 0, end: 2 }, { start: 3, end: 5 }];
	const words = alignWords([
		{ text: "—", start: 0, end: 0.05 },
		{ text: "Cut", start: 0.05, end: 0.5 },
		{ text: "to", start: 0.5, end: 0.75 },
		{ text: "the", start: 0.75, end: 1 },
		{ text: "pier", start: 1, end: 2 },
		{ text: "–", start: 3, end: 3.06 },
		{ text: "Let", start: 3.06, end: 3.4 },
		{ text: "it", start: 3.4, end: 4 },
		{ text: "breathe.", start: 4, end: 5 },
	], speech);
	const lines = speechPhrases({ source: "clip", from: 0, to: 5, words }, false);
	expect(lines).toEqual([
		{ id: "p1", text: "— Cut to the pier", start: 0, end: 2, firstWord: 0, lastWord: 4 },
		{ id: "p2", text: "– Let it breathe.", start: 3, end: 5, firstWord: 5, lastWord: 8 },
	]);
	expect(findCuts({ words, speech, duration: 5 })).toEqual([{ kind: "pause", start: 2.08, end: 2.92 }]);
});

// At 1.5× the source out point of 5 s maps to (5 - 0.2) / 1.5, just below 3.2 in floating point.
function clip(sourceEnd = 5): VideoElement {
	const sec = (seconds: number) => wasm.mediaTimeFromSeconds({ seconds });
	return {
		id: "clip", type: "video", name: "Pier", mediaId: "video", params: {}, retime: { rate: 1.5 },
		startTime: sec(0), duration: sec((sourceEnd - 0.2) / 1.5), trimStart: sec(0.2), trimEnd: sec(7 - sourceEnd),
	};
}

const input = [
	"1\n00:00:00,000 --> 00:00:02,000\n– Ready?\n— Cut to the pier.",
	"2\n00:00:02,000 --> 00:00:04,000\n- Let it breathe.",
	"3\n00:00:05,000 --> 00:00:07,000\n- Let it breathe.",
].join("\n\n");

test("two selected SRT takes leave the retimed pause between them intact", () => {
	const rows = subtitlePhrases({ fileName: "pier.srt", input, clip: clip(7) });
	expect(findSpeech(rows, 'remove the first take "Let it breathe"').suggested).toEqual(["p2"]);
	const cuts = speechCuts(rows, ["p3", "p2"], false);
	expect(cuts).toHaveLength(2);
	expect(cuts[0].end).toBeCloseTo((4 - 0.2) / 1.5, 9);
	expect(cuts[1].start).toBeCloseTo(3.2, 9);
	expect(cuts[1].start - cuts[0].end).toBeCloseTo(1 / 1.5, 9);
});

test("an SRT repeat starting at the out point cannot suggest a cut or bypass the last-line guard", () => {
	const rows = subtitlePhrases({ fileName: "pier.srt", input, clip: clip() });
	expect(rows.map(row => row.text)).toEqual(["– Ready? — Cut to the pier.", "- Let it breathe."]);
	expect(findSpeech(rows, 'remove the first take "Let it breathe"').suggested).toEqual([]);
	expect(() => speechCuts(rows, ["p1", "p2"], false)).toThrow(/Keep at least one line/);
});

test("WebVTT distinguishes a touching cue from one millisecond of visible source", () => {
	const read = (start: string) => subtitlePhrases({
		fileName: "pier.vtt", input: "WEBVTT\n\n" + start + " --> 00:07.000\n- Let it breathe.", clip: clip(),
	});
	expect(() => read("00:05.000")).toThrow("subtitle-outside");
	const [row] = read("00:04.999");
	expect(row.end).toBe(3.2);
	expect(row.end - row.start).toBeCloseTo(0.001 / 1.5, 9);
});
