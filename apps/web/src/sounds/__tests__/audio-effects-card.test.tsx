import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The card is looked at as markup only. Nothing here replaces a module: a `mock.module` in bun:test stays for the
// whole process, and the stub of `@/media/audio` this file used to install left every later sound test without a mix
// («no sound» in media/__tests__/console-mix.test.ts, which then passed or failed by the order of the files).
// The real store behind `useAudioFxStatus` starts empty, which is all the card reads.
const { installOpenCutWasm } = await import("@/commands/__tests__/wasm-setup");
await installOpenCutWasm();

const { AUDIO_FX, fxHasBody } = await import("@/sounds/mix/fx");
const { FxCard } = await import("@/sounds/components/audio-effects");

const card = (id: string) => {
	const def = AUDIO_FX.find((f) => f.id === id);
	if (!def) throw new Error(`no ${id}`);
	return renderToStaticMarkup(
		React.createElement(FxCard, {
			def,
			params: {},
			write: () => {},
			preview: () => {},
			commit: () => {},
		}),
	);
};

describe("the audio effect cards", () => {
	test("a card with settings of its own opens them (its title is a control)", () => {
		expect(fxHasBody(AUDIO_FX.find((f) => f.id === "denoise")!)).toBe(true);
		expect(card("denoise")).toContain("aria-expanded");
	});

	test("the voice isolation has no settings: its title is a word, not a control that answers nothing", () => {
		expect(fxHasBody(AUDIO_FX.find((f) => f.id === "isolate")!)).toBe(false);
		const html = card("isolate");
		// the switch is there (the effect is on or off), but nothing opens: no button that does nothing
		expect(html).toContain("role=\"switch\"");
		expect(html).not.toContain("aria-expanded");
		// the label is a word, not the text of a button (the old card had one that opened nothing)
		expect(html).toContain("Isolate voice");
		expect(html).not.toMatch(/<button[^>]*>Isolate voice<\/button>/);
	});
});
