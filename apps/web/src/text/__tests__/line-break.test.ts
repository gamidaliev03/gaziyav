import { describe, expect, test } from "bun:test";
import { applyTextTransform, wrapParagraph } from "../line-break";

const glyphs = new Intl.Segmenter("ru", { granularity: "grapheme" });
const measure = (text: string) => Array.from(glyphs.segment(text)).length;
const wrap = (text: string, maxWidth: number) => wrapParagraph({ text, maxWidth, measure });

describe("explicit non-breaking spaces in live text", () => {
	test("balancing keeps a Russian date and the original space together", () => {
		for (const space of ["\u00a0", "\u202f"]) {
			const date = `12${space}июня`;
			expect(wrap(`Встреча ${date} в Москве`, 15)).toEqual([`Встреча ${date}`, "в Москве"]);
			expect(wrap(date, 6)).toEqual([date]); // auto-fit needs the full width
		}
	});

	test("initials, case conversion and an emoji sequence survive the wrap", () => {
		const text = applyTextTransform({ text: "Ведущая М.\u00a0Фёдорова 👩🏽‍💻", transform: "uppercase" });
		expect(wrap(text, 13)).toEqual(["ВЕДУЩАЯ", "М.\u00a0ФЁДОРОВА 👩🏽‍💻"]);
	});

	test("language rules still apply at the edges of an unbreakable phrase", () => {
		expect(wrap("Мама\u00a0и папа дома", 11)).toEqual(["Мама\u00a0и папа", "дома"]);
		expect(wrap("Задержимся ли\u202fмы ещё", 16)).toEqual(["Задержимся ли\u202fмы", "ещё"]);
		expect(wrap("Meet on June\u202f12 in Madrid", 15)).toEqual(["Meet on June\u202f12", "in Madrid"]);
		expect(wrap("Встреча  12\tиюня в Москве", 15)).toEqual(["Встреча 12", "июня в Москве"]);
	});
});
