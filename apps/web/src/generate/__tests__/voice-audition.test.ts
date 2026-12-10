import { afterEach, describe, expect, test } from "bun:test";
import { setLanguage } from "@/i18n";
import {
	auditionVoice,
	formatVoiceAuditionLabel,
	getPlayingVoiceId,
	needsSampleCreation,
	stopSample,
	type VoiceCard,
} from "../components/voice-picker";
import { useKeptSamples } from "../voice-samples";

interface FakeAudio {
	src: string;
	played: number;
	paused: number;
	onended: (() => void) | null;
	onerror: (() => void) | null;
	play: () => Promise<void>;
	pause: () => void;
	removeAttribute: (name: string) => void;
	load: () => void;
}

function makeFakeAudioFactory() {
	const created: FakeAudio[] = [];
	const createAudio = (src: string): HTMLAudioElement => {
		const a: FakeAudio = {
			src,
			played: 0,
			paused: 0,
			onended: null,
			onerror: null,
			play: () => {
				a.played += 1;
				return Promise.resolve();
			},
			pause: () => {
				a.paused += 1;
			},
			removeAttribute: (name) => {
				if (name === "src") a.src = "";
			},
			load: () => {},
		};
		created.push(a);
		return a as unknown as HTMLAudioElement;
	};
	return { created, createAudio };
}

const VOICE_A: VoiceCard = {
	id: "voice-a",
	name: "Alpha",
	sample: "/api/voice-sample/a",
	groups: ["female"],
};

const VOICE_B_MISSING: VoiceCard = {
	id: "voice-b",
	name: "Bravo",
	sample: null,
	make: { model: "ws-minimax" },
	groups: ["male"],
};

const VOICE_C: VoiceCard = {
	id: "voice-c",
	name: "Charlie",
	sample: "/api/voice-sample/c",
	groups: ["male"],
};

afterEach(() => {
	stopSample();
	setLanguage("en");
	useKeptSamples.setState({ ids: new Set(), making: new Set(), loaded: false });
});

describe("UX-07: voice auditions independent of committed selection", () => {
	test("auditioning B leaves A selected, Stop silences B, and a late B response never interrupts C", async () => {
		const selected = { current: VOICE_A.id };
		const { created, createAudio } = makeFakeAudioFactory();
		let timelinePaused = 0;
		const pauseTimeline = () => {
			timelinePaused += 1;
		};

		// Deferred sample creation for B
		let resolveB!: (url: string) => void;
		let makeCalls = 0;
		const fakeMakeSample = () => {
			makeCalls += 1;
			return new Promise<string>((resolve) => {
				resolveB = resolve;
			});
		};

		// Highlighting / passive check without allowCreate never creates a sample
		expect(needsSampleCreation(VOICE_B_MISSING)).toBe(true);
		const passive = await auditionVoice(VOICE_B_MISSING, {
			allowCreate: false,
			deps: { createAudio, makeSample: fakeMakeSample, pauseTimeline },
		});
		expect(passive).toBe(false);
		expect(makeCalls).toBe(0);
		expect(created).toHaveLength(0);
		expect(selected.current).toBe(VOICE_A.id);

		// Explicit audition of B starts sample creation
		const bPromise = auditionVoice(VOICE_B_MISSING, {
			allowCreate: true,
			deps: { createAudio, makeSample: fakeMakeSample, pauseTimeline },
		});
		expect(makeCalls).toBe(1);
		expect(selected.current).toBe(VOICE_A.id);

		// Stop B and start C before B finishes
		stopSample();
		const cStarted = await auditionVoice(VOICE_C, {
			allowCreate: false,
			deps: { createAudio, makeSample: fakeMakeSample, pauseTimeline },
		});
		expect(cStarted).toBe(true);
		expect(getPlayingVoiceId()).toBe(VOICE_C.id);
		expect(created).toHaveLength(1);
		expect(created[0].src).toBe("/api/voice-sample/c");
		expect(created[0].played).toBe(1);
		expect(timelinePaused).toBe(1);

		// Now resolve B late -> must NOT interrupt C or start B!
		resolveB("/api/voice-sample/made-b");
		const bResult = await bPromise;
		expect(bResult).toBe(false);
		expect(getPlayingVoiceId()).toBe(VOICE_C.id);
		expect(created).toHaveLength(1);
		expect(created[0].paused).toBe(0);
		expect(selected.current).toBe(VOICE_A.id);

		// Stop immediately silences C
		stopSample();
		expect(getPlayingVoiceId()).toBeNull();
		expect(created[0].paused).toBe(1);
		expect(selected.current).toBe(VOICE_A.id);
	});

	test("toggling audition on the currently playing voice stops it immediately", async () => {
		const { created, createAudio } = makeFakeAudioFactory();
		await auditionVoice(VOICE_C, { allowCreate: false, deps: { createAudio, pauseTimeline: () => {} } });
		expect(getPlayingVoiceId()).toBe(VOICE_C.id);

		const second = await auditionVoice(VOICE_C, { allowCreate: false, deps: { createAudio, pauseTimeline: () => {} } });
		expect(second).toBe(false);
		expect(getPlayingVoiceId()).toBeNull();
		expect(created[0].paused).toBe(1);
	});

	test("Listen, Stop, and Create labels include the voice name in English and Russian", () => {
		expect(
			formatVoiceAuditionLabel({ card: VOICE_C, playing: false, making: false, kept: true, lang: "en" }),
		).toBe("Listen to Charlie");
		expect(
			formatVoiceAuditionLabel({ card: VOICE_C, playing: true, making: false, kept: true, lang: "en" }),
		).toBe("Stop Charlie");
		expect(
			formatVoiceAuditionLabel({ card: VOICE_B_MISSING, playing: false, making: false, kept: false, lang: "en" }),
		).toBe("Create and listen to Bravo");

		setLanguage("ru");
		expect(
			formatVoiceAuditionLabel({ card: VOICE_C, playing: false, making: false, kept: true, lang: "ru" }),
		).toBe("Прослушать Charlie");
		expect(
			formatVoiceAuditionLabel({ card: VOICE_C, playing: true, making: false, kept: true, lang: "ru" }),
		).toBe("Остановить Charlie");
		expect(
			formatVoiceAuditionLabel({ card: VOICE_B_MISSING, playing: false, making: false, kept: false, lang: "ru" }),
		).toBe("Создать и прослушать Bravo");
	});
});
