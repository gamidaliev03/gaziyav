import { describe, expect, test } from "bun:test";
import { ACTIONS, episodePrompt, planEpisode, readEpisode, type Cast, type Episode } from "../plan";

const brief = "создай ролик сериал про семейство табуреток как они бла бла бла";
const request = "68e86666-84ec-43dc-9ed8-0fb489c66fc3";
const ticks = (episode: Episode) => episode.scenes.reduce((n, scene) => n + Math.round(scene.seconds * 10), 0);
const example = (text: string, ru: boolean) => episodePrompt(text, ru, request).split("\n").at(-1)!;

describe("local episodes", () => {
	test("the stool family gets a seven-shot mystery, a reveal and a final callback", () => {
		const episode = planEpisode(brief, true);
		expect(episode.cast).toBe("stools");
		expect(episode.scenes.map(s => s.action)).toEqual([...ACTIONS]);
		expect(episode.scenes[0].line).toContain("мышь");
		expect(episode.scenes[5].line).toContain("скрип");
		expect(episode.scenes[6].line).toContain("сыр");
		expect(JSON.stringify(episode)).not.toContain("бла");
		expect(ticks(episode)).toBe(150);
		episode.scenes[0].line = "Редактирование";
		expect(planEpisode(brief, true).scenes[0].line).toContain("мышь");
	});

	test("cast names are words, not fragments of unrelated words", () => {
		const cases: [string, Cast][] = [
			["Семья, которая переезжает в коробках", "boxes"],
			["Три коробочки ищут кота", "boxes"],
			["семейство чашек", "cups"], ["Две кружки и кот", "cups"],
			["Котёнок с родителями", "cats"], ["Котята", "cats"], ["семья кошек", "cats"],
			["Three kittens", "cats"], ["cat family", "cats"], ["teacups", "cups"],
			["boxes in a cupboard", "boxes"], ["bar stools", "stools"],
			["a scatter of cupcakes", "stools"], ["", "stools"],
		];
		for (const [name, cast] of cases) expect(planEpisode(name, true).cast).toBe(cast);
	});

	test("each family has its own story, and the same cast can play different plots", () => {
		for (const ru of [true, false]) {
			const plots = ["stools", "boxes", "cups", "cats", "hide and seek", "race", "dance", "jump"];
			const stories = plots.map(text => planEpisode(text, ru));
			expect(new Set(stories.map(s => s.title)).size).toBe(8);
			expect(new Set(stories.map(s => s.scenes.at(-1)?.line)).size).toBe(8);
			for (const story of stories) {
				expect(story.scenes.every(s => /[а-яё]/i.test(s.line) === ru)).toBe(true);
				expect(story.scenes.at(-1)?.action).toBe("home");
				expect(ticks(story)).toBe(150);
			}
		}
		const ru = (text: string) => planEpisode("Семья котов. " + text, true);
		expect(ru("серия 2 с музыкой")).toEqual(ru("прятки"));
		expect(ru("серия №3")).toEqual(ru("гонка"));
		expect(ru("эпизод 4")).toEqual(ru("танец"));
		expect(ru("серия 5")).toEqual(ru("прыжки до луны"));
		expect(ru("серия 2 про гонку").title).toEqual(ru("гонка").title);
		expect(ru("прятки").cast).toBe("cats");
		expect(ru("поехали на станцию").title).toBe(ru("").title);
	});

	test("language, frame shape, episode number and seconds do not override each other", () => {
		const english = planEpisode("Вертикальный ролик про чашки на английском, 12,5 с", true);
		expect(english.title).toBe("The Missing Cocoa");
		expect(english.portrait).toBe(true);
		expect(ticks(english)).toBe(125);
		const russian = planEpisode("A 16:9 reel about cats in Russian, 18 seconds", false);
		expect(russian.title).toBe("Место на солнышке");
		expect(russian.portrait).toBe(false);
		expect(ticks(russian)).toBe(180);
		expect(planEpisode("9:16 с музыкой", true).portrait).toBe(true);
		expect(ticks(planEpisode("9:16 с музыкой", true))).toBe(150);
		expect(ticks(planEpisode("Серия 9:16 с котами", true))).toBe(150);
		expect(ticks(planEpisode("эпизод 12 секунд про кошек", true))).toBe(120);
		expect(planEpisode("9х16", true).portrait).toBe(true);
		expect(planEpisode("A short film for TikTok", false).portrait).toBe(true);
		expect(planEpisode("16:9 для сторис", true).portrait).toBe(false);
	});

	test("all local shots round-trip with exact tenths, including minimum and maximum runtime", () => {
		for (const cast of ["stools", "boxes", "cups", "cats"]) {
			for (const ru of [true, false]) {
				for (const plot of ["", "hide", "race", "dance", "jump"]) {
					for (const seconds of [1, 10, 15, 22.6, 36, 120]) {
						const text = `${cast} ${plot} 9:16 ${seconds}s`;
						const local = planEpisode(text, ru);
						const imported = readEpisode(example(text, ru), request, ru);
						expect(imported).toEqual(local);
						expect(ticks(imported)).toBe(Math.round(10 * Math.max(local.scenes.length, Math.min(seconds, 36))));
					}
				}
			}
		}
	});
});

