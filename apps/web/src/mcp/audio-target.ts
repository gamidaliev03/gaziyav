import type { TimelineElement } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";

const musicWords = /(?<![\p{L}\p{N}])(?:(?:music|song|soundtrack|bgm|instrumental)(?![\p{L}\p{N}])|музык|минусовк|инструментал|саундтрек)/iu;
const voiceWords = /(?<![\p{L}\p{N}])(?:(?:voice(?:over)?|vocals?|narration|dialog(?:ue)?)(?![\p{L}\p{N}])|голос|вокал|озвуч|диктор|речь|диалог)/iu;

export function requestedAudioRole(value: string): "music" | "voice" | null {
	const music = musicWords.test(value);
	const voice = voiceWords.test(value);
	return music === voice ? null : music ? "music" : "voice";
}

interface AudioTarget {
	element: TimelineElement;
	stem?: "music" | "voice";
}

/** A vague audio reference must never guess between clips that could contain different sound. */
export function resolveAudioTarget(word: string, role: "music" | "voice", time: number | null, candidates: AudioTarget[]): string {
	const matches = candidates.filter(({ element, stem }) => {
		if (time !== null && (element.startTime > time * TICKS_PER_SECOND || element.startTime + element.duration <= time * TICKS_PER_SECOND)) return false;
		if (element.params.voiceRole === "yes") return role === "voice";
		if (element.params.voiceRole === "no" && role === "voice") return false;
		if (stem) return stem === role;
		if (element.params.duckUnderVoice === true) return role === "music";
		return requestedAudioRole(element.name) === role;
	});
	if (matches.length === 1) return matches[0].element.id;
	if (matches.length === 0) throw new Error(`"${word}": no ${role} clip${time === null ? "" : ` at ${time} s`}. Use the specific clip id from get_project or select it in the editor.`);
	const hits = matches.slice(0, 5).map(({ element }) => `${element.id.slice(0, 8)} (${element.name})`).join(", ");
	throw new Error(`"${word}": ${matches.length} ${role} clips match. Use a specific clip id: ${hits}.`);
}
