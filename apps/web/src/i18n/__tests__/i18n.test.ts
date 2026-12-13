import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { setLanguage, t, useLang } from "@/i18n";
import { translateText } from "@/i18n/lookup";
import { RU } from "@/i18n/ru";

afterEach(() => {
	setLanguage("en");
});

describe("i18n", () => {
	test("English is the source text; Russian comes from the dictionary, a missing line falls back to English", () => {
		setLanguage("en");
		expect(t("Projects")).toBe("Projects");
		setLanguage("ru");
		expect(useLang.getState().lang).toBe("ru");
		expect(t("Projects")).toBe(RU.Projects);
		expect(t("A string nobody translated")).toBe("A string nobody translated");
		setLanguage("en");
	});

	test("values in braces are filled in both languages", () => {
		setLanguage("en");
		expect(t("{n} clips", { n: 3 })).toBe("3 clips");
		expect(t("{missing} stays", {})).toBe("{missing} stays");
	});

	test("UIST-111-06: Lipsync connect prompt & dynamic preflight messages translate cleanly in RU without translating brand names", () => {
		setLanguage("ru");

		// Structured template + raw backend string (with or without vars) + DOM translator all preserve Modal / WaveSpeed brand names
		for (const api of ["Modal", "WaveSpeed"] as const) {
			const raw = `Connect ${api} in Settings → Services`;
			const expected = `Подключите ${api} в Настройки → Сервисы`;
			expect(t("Connect {api} in Settings → Services", { api })).toBe(expected);
			expect(t(raw)).toBe(expected);
			expect(t(raw, { api })).toBe(expected);
			expect(t(raw, { api: "Modal" })).toBe(expected);
			expect(translateText(raw)).toBe(expected);
			expect(t(`${raw}.`)).toBe(`${expected}.`);
		}

		// Positive controls remain intact
		expect(t("Close")).toBe("Закрыть");
		expect(t("Connect Modal in Settings → Services first.")).toBe("Сначала подключите Modal в «Настройки → Сервисы».");

		// Other dynamic preflight blocking/warning templates translate cleanly
		expect(
			t("{model} takes 720p or 1080p video — this clip is {b}p. Pick another model", { model: "Kling", b: "480" }),
		).toBe("Kling берёт видео 720p или 1080p — этот клип 480p. Выберите другую модель");
		expect(
			t("Couldn't plan the pieces ({reason}) — the whole piece will be sent", { reason: "timeout" }),
		).toBe("Не удалось разбить на фрагменты (timeout) — будет отправлен весь клип");

		// EN mode returns exact English
		setLanguage("en");
		expect(t("Connect {api} in Settings → Services", { api: "Modal" })).toBe("Connect Modal in Settings → Services");
		expect(t("Connect Modal in Settings → Services")).toBe("Connect Modal in Settings → Services");
		expect(translateText("Connect WaveSpeed in Settings → Services")).toBeNull();

		// Lipsync view consumes structured blockingI18n and pads the scrollable form body above the sticky footer
		const lipsyncSrc = fs.readFileSync(path.resolve(import.meta.dir, "../../studio/components/lipsync-view.tsx"), "utf8");
		expect(lipsyncSrc).toContain("pf.blockingI18n");
		expect(lipsyncSrc).toContain("pb-3");
		expect(lipsyncSrc).toContain("data-lipsync-form-scroll-pad");
	});
});
