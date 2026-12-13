import { expect, test } from "bun:test";
import { checkDelivery } from "../delivery-check";

test("a mixed batch keeps each file's cues, markup and line endings through multiple trims", () => {
	let seed = 15012;
	const draw = (limit: number) => {
		seed = (seed * 16807) % 2147483647;
		return seed % limit;
	};
	const map = "X-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000";
	const files = Array.from({ length: 24 }, (_, file) => {
		const variant = ["srt", "note", "mapped", "plain"][file % 4];
		const format: "srt" | "vtt" = variant === "srt" ? "srt" : "vtt";
		const ending = ["\n", "\r\n", null][file % 3];
		let input = draw(2) ? "\uFEFF" : "";
		let copy = input;
		const line = (raw: string, expected = raw) => {
			const eol = ending ?? (draw(2) ? "\n" : "\r\n");
			input += raw + eol;
			copy += expected + eol;
		};
		if (format === "vtt") {
			line("WEBVTT");
			if (variant === "mapped") line(map);
			line("");
		}

		const count = 3 + draw(4);
		const issues: ReturnType<typeof checkDelivery>["issues"] = [];
		const stamp = (index: number, tail = 0) => {
			const seconds = String(index * 2).padStart(2, "0");
			return (format === "vtt" ? "00:" + seconds + "." : "00:00:" + seconds + ",") + String(tail).padStart(3, "0");
		};
		for (let i = 0; i < count; i++) {
			if (i === 1 && variant === "note") {
				line("NOTE Original sync");
				line(map);
				line("");
			}
			const tail = i + 1 < count ? 1 + draw(250) : 0;
			if (tail) issues.push({ cue: i + 2, atMs: (i + 1) * 2000, kind: "overlap", fixed: variant !== "mapped" });
			if (draw(2)) line(format === "vtt" ? "cut-" + i : String(i + 1));
			const prefix = stamp(i) + (draw(2) ? " --> " : "\t-->\t");
			const end = stamp(i + 1, tail);
			line(prefix + end, prefix + stamp(i + 1));
			line("<i>Дубль " + file + " &amp; " + i + "</i>");
			// A matching timestamp in the payload must survive the timing edit.
			line(format === "vtt" ? "<c.time>" + end + "</c>" : "<b>" + end + "</b>");
			if (i + 1 < count) line("");
		}
		return { input, expected: { format, count, issues, output: variant === "mapped" ? null : copy } };
	});

	// The batch worker checks files in order without a shared video duration.
	const reports = files.map(({ input }) => checkDelivery(input));
	for (const [file, report] of reports.entries()) {
		expect(report).toEqual(files[file].expected);
		if (report.output) {
			expect(checkDelivery(report.output)).toEqual({ format: report.format, count: report.count, issues: [], output: null });
		}
	}
});
