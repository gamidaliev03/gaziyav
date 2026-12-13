import { describe, expect, test } from "bun:test";
import { DEMO_STORAGE_PREFIX, demoName, scopedStorageKey } from "../flag";
import { TOOL_WINDOW_STORAGE_KEY } from "@/components/ui/tool-window-store";
import { MEDIA_CAPTIONS_STORAGE_KEY } from "@/subtitles/media-captions";
import { TOOL_DRAFTS_STORAGE_KEY, VOICE_RESULTS_STORAGE_KEY } from "@/generate/run";

describe("UX-08: browser demo storage isolation on a shared origin", () => {
	const BASE_KEYS = [
		"gaziyav.toolwindow",
		"gaziyav.media-captions",
		"gaziyav.voice-results",
		"gaziyav.tool-drafts",
		"gaziyav.prefs",
	] as const;

	test("preserves exact ordinary storage keys when not in demo mode and prefixes them in demo mode", () => {
		for (const key of BASE_KEYS) {
			expect(scopedStorageKey(key, false)).toBe(key);
			expect(scopedStorageKey(key, true)).toBe(`${DEMO_STORAGE_PREFIX}${key}`);
			// Idempotent: never double-prefixes
			expect(scopedStorageKey(`${DEMO_STORAGE_PREFIX}${key}`, true)).toBe(`${DEMO_STORAGE_PREFIX}${key}`);
		}
		expect(demoName("gaziyav.toolwindow")).toBe(TOOL_WINDOW_STORAGE_KEY);
		expect(demoName("gaziyav.media-captions")).toBe(MEDIA_CAPTIONS_STORAGE_KEY);
		expect(demoName("gaziyav.voice-results")).toBe(VOICE_RESULTS_STORAGE_KEY);
		expect(demoName("gaziyav.tool-drafts")).toBe(TOOL_DRAFTS_STORAGE_KEY);
	});

	test("simulated shared-origin storage keeps ordinary and demo builds completely isolated across reloads", () => {
		const originStorage = new Map<string, string>();
		const ordinarySeed: Record<string, string> = {
			"gaziyav.prefs": JSON.stringify({ state: { imageDurationSec: 7.5 }, version: 0 }),
			"gaziyav.media-captions": JSON.stringify({
				state: { byAsset: { m1: [{ text: "Ordinary caption", startTime: 0, duration: 1 }] }, done: {} },
				version: 0,
			}),
			"gaziyav.toolwindow": JSON.stringify({ state: { rects: { mixer: { x: 12, y: 50, w: 400, h: 300 } } }, version: 0 }),
			"gaziyav.voice-results": JSON.stringify({ state: { results: [{ id: "r1", kind: "voice", name: "Paid take" }] }, version: 0 }),
			"gaziyav.tool-drafts": JSON.stringify({ state: { values: { "p1:tts": "Secret draft" } }, version: 0 }),
		};
		for (const [k, v] of Object.entries(ordinarySeed)) originStorage.set(k, v);

		// Demo reads none of the ordinary values on startup
		for (const key of BASE_KEYS) {
			const demoKey = scopedStorageKey(key, true);
			expect(originStorage.get(demoKey)).toBeUndefined();
		}

		// Demo writes its own state under prefixed keys
		const demoCaptions = JSON.stringify({ state: { byAsset: {}, done: { clipDemo: true } }, version: 0 });
		const demoPrefs = JSON.stringify({ state: { imageDurationSec: 3 }, version: 0 });
		originStorage.set(scopedStorageKey("gaziyav.media-captions", true), demoCaptions);
		originStorage.set(scopedStorageKey("gaziyav.prefs", true), demoPrefs);

		// Demo changes survive a demo reload
		expect(originStorage.get(scopedStorageKey("gaziyav.media-captions", true))).toBe(demoCaptions);
		expect(originStorage.get(scopedStorageKey("gaziyav.prefs", true))).toBe(demoPrefs);

		// Every ordinary key remains byte-identical
		for (const [k, v] of Object.entries(ordinarySeed)) {
			expect(originStorage.get(scopedStorageKey(k, false))).toBe(v);
		}
	});
});
