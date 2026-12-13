// Mono 24 kHz preserves the highest partial (6 kHz) and halves the PCM cost of a 48 kHz track.
const RATE = 24_000;

// The three arrivals (D, G, B) come back in reverse as the family settles down.
// Offsets follow the action in hundredths of a shot, independent of its length.
type Note = [at: number, midi: number, strength: number, voice?: "wood"];
const parts: Record<string, Note[]> = {
	gather: [
		[0, 43, 0.82], [2, 62, 0.76], [3, 59, 0.51], [16, 67, 0.78], [25, 71, 0.89],
		[26, 55, 0.44], [27, 59, 0.5], [49, 50, 0.64], [53, 69, 0.72], [55, 62, 0.39],
		[67, 55, 0.63], [75, 59, 0.65], [83, 67, 0.87, "wood"],
	],
	jump: [
		[0, 40, 0.74], [2, 59, 0.54], [3, 55, 0.44], [17, 55, 0.57], [24, 64, 0.85],
		[34, 67, 0.76], [49, 71, 0.79, "wood"], [50, 59, 0.49], [76, 48, 0.95],
		[77, 64, 0.76], [78, 67, 0.63], [93, 64, 0.5, "wood"],
	],
	race: [
		[0, 38, 0.89], [8, 57, 0.51], [17, 66, 0.76], [29, 69, 0.87],
		[34, 45, 0.75], [41, 72, 0.83], [50, 71, 0.66], [58, 69, 0.81],
		[59, 48, 0.59], [66, 66, 0.75], [74, 62, 0.94, "wood"],
		[82, 38, 0.74], [91, 57, 0.54],
	],
	hide: [
		[1, 40, 0.6], [3, 59, 0.51], [17, 55, 0.46], [28, 52, 0.29],
		// Leave room for the glance behind the flowerpot.
		[61, 67, 0.46, "wood"], [69, 71, 0.48, "wood"], [86, 50, 0.46], [89, 62, 0.6],
	],
	stack: [
		[0, 48, 0.78], [14, 55, 0.65], [26, 60, 0.72], [33, 64, 0.73],
		[47, 67, 0.81], [48, 52, 0.62], [61, 69, 0.67], [76, 72, 0.92, "wood"],
		[78, 43, 0.8], [79, 60, 0.52], [80, 64, 0.65],
	],
	dance: [
		[0, 38, 0.84], [3, 66, 0.8], [17, 57, 0.5], [18, 62, 0.54], [23, 69, 0.8],
		[34, 45, 0.85], [37, 72, 0.8, "wood"], [51, 66, 0.52], [52, 69, 0.7],
		[67, 38, 0.92], [70, 74, 0.72], [83, 72, 0.69], [91, 69, 0.61],
	],
	home: [
		[0, 43, 0.75], [1, 59, 0.44], [2, 71, 0.79], [17, 67, 0.66],
		[26, 62, 0.77], [27, 55, 0.54], [35, 50, 0.53], [43, 64, 0.49],
		[57, 43, 0.72], [58, 55, 0.46], [59, 59, 0.5], [60, 62, 0.57], [62, 67, 0.65], [75, 59, 0.34, "wood"],
	],
};

// A quiet inner line for longer shots. The pause in hide stays open.
const answers: Record<string, Note[]> = {
	gather: [[10, 55, 0.46], [36, 62, 0.56], [43, 59, 0.4], [91, 62, 0.44]],
	jump: [[9, 47, 0.47], [42, 55, 0.43], [59, 62, 0.49], [68, 59, 0.4], [86, 55, 0.47]],
	race: [[23, 50, 0.39], [53, 54, 0.42], [90, 54, 0.43]],
	stack: [[8, 52, 0.45], [21, 55, 0.42], [40, 60, 0.53], [54, 55, 0.5], [69, 64, 0.42], [90, 60, 0.45]],
	dance: [[10, 62, 0.47], [27, 54, 0.41], [44, 62, 0.53], [60, 57, 0.52], [76, 66, 0.4]],
	home: [[10, 62, 0.44], [22, 59, 0.42], [50, 59, 0.48], [70, 62, 0.38], [81, 55, 0.4]],
};

// A nylon string and a soft mallet on a wooden bar. Each mode has its own
// frequency ratio, amplitude and decay, so the attack is brighter than the tail.
const strings = [
	[1, 0.82, 1], [1.004, 0.19, 1.8], [2.001, 0.55, 1.2], [3.005, 0.38, 1.9],
	[4.01, 0.25, 3], [5.021, 0.15, 4], [6.04, -0.14, 4], [8.07, -0.17, 6], [10.13, -0.13, 10],
];
const wood = [[1, 0.89, 1], [2.84, 0.3, 2.3], [5.35, 0.16, 5], [10.15, 0.07, 10]];

