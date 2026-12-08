import { describe, expect, test } from "bun:test";
import { type MediaSearchFields, parseMediaQuery, searchMedia, uniqueWords } from "../media-search";

const ITEMS: MediaSearchFields[] = [
	{ name: "beach_sunset.mp4", kind: "video", seconds: 42 },
	{ name: "interview_anna.mov", kind: "video", seconds: 320, spoken: uniqueWords("Привет, сегодня мы поговорим про кофе и утро") },
	{ name: "IMG_0042.HEIC", kind: "image" },
	{ name: "Кот на диване.png", kind: "image" },
	{ name: "Generated 1.png", kind: "image", generated: true, prompt: "a red fox in the snowy forest at dawn" },
	{ name: "lofi_beat.mp3", kind: "audio", seconds: 140 },
	{ name: "voice-over.wav", kind: "audio", seconds: 8, prompt: "Добро пожаловать на канал" },
	{ name: "whoosh.wav", kind: "audio", seconds: 1.2 },
];
const names = (query: string) => searchMedia({ items: ITEMS, query, fieldsOf: (i) => i }).map((i) => i.name);

describe("Media search: a kind in words", () => {
	test("«видео» / video / the other layout / a typo give the videos", () => {
		for (const q of ["видео", "video", "dbltj", "видоэ", "videos"]) expect(names(q).sort()).toEqual(["beach_sunset.mp4", "interview_anna.mov"]);
	});
	test("«фото», «картинки», photos, pics give the pictures", () => {
		for (const q of ["фото", "картинки", "фотки", "photos", "pics", "изображения"]) expect(names(q).length).toBe(3);
	});
	test("«аудио», «музыка», «голос» give the sounds; «голос» puts the worded one first, «музыка» the wordless", () => {
		expect(names("аудио").length).toBe(3);
		expect(names("голос")[0]).toBe("voice-over.wav");
		expect(names("музыка")[0]).not.toBe("voice-over.wav");
	});
	test("a kind and a word: «видео пляж» is the videos named of the beach (by layout swap of beach no; by name)", () => {
		expect(names("видео beach")).toEqual(["beach_sunset.mp4"]);
	});
});

describe("Media search: a name typed loosely", () => {
	test("a typo, a part, the other layout", () => {
		expect(names("sunest")).toEqual(["beach_sunset.mp4"]);
		expect(names("lofi")).toEqual(["lofi_beat.mp3"]);
		expect(names("цщщыр")).toEqual(["whoosh.wav"]);
		expect(names("rjn")).toEqual(["Кот на диване.png"]);
		expect(names("диван")).toEqual(["Кот на диване.png"]);
	});
	test("matches keep the user's explicit sort order instead of relevance when requested", () => {
		const items = [
			{ name: "01 appel.png", kind: "image" },
			{ name: "02 apple.png", kind: "image" },
			{ name: "03 harbour.png", kind: "image" },
		];
		const search = (rank: boolean) => searchMedia({ items, query: "apple", fieldsOf: (item) => item, rank });
		expect(search(true)).toEqual([items[1], items[0]]);
		expect(search(false)).toEqual([items[0], items[1]]);
	});
});

describe("Media search: words spoken, what it was made from", () => {
	test("a word spoken in a clip finds the clip", () => {
		expect(names("кофе")).toEqual(["interview_anna.mov"]);
	});
	test("the description a generated item was made from finds it", () => {
		expect(names("fox")).toEqual(["Generated 1.png"]);
		expect(names("лиса")).toEqual([]);
		expect(names("пожаловать")).toEqual(["voice-over.wav"]);
	});
	test("a name match ranks before a spoken one", () => {
		const items: MediaSearchFields[] = [
			{ name: "talk.mov", kind: "video", seconds: 30, spoken: "кофе" },
			{ name: "кофе.mov", kind: "video", seconds: 30 },
		];
		expect(searchMedia({ items, query: "кофе", fieldsOf: (i) => i }).map((i) => i.name)).toEqual(["кофе.mov", "talk.mov"]);
	});
});

describe("Media search: length", () => {
	test("«длинные» / «короткие»", () => {
		expect(names("длинные").sort()).toEqual(["interview_anna.mov", "lofi_beat.mp3"]);
		expect(names("короткие").sort()).toEqual(["voice-over.wav", "whoosh.wav"]);
	});
	test("figures: «до 10 с», «> 1 мин», «от 10 до 60 с», under 5s", () => {
		expect(names("до 10 с").sort()).toEqual(["voice-over.wav", "whoosh.wav"]);
		expect(names("> 1 мин").sort()).toEqual(["interview_anna.mov", "lofi_beat.mp3"]);
		expect(names("от 10 до 60 с")).toEqual(["beach_sunset.mp4"]);
		expect(names("under 5s")).toEqual(["whoosh.wav"]);
		expect(names("видео > 1:00")).toEqual(["interview_anna.mov"]);
	});
	test("«до 2024» is a name, not a length", () => {
		expect(parseMediaQuery("до 2024").max).toBeUndefined();
	});
});

describe("Media search: empty and speed", () => {
	test("nothing asked gives everything in the list's order", () => {
		expect(names("  ")).toEqual(ITEMS.map((i) => i.name));
	});
	test("nothing matching gives nothing", () => {
		expect(names("zzqxw")).toEqual([]);
	});
	test("five thousand items with transcripts are searched fast", () => {
		const words = "привет мир кофе утро вечер море горы лес город дорога машина собака кошка дом окно".split(" ");
		const many: MediaSearchFields[] = Array.from({ length: 5000 }, (_, i) => ({
			name: `clip_${i}_${words[i % words.length]}.mp4`,
			kind: i % 3 === 0 ? "video" : i % 3 === 1 ? "image" : "audio",
			seconds: i % 3 === 1 ? undefined : (i % 120) + 1,
			spoken: i % 5 === 0 ? uniqueWords(Array.from({ length: 200 }, (_, k) => words[(i + k) % words.length] + k).join(" ")) : undefined,
		}));
		for (const q of ["видео", "кофе", "clp_12", "длинные видео", "до 10 с"]) searchMedia({ items: many, query: q, fieldsOf: (i) => i });
		const t0 = performance.now();
		for (const q of ["видео", "кофе", "clip 4999", "корткие", "до 10 с", "dbltj ujhs"]) searchMedia({ items: many, query: q, fieldsOf: (i) => i });
		const per = (performance.now() - t0) / 6;
		expect(per).toBeLessThan(120);
	});
});
