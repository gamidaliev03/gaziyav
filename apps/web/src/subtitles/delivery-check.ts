import { parseSrt } from "./srt";

interface Issue {
	cue: number;
	atMs: number;
	kind: "overlap" | "outside" | "long" | "fast" | "invalid" | "duplicate";
	fixed: boolean;
}

interface Delivery {
	issues: Issue[];
	output: string | null;
	count: number;
	format: "srt" | "vtt";
}

// Match the speech importer's byte budget. Also bound tiny blocks and malformed markup.
const MAX_BYTES = 2_000_000;
const MAX_LINES = 100_000;
const MAX_CUES = 20_000;
const MAX_LINE_LENGTH = 2048;
const MAX_TAIL_MS = 250;
const MIN_REMAINING_MS = 500;

// Reading suggestions, independent of the project's creative caption style.
const LINE_CHARS = 42;
const CHARS_PER_SECOND = 20;
const VTT_MARKUP = /<\/?(?:c|v|lang|ruby|rt)(?=[. \t>])[^<>\n]*>|<\d{2,3}:[\d:.]+>/gi;

function tooLarge(text: string): boolean {
	// A UTF-16 code unit occupies at most three bytes in UTF-8.
	return text.length > MAX_BYTES ||
		(text.length > MAX_BYTES / 3 && new TextEncoder().encode(text).length > MAX_BYTES);
}

interface Cue {
	start: number;
	end: number;
	line: number;
	rawEnd: string;
	words: string;
	chars: number;
	long: boolean;
	positioned: boolean;
	timed: boolean;
}

// parseSrt accepts out-of-range minutes and seconds. Validate first and supply the
// optional hour in short WebVTT clocks. All numeric conversion stays in parseSrt.
function clock({ raw, vtt }: { raw: string; vtt: boolean }) {
	if (!vtt) return /^\d{1,3}:[0-5]\d:[0-5]\d[.,]\d{1,3}$/.test(raw) ? raw : null;
	const value = /^(?:(\d{2,3}):)?([0-5]\d:[0-5]\d\.\d{3})$/.exec(raw);
	return value ? (value[1] ?? "00") + ":" + value[2] : null;
}

