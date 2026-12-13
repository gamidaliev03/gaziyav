import { describe, expect, test } from "bun:test";
import { checkDelivery } from "../delivery-check";
import { parseSrt } from "../srt";

const first = "1\n00:00:00,000 --> 00:00:02,001\n<i>Закат</i>";
const second = "2\n00:00:02,000 --> 00:00:03,100\nТихая вода";
const pair = [first, second].join("\n\n");

describe("delivery copy", () => {
	test("trims one millisecond at the cut and a tail beyond the film, exactly once", () => {
		const result = checkDelivery(pair, 3000);
		expect(result).toEqual({
			count: 2, format: "srt",
			issues: [
				{ cue: 2, atMs: 2000, kind: "overlap", fixed: true },
				{ cue: 2, atMs: 2000, kind: "outside", fixed: true },
			],
			output: pair.replace("02,001", "02,000").replace("03,100", "03,000"),
		});
		const copy = result.output ?? "";
		expect(checkDelivery(copy, 3000)).toEqual({ issues: [], output: null, count: 2, format: "srt" });
		expect(parseSrt({ input: copy }).captions).toEqual([
			{ text: "Закат", startTime: 0, duration: 2 },
			{ text: "Тихая вода", startTime: 2, duration: 1 },
		]);
	});

	test("keeps BOM, mixed newlines, whitespace, IDs, style, escapings and coordinates byte for byte", () => {
		const raw = '\uFEFF13\r\n  0:00:00.0\t-->\t0:00:02.1  X1:1 X2:5 Y1:3 Y2:7  \r\n<font color="red">A &amp; B</font>\r\n<i>Вода</i>  \r\n';
		expect(checkDelivery(raw, 2019.9).output).toBe(raw.replace("02.1", "02.019"));
		const mixed = "\uFEFF" + pair.replace("\n\n", "\r\n \t\r") + "\n";
		expect(checkDelivery(mixed).output).toBe(mixed.replace("02,001", "02,000"));
	});

	test("WebVTT retains its metadata, settings and original clock widths", () => {
		const raw = [
			"\uFEFFWEBVTT captions\nKind: captions\nLanguage: ru",
			"NOTE source\nCamera A", "STYLE\n::cue { color: red; }", "REGION\nid:top",
			"weather\n00:00.000 --> 00:01.150\n<c.red>Дождь</c>",
			"NOTE same camera",
			"shore\n00:00:01.000 --> 00:00:03.100\nВода",
			"cut\n00:04.000 --> 00:06.150 line:20% align:start\n<v Маша><lang ru>Тише!</lang></v>",
		].join("\n\n");
		const result = checkDelivery(raw, 6000);
		expect(result.format).toBe("vtt");
		expect(result.count).toBe(3);
		expect(result.issues.map((issue) => issue.kind)).toEqual(["overlap", "outside"]);
		expect(result.output).toBe(raw.replace("01.150", "01.000").replace("06.150", "06.000"));
		expect(checkDelivery(result.output ?? "", 6000).issues).toEqual([]);
	});

	test("adjacent clocks stay adjacent, even at the fractional rounding boundary", () => {
		const raw = "00:00:02,000 --> 00:00:02,119\nA\n\n00:00:02,119 --> 00:00:03,000\nB";
		expect(checkDelivery(raw, 3000)).toEqual({ count: 2, format: "srt", issues: [], output: null });
	});

	test("short SRT fractions and hour rollovers do not lose precision", () => {
		expect(checkDelivery("0:59:58,1-->1:00:00,2\nА", 3_599_999).output).toBe("0:59:58,1-->0:59:59,999\nА");
		expect(checkDelivery("WEBVTT\n\n59:58.000 --> 01:00:00.123\nА", 3_600_000).output)
			.toBe("WEBVTT\n\n59:58.000 --> 01:00:00.000\nА");
	});
});

