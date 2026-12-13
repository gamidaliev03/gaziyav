import type { Reading } from "@/web/local/tts-models";
import type { Role } from "./plan";

export type Take = { wav: Blob; role: Role; energy: string };
export const reading: Record<Role, Reading> = { dad: 1, mom: 0, kid: "bright" };
export const actor: Record<Role, number> = { dad: 0, mom: 1, kid: 2 };
const samples = 800;
const rate = 24_000 / samples;

// The only input is speechWav's PCM16. Persist 30 ASCII bytes per second
// so a seek or a worker render never needs the model or an AudioContext.
export async function takeFor(wav: Blob, role: Role): Promise<Take> {
	const pcm = new DataView(await wav.arrayBuffer(), 44);
	let energy = "";
	for (let start = 0; start < pcm.byteLength; start += samples * 2) {
		const end = Math.min(start + samples * 2, pcm.byteLength);
		let sum = 0;
		for (let i = start; i < end; i += 2) sum += pcm.getInt16(i, true) ** 2;
		const rms = Math.sqrt(sum / ((end - start) / 2)) / 32768;
		const level = Math.sqrt(Math.max(0, (rms - 0.008) / 0.21));
		energy += Math.min(15, Math.round(level * 15)).toString(16);
	}
	return { wav, role, energy };
}

export function mouthAt(energy: unknown, time: number) {
	if (typeof energy !== "string" || !energy.length || !Number.isFinite(time)) return undefined;
	const pos = time * rate;
	if (pos < 0 || pos >= energy.length) return 0;
	const i = Math.floor(pos);
	const level = (at: number) => (Number.parseInt(energy[at], 16) || 0) / 15;
	// Soften plosives over three samples without carrying an envelope across seeks.
	const smooth = (at: number) => (level(at - 1) + 2 * level(at) + level(at + 1)) / 4;
	return smooth(i) * (1 - (pos - i)) + smooth(i + 1) * (pos - i);
}

export function lineFile(index: number, line: string) {
	const safe = line.replace(/[^\p{L}\p{N}, _-]/gu, " ").replace(/\s+/g, " ").trim();
	const text = [...safe].slice(0, 40).join("").trimEnd() || "Voice";
	return `${String(index + 1).padStart(2, "0")} ${text}.wav`;
}
