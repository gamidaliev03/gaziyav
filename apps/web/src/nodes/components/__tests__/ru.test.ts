import { describe, expect, test } from "bun:test";
import { ru } from "@/i18n/ru";
import { RU_1127_CANVAS, RU_1127_CANVAS_PATTERNS } from "@/i18n/ru-1127-canvas";
import { KIND_NAME, MODE_LABEL } from "../kinds";

describe("the canvas in Russian", () => {
	test("the button is «Канвас»; the frame's «Canvas» stays «Холст»", () => {
		expect(ru("Node canvas")).toBe("Канвас");
		expect(ru("Canvas")).toBe("Холст");
	});
	test("every kind and every source tab has its Russian", () => {
		for (const s of [...Object.values(KIND_NAME), ...Object.values(MODE_LABEL).flatMap((m) => [m.short, m.long])]) expect(ru(s)).not.toBe(s);
	});
	test("the board names the app gives read in Russian; a typed one stays", () => {
		const by = (s: string) => {
			const hit = RU_1127_CANVAS_PATTERNS.find(([re]) => re.test(s));
			return hit ? s.replace(hit[0], hit[1]) : s;
		};
		expect(by("Board 2")).toBe("Доска 2");
		expect(by("Сцена у моря")).toBe("Сцена у моря");
	});
	test("every Russian line of this table wins in the whole app (none is shadowed by a later table)", () => {
		const lost = Object.entries(RU_1127_CANVAS).filter(([en, r]) => ru(en) !== r);
		expect(lost).toEqual([]);
	});
});