describe("reading suggestions never edit the words", () => {
	test("up to 42 characters per line, two lines and 20 characters per second are inclusive", () => {
		const raw = (body: string) => "00:00:00,000 --> 00:00:04,200\n" + body;
		const line = "😀".repeat(42);
		expect(checkDelivery(raw(line + "\n" + line)).issues).toEqual([]);
		expect(checkDelivery(raw(line + "!")).issues.map((i) => i.kind)).toEqual(["long"]);
		expect(checkDelivery(raw("Да\nНет\nДа")).issues.map((i) => i.kind)).toEqual(["long"]);
		const both = checkDelivery(raw("ж".repeat(85)));
		expect(both.issues.map((i) => i.kind)).toEqual(["long", "fast"]);
		expect(both.issues.every((i) => !i.fixed)).toBe(true);
		expect(both.output).toBeNull();
	});

	test("visible text excludes tags, speaker names and encoded entity syntax", () => {
		const raw = "WEBVTT\n\n00:00.000 --> 00:01.000\n<v Someone><c.highlight><i>" + "Р".repeat(19) + "&amp;</i></c></v>";
		expect(checkDelivery(raw).issues).toEqual([]);
		expect(checkDelivery(raw.replace("&amp;", "&amp;!")).issues[0]?.kind).toBe("fast");
	});

	test("a WebVTT line made only of closing tags does not swallow later words", () => {
		const raw = "WEBVTT\n\n00:00.000 --> 00:01.000\n<c.a>12345\n</c>\n<c.b>1234567890123456</c>";
		expect(checkDelivery(raw).issues.map((issue) => issue.kind)).toEqual(["fast"]);
		expect(checkDelivery(raw.replace("<c.a>", "<c.a>\n")).issues.map((issue) => issue.kind)).toEqual(["fast"]);
	});

	test("direction marks do not hide an overlapping repeat or allow its automatic trim", () => {
		const srt = pair.replace("Закат", "\u200eЗакат").replace("Тихая вода", "&#x200f;Закат");
		const vtt = [
			"\uFEFFWEBVTT", "a\n00:00.000 --> 00:02.001\n<c.sky>&lrm;Да</c>",
			"NOTE Camera B", "b\n00:02.000 --> 00:04.000\n<i>Да</i>",
		].join("\r\n\r\n");
		for (const raw of [srt, vtt]) {
			const result = checkDelivery(raw);
			expect(result.issues).toEqual([
				{ cue: 2, atMs: 2000, kind: "duplicate", fixed: false },
				{ cue: 2, atMs: 2000, kind: "overlap", fixed: false },
			]);
			expect(result.output).toBeNull();
		}
	});

	test("direction marks survive a safe trim at 20 visible characters per second", () => {
		const raw = "\uFEFFWEBVTT\r\n\r\ncut\r\n00:00.000 --> 00:01.001 align:start\r\n<c.a>&rlm;" + "Я".repeat(20) + "</c>\r\n";
		const result = checkDelivery(raw, 1000);
		expect(result.issues).toEqual([{ cue: 1, atMs: 0, kind: "outside", fixed: true }]);
		expect(result.output).toBe(raw.replace("01.001", "01.000"));
		expect(checkDelivery(raw.replace("&rlm;", "&amp;rlm;")).issues[0]?.kind).toBe("fast");
		expect(checkDelivery(first.replace("Закат", "\u200e")).issues[0]?.kind).toBe("invalid");
	});

	test("flag repeated visible text only on adjacent cues, never delete a repetition", () => {
		const raw = [
			"10\n00:00:00,100 --> 00:00:02,000\n<i>А &amp; Б</i>",
			"50\n00:00:02,000 --> 00:00:04,000\nА &\nБ",
			"90\n00:00:04,000 --> 00:00:05,000\nВ",
			"91\n00:00:06,000 --> 00:00:08,000\nА & Б",
		].join("\n\n");
		const result = checkDelivery(raw);
		expect(result.issues).toEqual([{ kind: "duplicate", cue: 2, atMs: 2000, fixed: false }]);
		expect(result.output).toBeNull();
	});
});