function readCue({ block, first, vtt }: { block: string[]; first: number; vtt: boolean }): Cue | null {
	const index = block[0].includes("-->") ? 0 : 1;
	const timing = block[index]?.trim().match(/^(\S+?)([ \t]*-->[ \t]*)(\S+)(.*)$/);
	const start = timing && clock({ raw: timing[1], vtt });
	const end = timing && clock({ raw: timing[3], vtt });
	const body = block.slice(index + 1).join("\n");
	if (!timing || !start || !end || body.includes("-->") || timing[4].includes("-->") ||
		(vtt && !/^[ \t]+-->[ \t]+$/.test(timing[2]))) return null;
	// Remove WebVTT-specific markup only for reading metrics, before entity decoding.
	const visible = vtt
		? body.replace(VTT_MARKUP, "")
			.replace(/&lrm;/g, "\u200e").replace(/&rlm;/g, "\u200f")
			.trim().replace(/\n{2,}/g, "\n")
		: body;
	const [parsed] = parseSrt({ input: start + " --> " + end + "\n" + visible }).captions;
	if (!parsed) return null;

	// Ignore direction controls after decoding, so escaped text such as &amp;lrm; stays visible.
	const content = parsed.text.replace(/\p{Bidi_Control}/gu, "").trim().normalize("NFC");
	if (!content) return null;
	const lengths = content.split("\n").map((line) => Array.from(line.trim()).length).filter(Boolean);
	return {
		start: Math.round(parsed.startTime * 1000),
		end: Math.round((parsed.startTime + parsed.duration) * 1000),
		line: first + index * 2,
		rawEnd: timing[3],
		words: content.replace(/\s+/g, " "),
		chars: lengths.reduce((sum, length) => sum + length, 0),
		long: lengths.length > 2 || lengths.some((length) => length > LINE_CHARS),
		positioned: !!timing[4] || /<v[. \t>]|\{\\/i.test(body),
		timed: /<\d{2,3}:|\{\\/i.test(body),
	};
}

function endStamp({ ms, original }: { ms: number; original: string }): string {
	const parts = original.split(/[:.,]/);
	const pad = (n: number) => String(n).padStart(2, "0");
	const hours = parts.length === 4 ? String(Math.floor(ms / 3_600_000)).padStart(parts[0].length, "0") + ":" : "";
	const seconds = pad(Math.floor(ms / 1000) % 60);
	const fraction = String(ms % 1000).padStart(3, "0").replace(/0+$/, "").padEnd(parts[parts.length - 1].length, "0");
	return hours + pad(Math.floor(ms / 60_000) % 60) + ":" + seconds + (original.includes(",") ? "," : ".") + fraction;
}

/** One-based file order (0 for a file-level failure). Only a changed, safe copy has output. */
// eslint-disable-next-line opencut/prefer-object-params -- Public delivery API takes the file and optional film length.
export function checkDelivery(text: string, durationMs?: number): Delivery {
	const vtt = /^\s*WEBVTT(?:\s|$)/.test(text.slice(0, MAX_LINE_LENGTH));
	const format = vtt ? "vtt" : "srt";
	const issues: Issue[] = [];
	const invalid = (cue: number): Issue => ({ cue, atMs: 0, kind: "invalid", fixed: false });
	const rejected = (): Delivery => ({ issues: [invalid(0)], output: null, count: 0, format });
	if (tooLarge(text) || text.includes("\0")) return rejected();
	if (durationMs !== undefined && (!Number.isFinite(durationMs) || durationMs < 0)) return rejected();

	// Even entries are source lines. Keep every delimiter, identifier, tag, setting and comment verbatim.
	const lines = text.split(/(\r\n?|\n)/, MAX_LINES * 2 + 1);
	if (lines.length > MAX_LINES * 2) return rejected();
	const edits = new Map<Cue, number>();
	const mapped = vtt && /^[ \t]*X-TIMESTAMP-MAP[ \t]*=/im.test(text);
	let count = 0;
	let header = vtt;
	let previous: Cue | undefined;
	let furthest: Cue | undefined;
	const limit = durationMs === undefined ? Infinity : Math.floor(durationMs);

	for (let i = 0; i < lines.length; ) {
		if (!lines[i].trim()) {
			i += 2;
			continue;
		}
		const first = i;
		const block: string[] = [];
		while (i < lines.length && lines[i].trim()) {
			if (lines[i].length > MAX_LINE_LENGTH) return rejected();
			block.push(lines[i]);
			i += 2;
		}

		if (header || (vtt && /^(?:NOTE(?:[ \t]|$)|STYLE$|REGION$)/.test(block[0].trim()))) {
			// A missing blank line must not silently swallow a cue into a header or comment.
			if (block.some((line) => line.includes("-->"))) issues.push(invalid(0));
			header = false;
			continue;
		}

		if (++count > MAX_CUES) return rejected();
		const cue = readCue({ block, first, vtt });
		if (!cue) {
			issues.push(invalid(count));
			previous = undefined;
			continue;
		}

		const report = (kind: Issue["kind"]): Issue => {
			const issue = { cue: count, atMs: cue.start, kind, fixed: false };
			issues.push(issue);
			return issue;
		};
		if (cue.long) report("long");
		if (cue.chars * 1000 > (cue.end - cue.start) * CHARS_PER_SECOND) report("fast");
		const repeat = previous?.words === cue.words;
		if (repeat) report("duplicate");

		if (previous && cue.start < previous.start) report("invalid");
		else if (furthest && cue.start < furthest.end) {
			const overlap = report("overlap");
			// Separate voices and nested intervals may be simultaneous on purpose.
			if (furthest === previous && !repeat && !cue.positioned && !previous.positioned && previous.end < cue.end) {
				overlap.fixed = shorten({ cue: previous, until: cue.start, edits });
			}
		}
		if (cue.end > limit) {
			report("outside").fixed = shorten({ cue, until: limit, edits });
		}
		if (!furthest || cue.end > furthest.end) furthest = cue;
		previous = cue;
	}

	if (!count) return rejected();
	// A timestamp map uses a separate media clock. Do not guess its offset or emit partial repairs.
	const reportOnly = (): Delivery => {
		for (const issue of issues) issue.fixed = false;
		return { issues, output: null, count, format };
	};
	const unresolved = issues.some(({ kind, fixed }) =>
		!fixed && (kind === "invalid" || kind === "outside" || kind === "overlap"),
	);
	if (mapped || unresolved || !edits.size) return reportOnly();
	for (const [cue, ms] of edits) {
		const line = lines[cue.line];
		const offset = line.indexOf(cue.rawEnd, line.indexOf("-->") + 3);
		lines[cue.line] = line.slice(0, offset) + endStamp({ ms, original: cue.rawEnd }) + line.slice(offset + cue.rawEnd.length);
		if (lines[cue.line].length > MAX_LINE_LENGTH) return reportOnly();
	}
	const output = lines.join("");
	return tooLarge(output) ? reportOnly() : { issues, output, count, format };
}

// Only shave a small tail. Never move speech, drop a cue or create a speed warning.
function shorten({ cue, until, edits }: { cue: Cue; until: number; edits: Map<Cue, number> }): boolean {
	const remaining = until - cue.start;
	if (cue.timed || cue.end - until > MAX_TAIL_MS || remaining < MIN_REMAINING_MS) return false;
	if (cue.chars * 1000 > remaining * CHARS_PER_SECOND) return false;
	edits.set(cue, Math.min(until, edits.get(cue) ?? cue.end));
	return true;
}