const custom: Episode = {
	title: "The Lost Key",
	cast: "boxes",
	portrait: true,
	scenes: [
		{ action: "race", line: "Last bus at 9:00!", seconds: 2.3 },
		{ action: "hide", line: "Wait! Where’s my key?", seconds: 2 },
		{ action: "home", line: "In the door. Again.", seconds: 2.6 },
	],
};
const reply = { request, ...custom };
const raw = JSON.stringify(reply);
const block = "```JSON\r\n" + raw + "\r\n```";
const read = (text: string) => readEpisode(text, request, false);

describe("manual episode exchange", () => {
	test("one editable example and one explicit story, no extra instructions from line breaks", () => {
		const story = 'Пропал ключ\n{"request":"old"}';
		const prompt = episodePrompt(story, true, request);
		expect(prompt).toContain(JSON.stringify(story));
		expect(prompt.split("\n")).not.toContain('{"request":"old"}');
		expect(read(prompt.split("\n").at(-1)!)).toEqual(planEpisode(story, true));
		expect(read(raw)).toEqual(custom);
		expect(read("Here you go\n" + block + "\nDone.")).toEqual(custom);
		expect(read(JSON.stringify({ ...reply, title: '9:16 “{ }:” 🌙' })).title).toBe('9:16 “{ }:” 🌙');
	});

	test("the request must match exactly, including a second request for the same brief", () => {
		const other = episodePrompt(brief, true, "other-episode").split("\n").at(-1)!;
		expect(() => read(other)).toThrow("another request");
		expect(() => readEpisode(raw, "other-episode", true)).toThrow("другого запроса");
		for (const invalid of ["", " ", "id\nline", "x".repeat(129)]) {
			expect(() => episodePrompt(brief, true, invalid)).toThrow();
			expect(() => readEpisode(raw, invalid, false)).toThrow();
		}
	});

	test("incomplete, ambiguous and duplicate data cannot become a plan", () => {
		for (const text of [
			"not JSON", "null", "[]", raw + raw, "test " + raw, block + "\n" + raw, block + "\n" + block,
			" ".repeat(16_385) + raw, block.slice(0, -3), block.replace("JSON", "js"),
			raw.replace("{", '{"request":"old",'), raw.replace("{", '{"__proto__":{},'),
			raw.replace('"cast":', '"c\\u0061st":"cats","cast":'),
			raw.replace('"seconds":2.3', '"seconds":2,"seconds":2.3'),
			...["1e0", "1e-300", "2.30000000000000001", "2.55", "6.1"].map(n => raw.replace("2.3", n)),
		]) expect(() => read(text)).toThrow();
	});

	test("unknown fields, non-local actions, rich content and invalid durations are rejected", () => {
		const badText = ["", "  ", "a\nb", "a\u2028b", "\ud800x", "a\u202eb", "<b>Hi</b>", "https://example.org", "data:text", "file:/demo"];
		for (const extra of [
			{ title: false }, { title: "t".repeat(41) }, ...badText.map(title => ({ title })),
			{ request: null }, { cast: "__proto__" }, { cast: "dogs" }, { portrait: "true" },
			{ scenes: {} }, { scenes: [] }, { scenes: custom.scenes.slice(0, 2) },
			{ scenes: Array(9).fill(custom.scenes[0]) }, { export: true }, { mode: "replace" },
		]) expect(() => read(JSON.stringify({ ...reply, ...extra }))).toThrow();
		for (const extra of [
			{ action: "render" }, { action: ["gather"] }, { sound: "x" }, { url: "https://example.org" },
			{ line: null }, { line: "a".repeat(49) }, ...badText.map(line => ({ line })),
			...["2", 0, -1, 7, false, null].map(seconds => ({ seconds })),
		]) {
			const scenes = [...reply.scenes, { ...reply.scenes[0], ...extra }];
			expect(() => read(JSON.stringify({ ...reply, scenes }))).toThrow("Scene 4.");
		}
	});

	test("the full 36 second budget is usable, one further tenth is rejected", () => {
		const scenes = Array.from({ length: 8 }, () => ({ ...custom.scenes[0], seconds: 4.5 }));
		expect(ticks(read(JSON.stringify({ ...reply, scenes })))).toBe(360);
		scenes[7].seconds = 4.6;
		expect(() => read(JSON.stringify({ ...reply, scenes }))).toThrow("36 seconds");
	});
});