function tone(midi: number, mallet: boolean): Float32Array {
	const hz = 440 * 2 ** ((midi - 69) / 12);
	const length = mallet ? 0.57 : midi < 52 ? 1.08 : 1.46;
	const samples = new Float32Array(Math.round(length * RATE));
	for (const [ratio, gain, decay] of mallet ? wood : strings) {
		const angle = (2 * Math.PI * hz * ratio) / RATE;
		const damp = Math.exp((-5 * decay) / samples.length);
		const a = 2 * damp * Math.cos(angle);
		const b = damp * damp;
		// Damped sinusoid by recurrence. No per-sample trig or random noise.
		let prev = 0;
		let value = gain * Math.sin(angle);
		const end = Math.ceil(samples.length * Math.min(1, 2 / decay));
		for (let i = 1; i < end; i++) {
			samples[i] += value;
			const next = a * value - b * prev;
			prev = value;
			value = next;
		}
	}
	// The soundboard carries the initial stroke, most clearly on the treble strings.
	if (!mallet) {
		const delay = Math.round(RATE / 195);
		for (let i = delay; i < samples.length; i++) samples[i] += 0.22 * samples[i - delay];
	}
	const attack = RATE * (mallet ? 0.002 : 0.0015);
	for (let i = 0; i < samples.length; i++) {
		samples[i] *= Math.min(1, i / attack, (samples.length - 1 - i) / (0.04 * RATE));
	}
	return samples;
}

export function episodeScore(scenes: readonly { action: string; seconds: number }[]): Uint8Array<ArrayBuffer> {
	let duration = 0;
	for (const { seconds } of scenes) {
		if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError("Invalid scene duration");
		duration += seconds;
	}
	const frames = Math.round(duration * RATE);
	if (frames * 2 > 0xffff_ffff - 36) throw new RangeError("Score exceeds the WAV size limit");
	const mix = new Float32Array(frames);
	const notes = new Map<string, Float32Array>();
	const turns = new Map<string, number>();
	let start = 0;
	for (const { action, seconds } of scenes) {
		if (!seconds) continue;
		const name = Object.hasOwn(parts, action) ? action : "gather";
		const part = seconds >= 3.4 && answers[name] ? parts[name].concat(answers[name]) : parts[name];
		const turn = turns.get(name) ?? 0;
		turns.set(name, turn + 1);
		for (const [at, midi, strength, voice] of part) {
			if (seconds < 1.5 && name !== "hide" && strength < 0.55) continue;
			// A second telling gets a lower answer from the parents.
			const pitch = turn % 2 === 1 && midi >= 64 ? midi - 12 : midi;
			const key = (voice ?? "string") + pitch;
			let note = notes.get(key);
			if (!note) {
				note = tone(pitch, voice === "wood");
				notes.set(key, note);
			}
			const offset = Math.round((start + (seconds * at) / 100) * RATE);
			const count = Math.min(note.length, frames - offset);
			for (let i = 0; i < count; i++) mix[offset + i] += strength * note[i];
		}
		start += seconds;
	}

	// Read the dry signal backwards so these quiet room reflections never feed back.
	const first = Math.round(0.031 * RATE);
	const second = Math.round(0.074 * RATE);
	const third = Math.round(0.127 * RATE);
	let peak = 0;
	for (let i = frames - 1; i >= 0; i--) {
		if (i >= first) mix[i] += 0.18 * mix[i - first];
		if (i >= second) mix[i] += 0.12 * mix[i - second];
		if (i >= third) mix[i] += 0.07 * mix[i - third];
		mix[i] *= Math.min(1, (frames - 1 - i) / (0.09 * RATE));
		peak = Math.max(peak, Math.abs(mix[i]));
	}

	const wave = new Uint8Array(44 + frames * 2);
	const view = new DataView(wave.buffer);
	const text = (at: number, s: string) => {
		for (let i = 0; i < s.length; i++) wave[at + i] = s.charCodeAt(i);
	};
	text(0, "RIFF");
	view.setUint32(4, wave.length - 8, true);
	text(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, RATE, true);
	view.setUint32(28, RATE * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, "data");
	view.setUint32(40, frames * 2, true);
	const scale = 32767 * Math.min(0.112, 0.45 / Math.max(1, peak));
	for (let i = 0; i < frames; i++) view.setInt16(44 + 2 * i, Math.round(mix[i] * scale), true);
	return wave;
}