describe("leave doubtful files alone", () => {
	test("a bad block invalidates all edits while later problems remain visible", () => {
		const broken = pair + "\n\n3\n00:99:01,000 --> 00:00:08,000\nВетер\n\n4\n00:00:10,000 --> 00:00:12,000\nНочь";
		const result = checkDelivery(broken, 4000);
		expect(result.issues.map((i) => [i.cue, i.kind, i.fixed])).toEqual([
			[2, "overlap", false], [3, "invalid", false], [4, "outside", false],
		]);
		expect(result.output).toBeNull();
	});

	test("malformed clocks, backwards order, empty cues and missing separators", () => {
		for (const raw of [
			"", "not subtitles", "WEBVTT\n\nNOTE empty", "WEBVTT\n\nNOTE\n00:01.000 --> 00:02.000\nX",
			pair.replace("\n\n", "\n"), pair.replace("-->", "->"), pair.replace("00,000", "60,000"),
			first.replace("02,001", "00,000"), second.replace("03,100", "01,100"), second + "\n\n" + first,
			"00:00:00.000 --> 00:00:01.000\n<i></i>", first + "\0", "WEBVTT\n\n00:00,000 --> 00:01.000\nA",
			"WEBVTT\n\n00:00.000-->00:01.000\nA", "WEBVTT\n\n00:60.000 --> 01:01.000\nA",
		]) {
			const result = checkDelivery(raw);
			expect(result.issues.some((i) => i.kind === "invalid")).toBe(true);
			expect(result.output).toBeNull();
		}
	});

	test("the longest open cue still overlaps a third nested cue", () => {
		const raw = "00:00:00,000 --> 00:00:08,000\nA\n\n" + second + "\n\n00:00:05,000 --> 00:00:07,000\nB";
		const result = checkDelivery(raw);
		expect(result.issues.map((i) => [i.cue, i.kind])).toEqual([[2, "overlap"], [3, "overlap"]]);
		expect(result.output).toBeNull();
	});

	test("timed effects, speaker positions, repeats and substantial overlaps are preserved", () => {
		for (const raw of [
			pair.replace("02,001", "02,251"), pair.replace("02,001", "02,001 X1:3"),
			pair.replace("Тихая вода", "Закат"), pair.replace("Закат", "{\\an8}Закат"),
			"WEBVTT\n\n00:00.000 --> 00:02.100\n<v A>А\n\n00:02.000 --> 00:03.000\n<v B>Б",
		]) {
			const result = checkDelivery(raw);
			expect(result.issues.some((i) => i.kind === "overlap" && !i.fixed)).toBe(true);
			expect(result.output).toBeNull();
		}
		const karaoke = "WEBVTT\n\n00:00.000 --> 00:02.100\nДо <00:02.050>ре";
		expect(checkDelivery(karaoke, 2000).output).toBeNull();
		const mapped = "WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\n\n00:00.000 --> 00:02.100\nА";
		expect(checkDelivery(mapped, 2000).output).toBeNull();
	});

	test("never hide a whole cue, reduce it below half a second or introduce a speed warning", () => {
		for (const duration of [0, 2000, 2849]) {
			expect(checkDelivery(second, duration).issues).toEqual([{ cue: 1, atMs: 2000, kind: "outside", fixed: false }]);
		}
		const short = "00:00:00,000 --> 00:00:00,600\nДа";
		expect(checkDelivery(short, 499).output).toBeNull();
		expect(checkDelivery(short, 500).output).toBe(short.replace("600", "500"));
		const wouldRush = second.replace("Тихая вода", "а".repeat(21));
		expect(checkDelivery(wouldRush, 3000).output).toBeNull();
		expect(checkDelivery(wouldRush).issues).toEqual([]);
		for (const duration of [-1, NaN, Infinity]) expect(checkDelivery(first, duration).issues[0]?.kind).toBe("invalid");
	});

	test("bound file bytes, physical lines, line length and cue count without partial output", () => {
		for (const raw of ["я".repeat(1_000_001), "X".repeat(2_000_001), "\n".repeat(100_002),
			first + "A".repeat(2048), (first + "\n\n").repeat(20_001)]) {
			expect(checkDelivery(raw)).toEqual({
				count: 0, format: "srt", output: null, issues: [{ cue: 0, atMs: 0, kind: "invalid", fixed: false }],
			});
		}
	});
});
