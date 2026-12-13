import type { Draft } from "./edit";
import { planShots } from "./plan";

export type Narration = { line: string; wav: Blob; seconds: number }[];

// Only the last, explicitly labelled part of a brief is spoken. Words inside
// a line ("без музыки", "обратно") must not become editing instructions.
export function splitVoiceBrief(text: string) {
	const cue = /(?:^|[\s.,;!?])(?:озвучь(?: текст)?|закадровый (?:текст|голос)|диктор|voice[ -]?over|narration)\s*[:：]\s*/iu.exec(text);
	if (!cue) return { edit: text, script: null };
	const raw = text.slice(cue.index + cue[0].length).trim();
	const quoted = /^(?:«([^»]*)»|"([^"]*)"|“([^”]*)”)[.!]?$/u.exec(raw);
	return { edit: text.slice(0, cue.index).trim(), script: quoted ? quoted[1] ?? quoted[2] ?? quoted[3] : raw };
}

export function narrationLines(text: string) {
	const lines = text.trim().split(/\r?\n+|(?<=[.!?…])\s+/u).map(s => s.trim()).filter(Boolean);
	if (!lines.length || lines.length > 8) throw new Error("lines");
	if (lines.some(line => Array.from(line).length > 72)) throw new Error("length");
	return lines;
}

// speakLines returns mono, PCM16 at 24 kHz. Keep every take independently
// editable, and round only the start of the next caption to a video frame.
export function voiceTakes(lines: string[], wavs: Blob[]): Narration {
	if (lines.length !== wavs.length || !lines.length) throw new Error("audio");
	return lines.map((line, i) => {
		const wav = wavs[i];
		if (wav.type !== "audio/wav" || wav.size <= 44 || wav.size % 2) throw new Error("audio");
		return { line: line.replace(/[+\u0301]/gu, ""), wav, seconds: (wav.size - 44) / 48000 };
	});
}

export function narrationTiming(takes: Narration, fps: number) {
	let cursor = Math.max(1, Math.round(fps * 0.12));
	const gap = Math.max(1, Math.round(fps * 0.16));
	const cues = takes.map(take => {
		const start = cursor;
		const frames = Math.ceil(take.seconds * fps);
		cursor += frames + gap;
		return { ...take, start, frames };
	});
	return { cues, frames: cursor };
}

export function fitNarration(draft: Draft, takes: Narration): Draft {
	if (draft.intent.requestedSeconds != null) return draft;
	const { frames } = narrationTiming(takes, draft.fps);
	const intent = { ...draft.intent, seconds: frames / draft.fps };
	return { ...draft, intent, plan: planShots(draft.sources, intent, draft.fps, draft.beats) };
}
