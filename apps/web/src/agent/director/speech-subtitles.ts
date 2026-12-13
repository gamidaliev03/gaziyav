import { parseSrt } from "@/subtitles/srt";
import { isVttMetadata, vttCueText } from "@/subtitles/vtt";
import type { TimelineElement } from "@/timeline/types";
import { clipMapper } from "@/transcribe/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import type { SpeechPhrase } from "./speech-plan";

function invalid(): never {
	throw new Error("subtitle-invalid");
}

// parseSrt tolerates malformed clocks and missing block separators. For cuts,
// reject the entire file if a timestamp could have been mistaken for speech.
function sourceCues(fileName: string, input: string) {
	const vtt = /\.vtt$/i.test(fileName);
	if ((!vtt && !/\.srt$/i.test(fileName)) || input.includes("\0")) invalid();
	const blocks = input.replace(/\r\n?/g, "\n").trim().split(/\n(?:[ \t]*\n)+/);
	if (vtt) {
		const header = blocks.shift() ?? "";
		const [signature, ...fields] = header.split("\n");
		if (!/^WEBVTT(?:[ \t].*)?$/.test(signature) || header.includes("-->")) invalid();
		// Do not treat an external media clock (X-TIMESTAMP-MAP) as source time.
		if (fields.some(line => !/^(?:Kind|Language):[ \t]*\S/i.test(line))) invalid();
	}
	function stamp(value: string) {
		if (vtt) {
			const time = /^(?:(\d{2,3}):)?([0-5]\d:[0-5]\d\.\d{3})$/.exec(value);
			if (!time) invalid();
			return (time[1] ?? "00") + ":" + time[2];
		}
		if (!/^\d{1,3}:[0-5]\d:[0-5]\d[,.]\d{1,3}$/.test(value)) invalid();
		return value;
	}
	const cues: string[] = [];
	for (const block of blocks) {
		const lines = block.split("\n");
		if (vtt && isVttMetadata(lines[0])) {
			if (block.includes("-->")) invalid();
			continue;
		}
		const index = lines[0].includes("-->") ? 0 : 1;
		const times = lines[index]?.trim().match(/^(\S+?)\s*-->\s*(\S+)(?:\s+.*)?$/);
		if (!times || block.indexOf("-->") !== block.lastIndexOf("-->")) invalid();
		const timing = stamp(times[1]) + " --> " + stamp(times[2]);
		const body = lines.slice(index + 1).join("\n");
		cues.push(timing + "\n" + (vtt ? vttCueText(body) : body));
	}
	const { captions, skippedCueCount } = parseSrt({ input: cues.join("\n\n") });
	if (skippedCueCount || !captions.length || captions.length !== cues.length) invalid();
	return captions;
}

export function subtitlePhrases({ fileName, input, clip }: {
	fileName: string;
	input: string;
	clip: TimelineElement;
}): SpeechPhrase[] {
	if (clip.type !== "video" && !(clip.type === "audio" && clip.sourceType === "upload")) invalid();
	const { from, to, map } = clipMapper(clip);
	if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || from >= to) invalid();
	const cues = sourceCues(fileName, input);
	const phrases: SpeechPhrase[] = [];
	let previousEndMs = 0;
	for (const [i, cue] of cues.entries()) {
		if (i && cue.startTime < cues[i - 1].startTime) invalid();
		// Compare the file's integer milliseconds so touching cues stay adjacent.
		const startMs = Math.round(cue.startTime * 1000);
		const endMs = Math.round((cue.startTime + cue.duration) * 1000);
		if (startMs < previousEndMs) throw new Error("subtitle-overlap");
		previousEndMs = endMs;
		const start = Math.max(from, map(startMs / 1000));
		const end = Math.min(to, map(endMs / 1000));
		if (!Number.isFinite(start) || !Number.isFinite(end)) invalid();
		// A cue touching the trim can appear a fraction of a tick inside it after retiming.
		if (Math.round(end * TICKS_PER_SECOND) <= Math.round(start * TICKS_PER_SECOND)) continue;
		// A cue is one indivisible timed unit, even if the trim cuts through it.
		phrases.push({
			id: "p" + (phrases.length + 1), text: cue.text.replace(/\n/g, " "),
			start, end, firstWord: i, lastWord: i,
		});
	}
	if (!phrases.length) throw new Error("subtitle-outside");
	return phrases;
}
