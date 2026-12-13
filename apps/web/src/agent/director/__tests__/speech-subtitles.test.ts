import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement } from "@/timeline/types";

type Video = Extract<TimelineElement, { type: "video" }>;
let subtitlePhrases: typeof import("../speech-subtitles").subtitlePhrases;
let getSourceTimeAtClipTime: typeof import("@/retime").getSourceTimeAtClipTime;
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	wasm = await import("@/wasm");
	({ getSourceTimeAtClipTime } = await import("@/retime"));
	({ subtitlePhrases } = await import("../speech-subtitles"));
});

const ticks = (s: number) => wasm.mediaTime({ ticks: Math.round(s * wasm.TICKS_PER_SECOND) });
function clip(retime?: Video["retime"]): Video {
	return {
		id: "clip", type: "video", name: "source", mediaId: "video", params: {},
		startTime: ticks(10), duration: ticks(8), trimStart: ticks(2), trimEnd: ticks(0), retime,
	};
}
const srt = (input: string) => subtitlePhrases({ input, fileName: "voice.srt", clip: clip() });

describe("speech from source subtitles", () => {
	test("keeps each visible cue intact and clips both ends to the selected timeline range", () => {
		const input = [
			"1\n0:00:01,000 --> 0:00:02,000\nBefore",
			"2\n0:00:02,000 --> 0:00:03,050\n<i>Привет!</i>\nЕщё раз.",
			"3\n0:00:09,500 --> 0:00:11,000\nА &amp; Б",
			"4\n0:00:11,000 --> 0:00:12,000\nAfter",
		].join("\n \n");
		expect(srt("\uFEFF" + input.replace(/\n/g, "\r\n"))).toEqual([
			{ id: "p1", text: "Привет! Ещё раз.", start: 10, end: 11.05, firstWord: 1, lastWord: 1 },
			{ id: "p2", text: "А & Б", start: 17.5, end: 18, firstWord: 2, lastWord: 2 },
		]);
	});

	test("understands short WebVTT times, cue identifiers, comments and a clip at 2×", () => {
		const input = "WEBVTT test\n\nNOTE editor\nnot spoken\n\na\n00:01.000 --> 00:06.500\nHello\n\n00:06.500 --> 00:00:08.000\nHello";
		const rows = subtitlePhrases({ fileName: "EN.VTT", input, clip: clip({ rate: 2 }) });
		expect(rows.map(({ start, end, text }) => [start, end, text])).toEqual([
			[10, 12.25, "Hello"], [12.25, 13, "Hello"],
		]);
	});

	test("keeps the final turn of a two-column WebVTT at the minute boundary", () => {
		const input = [
			"\uFEFFWEBVTT\nKind: captions\nLanguage: ru",
			"STYLE\n::cue(.offer) { color: cyan; }",
			"REGION\nid:left\nwidth:45%",
			"first\n00:58.000 --> 00:59.999 region:left\n<v Анна>Срок\tсогласован.</v>",
			"last\n00:59.999 --> 01:02.000 position:75% size:45%\n<c.offer>Срок\n</c>\n<lang ru>согласован.</lang>",
		].join("\n\n").replace(/\n/g, "\r\n");
		const source = { ...clip(), startTime: ticks(0), trimStart: ticks(0), duration: ticks(62) };
		const rows = subtitlePhrases({ fileName: "talk.vtt", input, clip: source });
		expect(rows).toEqual([
			{ id: "p1", text: "Срок\tсогласован.", start: 58, end: 59.999, firstWord: 0, lastWord: 0 },
			{ id: "p2", text: "Срок согласован.", start: 59.999, end: 62, firstWord: 1, lastWord: 1 },
		]);
		const simultaneous = input.replace("00:59.999 -->", "00:58.000 -->");
		expect(() => subtitlePhrases({ fileName: "talk.vtt", input: simultaneous, clip: source })).toThrow("subtitle-overlap");
	});

	test("decodes escaped text after removing WebVTT voice and timing tags", () => {
		const input = "WEBVTT\n\n00:02.000 --> 00:04.000\n<v Leo>Read <00:03.000>&lt;c.red&gt;.</v>";
		const rows = subtitlePhrases({ fileName: "quote.vtt", input, clip: clip() });
		expect(rows.map(row => row.text)).toEqual(["Read <c.red>."]);
	});

	test("rejects missing separators, empty final cues and mapped clocks", () => {
		const cue = "00:02.000 --> 00:03.000\nStart";
		const last = "00:03.000 --> 00:04.000\nLast";
		for (const input of [
			"WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\n\n" + cue,
			"WEBVTT\n\n" + cue + "\n\nSTYLE\n::cue { color: red; }\n" + last,
			"WEBVTT\n\n" + cue + "\n\n" + last.replace("Last", "<v Leo><c.a></c></v>"),
			"WEBVTT\n\n" + cue + "\n\nREGION\nid:left\n" + last,
		]) {
			expect(() => subtitlePhrases({ fileName: "bad.vtt", input, clip: clip() })).toThrow("subtitle-invalid");
		}
	});

	test("inverts a speed ramp at the true midpoint", () => {
		const retime = { rate: 2.5, mode: "curve" as const, curve: { preset: "custom" as const, points: [{ x: 0, y: 4 }, { x: 1, y: 1 }] } };
		const source = 2 + getSourceTimeAtClipTime({ clipTime: 4, retime, duration: 8 });
		const input = "00:00:" + source.toFixed(3) + " --> 00:00:30.000\nMidpoint";
		const [row] = subtitlePhrases({ input, fileName: "curve.srt", clip: clip(retime) });
		expect(row.start).toBeCloseTo(14, 2);
		expect(row.end).toBe(18);
	});

	test("accepts imported voice tracks and rejects library audio", () => {
		const file = { fileName: "voice.srt", input: "00:00:03,000 --> 00:00:04,000\nSpeech" };
		const audio = { ...clip(), type: "audio" as const };
		const [row] = subtitlePhrases({ ...file, clip: { ...audio, sourceType: "upload" } });
		expect(row.start).toBe(11);
		expect(() => subtitlePhrases({ ...file, clip: { ...audio, sourceType: "library", sourceUrl: "music" } })).toThrow("subtitle-invalid");
	});

	test("rejects bad files instead of presenting a partial transcript", () => {
		const good = "00:00:03,000 --> 00:00:04,000\nok";
		for (const bad of [
			"", "broken", good + "\n\nbad", good + "\n" + good,
			"00:00:02,000 --> 00:00:01,000\nbackwards", "00:00:02,000 --> 00:00:60,000\nseconds",
			good + "\n\n00:00:02,000 --> 00:00:03,000\nunordered",
		]) expect(() => srt(bad)).toThrow("subtitle-invalid");
		for (const fileName of ["missing-header.vtt", "wrong.txt"]) {
			expect(() => subtitlePhrases({ input: good, fileName, clip: clip() })).toThrow("subtitle-invalid");
		}
		const input = "WEBVTT\n\nNOTE no separator\n00:03.000 --> 00:04.000\nlost\n\n00:05.000 --> 00:06.000\nok";
		expect(() => subtitlePhrases({ input, fileName: "broken.vtt", clip: clip() })).toThrow("subtitle-invalid");
	});

	test("distinguishes a one-millisecond overlap from a cue outside the trim", () => {
		const [a, b] = srt("00:00:02,000 --> 00:00:02,119\nA\n\n00:00:02,119 --> 00:00:03,000\nB");
		expect(a.end).toBe(b.start);
		expect(() => srt("00:00:02,000 --> 00:00:04,001\nA\n\n00:00:04,000 --> 00:00:05,000\nB")).toThrow("subtitle-overlap");
		expect(() => srt("00:00:00,000 --> 00:00:02,000\nA\n\n00:00:10,000 --> 00:00:15,000\nB")).toThrow("subtitle-outside");
	});
});
