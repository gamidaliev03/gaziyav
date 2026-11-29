// The presets that ship: made for a creator of short talking videos (a phone or a camera voice, a music bed under it,
// sometimes two voices). Every number is a setting of the registry (console/registry.ts); a key left out is at its
// default. Names and hints are English here and Russian in i18n/ru-1127-mixer.ts.
//
// Why these numbers:
//   · a voice is cut below 80–110 Hz (rumble, handling, wind), a little thinned at 250–300 Hz (the boxy room of a phone
//     or a small room), lifted at 3–3.5 kHz (the words through a phone speaker), its esses held (6.5 kHz);
//   · it is compressed 3–4 : 1 from about −20 dB with a 5–10 ms attack: even from word to word without pumping;
//   · a phone recording also gets a gentle expander (2 : 1, at most −15 dB) for the room between phrases and a softer
//     top (its hiss);
//   · the music bed is cut where the voice speaks (−3 dB at 2.5 kHz) and sits 12 dB down: under the voice, not in it;
//   · the master ends in a limiter at −1 dBTP — the ceiling of the platforms' loudness rules.
import type { MixPreset, StripPresetBody } from "./model";

const VOICE_EQ = {
	type: "eq",
	params: {
		"b1.on": 1, "b1.type": "highpass", "b1.freq": 85, "b1.slope": 24,
		"b2.on": 0,
		"b3.on": 1, "b3.type": "bell", "b3.freq": 300, "b3.gain": -2.5, "b3.q": 1,
		"b5.on": 1, "b5.type": "bell", "b5.freq": 3500, "b5.gain": 2, "b5.q": 0.9,
		"b7.on": 1, "b7.type": "highshelf", "b7.freq": 10000, "b7.gain": 1.5, "b7.q": 0.71,
	},
};
const VOICE_COMP = { type: "compressor", params: { threshold: -20, ratio: 3, knee: 6, attack: 8, release: 120, makeup: 3 } };
const DEESS = { type: "deesser", params: { freq: 6500, threshold: -28, range: 6 } };

const VOICE: StripPresetBody = { inserts: [VOICE_EQ, VOICE_COMP, DEESS] };

const PODCAST_VOICE: StripPresetBody = {
	inserts: [VOICE_EQ, { type: "compressor", params: { threshold: -22, ratio: 4, knee: 6, attack: 6, release: 100, makeup: 4 } }, DEESS],
};

const PHONE_RESCUE: StripPresetBody = {
	inserts: [
		{
			type: "eq",
			params: {
				"b1.on": 1, "b1.type": "highpass", "b1.freq": 110, "b1.slope": 24,
				"b2.on": 0,
				"b3.on": 1, "b3.type": "bell", "b3.freq": 250, "b3.gain": -4, "b3.q": 1.2,
				"b5.on": 1, "b5.type": "bell", "b5.freq": 3000, "b5.gain": 3, "b5.q": 1,
				"b7.on": 1, "b7.type": "highshelf", "b7.freq": 9000, "b7.gain": -3, "b7.q": 0.71,
			},
		},
		{ type: "gate", params: { threshold: -50, range: -15, ratio: 2, attack: 2, hold: 80, release: 200 } },
		{ type: "compressor", params: { threshold: -24, ratio: 3.5, knee: 6, attack: 5, release: 100, makeup: 4 } },
		{ type: "deesser", params: { freq: 6500, threshold: -30, range: 8 } },
	],
};

const MUSIC_BED: StripPresetBody = {
	inserts: [
		{
			type: "eq",
			params: {
				"b1.on": 1, "b1.type": "highpass", "b1.freq": 40, "b1.slope": 12,
				"b2.on": 0,
				"b3.on": 0,
				"b5.on": 1, "b5.type": "bell", "b5.freq": 2500, "b5.gain": -3, "b5.q": 0.8,
				"b7.on": 0,
			},
		},
		{ type: "compressor", params: { threshold: -18, ratio: 2, knee: 6, attack: 30, release: 250, makeup: 0 } },
	],
	sends: [],
	gainDb: -12,
};

const MASTER_LIMIT = [{ type: "limiter", params: { gain: 0, ceiling: -1, release: 60 } }];
const PODCAST_MASTER = [{ type: "compressor", params: { threshold: -14, ratio: 1.5, knee: 6, attack: 30, release: 200, makeup: 0 } }, ...MASTER_LIMIT];

export const BUILTIN_PRESETS: readonly MixPreset[] = Object.freeze([
	{ id: "builtin:strip-voice", name: "Voice clean-up", hint: "Low cut, less boom, clearer words, even level", kind: "strip", builtIn: true, strip: VOICE },
	{ id: "builtin:strip-phone", name: "Phone recording rescue", hint: "Less room and hiss, words brought forward", kind: "strip", builtIn: true, strip: PHONE_RESCUE },
	{ id: "builtin:strip-podcast", name: "Podcast voice", hint: "Close, even and present", kind: "strip", builtIn: true, strip: PODCAST_VOICE },
	{ id: "builtin:strip-music", name: "Music bed", hint: "Under the voice, out of its way", kind: "strip", builtIn: true, strip: MUSIC_BED },
	{ id: "builtin:console-voice", name: "Voice clean-up", hint: "The voice cleaned, peaks held", kind: "console", builtIn: true, console: { roles: { voice: VOICE }, master: MASTER_LIMIT } },
	{
		id: "builtin:console-voice-music",
		name: "Voice with music under it",
		hint: "The voice in front, the music under it",
		kind: "console",
		builtIn: true,
		console: { roles: { voice: VOICE, music: MUSIC_BED }, master: MASTER_LIMIT },
	},
	{
		id: "builtin:console-podcast",
		name: "Podcast, two voices",
		hint: "Two voices matched, music under them",
		kind: "console",
		builtIn: true,
		console: { voices: 2, roles: { voice: PODCAST_VOICE, music: MUSIC_BED }, master: PODCAST_MASTER },
	},
	{ id: "builtin:console-phone", name: "Phone recording rescue", hint: "A phone voice made clear, music under it", kind: "console", builtIn: true, console: { roles: { voice: PHONE_RESCUE, music: MUSIC_BED }, master: MASTER_LIMIT } },
] satisfies MixPreset[]);
