import { dialogue } from "./dialogue";
import { dialogueCues } from "./intent";
import { episodeAtNight, isNightText } from "./night";

export const ACTIONS = ["gather", "jump", "race", "hide", "stack", "dance", "home"] as const;
export type Action = (typeof ACTIONS)[number];
export type Cast = "stools" | "cups" | "boxes" | "cats";
export type Scene = { action: Action; line: string; seconds: number };
export type Episode = { title: string; cast: Cast; scenes: Scene[]; portrait: boolean; night?: true };

// One line per shot. Both languages share the staging and the pause before the punchline.
export type Role = "dad" | "mom" | "kid";
type Story = {
	roles: Role[];
	title: [ru: string, en: string];
	beats: [action: Action, seconds: number, ru: string, en: string][];
};

const introductions: Record<Cast, Story> = {
	stools: {
		title: ["Табуреткины и мышь", "The Stools and the Mouse"],
		roles: ["kid", "dad", "kid", "kid", "mom", "kid", "kid"],
		beats: [
			["gather", 2.1, "Мам, у нас мышь!", "Mum, there’s a mouse!"],
			["jump", 1.8, "Слышишь? Пи-и!", "Hear that? Squeak!"],
			["race", 1.7, "Она за мной!", "It’s chasing me!"],
			["hide", 2.3, "Тсс… Вроде отстала.", "Shh… I think I lost it."],
			["stack", 2.3, "А ну-ка, топни ножкой.", "Try tapping one foot."],
			["dance", 2.1, "Пи-и! Это я скриплю!", "I’m the one squeaking!"],
			["home", 2.7, "А сыр мне всё равно дадут?", "Can I still have the cheese?"],
		],
	},
	cups: {
		title: ["Куда делось какао?", "The Missing Cocoa"],
		roles: ["mom", "kid", "dad", "kid", "mom", "kid"],
		beats: [
			["gather", 2.6, "Кто отнесёт какао папе?", "Who’ll take Dad his cocoa?"],
			["jump", 2.3, "Я! Ни капли не пролью!", "Me! I won’t spill a drop!"],
			["race", 2, "Осторожно, горячее!", "Careful, it’s hot!"],
			["hide", 2.5, "Мам… Какао пропало.", "Mum… The cocoa’s gone."],
			["gather", 2.6, "А усы у тебя откуда?", "Then why the moustache?"],
			["home", 3, "Я проверяла, не горячо ли.", "I had to check if it was hot."],
		],
	},
	boxes: {
		title: ["Кого забыли при переезде?", "One Last Box"],
		roles: ["dad", "kid", "mom", "kid", "dad", "kid", "mom"],
		beats: [
			["gather", 2.1, "Всё упаковали?", "All packed?"],
			["race", 2.3, "Стойте! А кот?!", "Wait! Where’s the cat?"],
			["hide", 2.6, "Под кроватью пусто.", "Not under the bed."],
			["stack", 2.5, "На шкафу тоже!", "Not on the wardrobe either!"],
			["jump", 1.8, "Мяу!", "Meow!"],
			["gather", 1.7, "Пап?..", "Dad?"],
			["home", 2, "Открой крышку.", "Open your lid."],
		],
	},
	cats: {
		title: ["Место на солнышке", "The Sunny Spot"],
		roles: ["mom", "dad", "kid", "dad", "mom", "kid"],
		beats: [
			["gather", 2.6, "Солнца хватит на один хвост!", "Just enough sun for one tail!"],
			["race", 1.8, "Чур, на мой!", "My tail!"],
			["jump", 2.3, "Пап, а мне где спать?", "Dad, where do I nap?"],
			["stack", 2.5, "Лезь ко мне на спину.", "Climb on my back."],
			["hide", 2.5, "Ой, солнышко ушло…", "Oh, the sun’s gone…"],
			["home", 3.3, "Не двигайся. Ты теплее.", "Don’t move. You’re warmer."],
		],
	},
};

const hideAndSeek: Story = {
	title: ["Кто водит?", "Who’s Counting?"],
	roles: ["kid", "dad", "mom", "kid", "mom", "mom"],
	beats: [
		["gather", 2.4, "Прятки! Чур, я прячусь!", "Hide and seek! I’m hiding!"],
		["jump", 1.6, "И я!", "Me too!"],
		["race", 2.3, "Тогда я с вами!", "I’m coming with you!"],
		["hide", 3.1, "Мам, как ты нас нашла?", "Mum, how did you find us?"],
		["gather", 2.7, "Я вас не искала.", "I wasn’t looking for you."],
		["home", 2.9, "Я тут тоже прячусь.", "I’m hiding here too."],
	],
};

const race: Story = {
	title: ["Приз за первое место", "First Prize"],
	roles: ["dad", "kid", "dad", "dad", "mom", "dad"],
	beats: [
		["gather", 3.2, "Кто первый домой, моет посуду!", "First one home does the dishes!"],
		["jump", 2.6, "Пап, ты сказал «первый»?", "Dad, did you say first?"],
		["race", 1.9, "Ага. Марш!", "Yep. Go!"],
		["hide", 2.6, "Эй! Куда все делись?", "Hey! Where did everyone go?"],
		["dance", 2.2, "Папа победил!", "Dad wins!"],
		["home", 2.5, "Ура!.. Минуточку.", "Hooray! Hang on…"],
	],
};

const dance: Story = {
	title: ["Не в такт", "Offbeat"],
	roles: ["kid", "kid", "mom", "kid", "mom", "kid"],
	beats: [
		["gather", 2.8, "Мам, я не умею танцевать.", "Mum, I can’t dance."],
		["jump", 2.2, "Ой! Опять не в такт.", "Oops. Missed a beat again."],
		["gather", 2.2, "А повтори-ка.", "Do that again."],
		["jump", 2.2, "Вот так, с подскоком?", "You mean the little hop?"],
		["dance", 2.6, "Раз, два… подскок!", "One, two… hop!"],
		["home", 3, "Мам, а ты за мной повторяешь!", "Mum, you’re copying me!"],
	],
};

const moon: Story = {
	title: ["Чуть-чуть до Луны", "Almost to the Moon"],
	roles: ["kid", "dad", "kid", "kid", "mom", "mom"],
	beats: [
		["gather", 2.2, "Пап, достанешь Луну?", "Dad, can you reach the moon?"],
		["jump", 2.1, "Чуть-чуть не хватило!", "Missed it by an inch!"],
		["stack", 2.8, "А если встать друг на друга?", "What if we stack up?"],
		["hide", 2.6, "Эй! Кто выключил Луну?", "Hey! Who turned off the moon?"],
		["gather", 2.5, "Я шторы задёрнула.", "I closed the curtains."],
		["home", 2.8, "Завтра допрыгнете. Спать!", "Try again tomorrow. Bedtime!"],
	],
};

const night: Story = {
	title: ["Кто поймал ночь?", "Who Caught the Night?"],
	roles: ["mom", "kid", "dad", "kid", "mom", "kid"],
	beats: [
		["gather", 2.2, "Кто выключил свет?", "Who turned out the lights?"],
		["jump", 2, "Я поймал ночь!", "I caught the night!"],
		["hide", 2.6, "А звёзды куда делись?", "Where did the stars go?"],
		["gather", 2.5, "Мам, они щекочутся!", "Mum, they tickle!"],
		["dance", 2.5, "Тогда выпусти звёзды.", "Then let the stars out."],
		["home", 3.2, "Одну оставлю вместо ночника.", "I’ll keep one for a nightlight."],
	],
};

// Keep cast direction out of the chat interchange, whose schema is deliberately strict.
const dialogueRoles = new WeakMap<Episode, Role[]>();
export const hasOwnDialogue = (film: Episode) => dialogueRoles.has(film);

export function suggestedRoles(film: Episode): Role[] {
	const roles = dialogueRoles.get(film);
	if (roles) return [...roles];
	const stories = [...Object.values(introductions), hideAndSeek, race, dance, moon, night];
	const story = stories.find(item => item.title.includes(film.title) && item.roles.length === film.scenes.length);
	if (story) return [...story.roles];
	return film.scenes.map(({ line }, index) => {
		if (/^(?:мам|пап|dad|mum|mom)[, !.]/i.test(line)) return "kid";
		return index % 2 ? "mom" : "kid";
	});
}

function family(words: string[]): Cast {
	for (const word of words) {
		if (/^(?:табурет|стуль)|^(?:стул(?:а|ом|у|е)?|(?:bar)?stools?|chairs?)$/.test(word)) return "stools";
		if (/^(?:чашк|чашек|чашеч|кружк|кружек|кружеч)|^(?:(?:tea)?cups?|mugs?)$/.test(word)) return "cups";
		if (/^(?:коробк|коробок|коробоч|ящик)|^(?:box(?:es)?|cartons?)$/.test(word)) return "boxes";
		if (/^(?:котен|котят|котик|кошк|кошек|кошеч)|^(?:кот(?:а|у|ом|е|ы|ов|ам|ами|ах)?|cats?|kittens?|kitty|kitties)$/.test(word)) return "cats";
	}
	return "stools";
}

const episodeNumber = /(?:серия|серию|эпизод|episode|part)\s*(?:№|#)?\s*(\d+)(?!\d|[.,]\d|\s*(?:сек|sec|s\b))/;

function storyFor(text: string, cast: Cast): Story {
	if (/прятк|пряч|спрят|\b(?:hide|hiding|hid|seek)\b/.test(text)) return hideAndSeek;
	if (/гонк|гонок|забег|бегут|соревну|\b(?:race|races|racing|run|running)\b/.test(text)) return race;
	if (/(?:^|[^а-я])(?:танец|танц|станцев|потанц|пляс|пляш|дискотек)|\b(?:danc(?:e|es|ing)|disco|ballet)\b/.test(text)) return dance;
	if (/лун[уеаы]|прыг|прыж|пирамид|башн|\b(?:moon|jumps?|jumping|stack|tower)\b/.test(text)) return moon;
	const number = episodeNumber.exec(text)?.[1];
	if (number === "2") return hideAndSeek;
	if (number === "3") return race;
	if (number === "4") return dance;
	if (number === "5") return moon;
	if (isNightText(text)) return night;
	return introductions[cast];
}

function withDirection({ film, direction }: { film: Episode; direction: string }): Episode {
	// A direction in the brief can be absent from both the title and the spoken lines.
	if (isNightText(direction) && !episodeAtNight(film)) film.night = true;
	return film;
}

export function planEpisode(brief: string, ru: boolean): Episode {
	if (brief.length > 2000) throw new Error(ru ? "Сократите сюжет до 2000 знаков." : "Shorten the brief to 2,000 characters.");
	const custom = dialogue(brief, ru);
	const text = (custom?.header ?? brief).toLowerCase().replace(/ё/g, "е");
	const cast = family(text.match(/\p{L}+/gu) ?? []);
	const words = text.replace(/\d+\s*[:xх]\s*\d+/g, " ");
	const russian = /на английском|\bin english\b/.test(text) ? false : /на русском|\bin russian\b/.test(text) || ru;
	const portrait = /9\s*[:xх]\s*16/.test(text) ||
		(!/16\s*[:xх]\s*9|горизонт|альбомн|\b(?:landscape|horizontal|widescreen)\b/.test(text) &&
			/вертикал|рилс|шортс|сторис|тикток|для телефона|\b(?:portrait|vertical|reels?|shorts|tiktok)\b/.test(text));

	let title: string;
	let shots: Scene[];
	if (custom) {
		title = custom.title;
		shots = custom.scenes;
		if (!caption(title, 40)) throw new Error(ru ? "Нужно название до 40 знаков без разметки." : "Use a plain title of up to 40 characters.");
		const bad = shots.findIndex(s => !caption(s.line, 48));
		if (bad >= 0) throw new Error(ru ? `Реплика ${bad + 1} должна быть обычным текстом без разметки.` : `Use plain text for line ${bad + 1}.`);
	} else {
		const story = storyFor(words, cast);
		title = story.title[russian ? 0 : 1];
		shots = story.beats.map(([action, seconds, lineRu, lineEn]) => ({ action, seconds, line: russian ? lineRu : lineEn }));
	}
	// Allocate tenths from the remaining time so rounding never moves the ending.
	const timing = words.replace(episodeNumber, "");
	const duration = timing.match(/(\d+(?:[.,]\d+)?)\s*-?\s*(?:секунд[а-я]*|сек|с|seconds?|secs?|s)(?!\p{L})/u);
	let weight = shots.reduce((sum, shot) => sum + Math.round(shot.seconds * 10), 0);
	const requested = duration ? Number(duration[1].replace(",", ".")) : custom ? weight / 10 : 15;
	let remaining = Math.round(Math.min(36, shots.length * 6, Math.max(shots.length, requested)) * 10);
	const scenes = shots.map(({ action, seconds, line }, index) => {
		const later = shots.length - index - 1;
		const share = Math.round(seconds * 10);
		const ticks = Math.min(60, remaining - later * 10,
			Math.max(10, remaining - later * 60, Math.round(remaining * share / weight)));
		weight -= share;
		remaining -= ticks;
		return { action, seconds: ticks / 10, line };
	});
	const film: Episode = { cast, title, portrait, scenes };
	if (custom) dialogueRoles.set(film, custom.roles);
	return withDirection({ film, direction: text });
}

function checkRequest(request: string, ru: boolean) {
	if (typeof request !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(request))
		throw new Error(ru ? "Создайте новый запрос для этой серии." : "Create a new request for this episode.");
}

// Manual copy only. The user’s story is the sole free-form input. The last
// line is a complete, editable example for this specific request.
export function episodePrompt(brief: string, ru: boolean, request: string): string {
	checkRequest(request, ru);
	const example = planEpisode(brief, ru);
	const story = JSON.stringify(brief.slice(0, 2000).trim());
	const instructions = ru ? [
		"Напиши короткий мультфильм для трёх героев. Дай им одну конкретную проблему, попытку её решить и неожиданную последнюю реплику. Реплики должны звучать вслух естественно.",
		"Сохрани язык, семейство и формат образца. Каждый кадр показывает только троих героев. За кадром можно упоминать то, чего нет в рисунке.",
		"Действия — gather (собрались), jump (младший подпрыгнул), race (бегут), hide (прячутся), stack (пирамида), dance (танцуют), home (дома). Подбери действие к каждой реплике.",
		"Верни только JSON по схеме образца. Скопируй request точно. От 3 до 8 сцен по 1–6 секунд с точностью до десятых, всего до 36 секунд. До 40 знаков в title и до 48 в каждой line. Одна строка без ссылок и разметки. Никаких других полей.",
		(hasOwnDialogue(example) ? "Сохрани реплики дословно и по порядку, подбери действия и темп — " : "Придумай свой сюжет по этому заданию — ") + story,
		"Образец формата",
	] : [
		"Write a short cartoon for three characters. Give them a specific problem, an attempt to solve it and a surprising last line. Make the dialogue easy to say out loud.",
		"Keep the language, cast and orientation of the example. Only the three characters appear on screen. Dialogue can refer to things off screen.",
		"Choose an action for each line — gather (meet), jump (the youngest jumps), race (run), hide (hide together), stack (form a pyramid), dance or home.",
		"Return only JSON in the example format. Copy request exactly. Use 3–8 scenes of 1–6 seconds in tenths, up to 36 seconds total. Limit title to 40 characters and each line to 48. Plain single lines without links or markup. No extra fields.",
		(hasOwnDialogue(example) ? "Keep the lines verbatim and in order. Choose actions and timing — " : "Write an original story based on this brief — ") + story,
		"Format example",
	];
	const { title, cast, portrait, scenes } = example;
	return [...instructions, JSON.stringify({ request, title, cast, portrait, scenes })].join("\n");
}

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value) &&
		Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function caption(text: unknown, max: number): text is string {
	return typeof text === "string" && Array.from(text).length <= max && /[\p{L}\p{N}]/u.test(text) &&
		!/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>\\/`]|(?:https?|javascript|data|file|blob|mailto):|www\./iu.test(text);
}

function isAction(value: unknown): value is Action {
	return ACTIONS.some(action => action === value);
}

export function readEpisode(text: string, request: string, ru: boolean, brief = ""): Episode {
	checkRequest(request, ru);
	if (typeof text !== "string" || text.length > 16_384)
		throw new Error(ru ? "Вставьте только план до 16 384 знаков." : "Paste just the plan, up to 16,384 characters.");
	const invalid = ru ? "Вставьте один полный план в формате JSON." : "Paste one complete JSON plan.";
	const blocks = text.trim().split("```");
	let json = blocks[0];
	if (blocks.length > 1) {
		const [before, body, after] = blocks;
		const tag = /^(?:json)?[ \t]*\r?\n/i.exec(body);
		if (blocks.length !== 3 || !tag || /[{}]/.test(before + after) ||
			before.slice(before.lastIndexOf("\n") + 1).trim() || (after && !/^[ \t]*\r?\n/.test(after)))
			throw new Error(invalid);
		json = body.slice(tag[0].length);
	}
	let data: unknown;
	try {
		data = JSON.parse(json);
	} catch {
		throw new Error(invalid);
	}
	if (!fields(data, ["request", "title", "cast", "portrait", "scenes"]))
		throw new Error(ru ? "Нужны только request, title, cast, portrait и scenes из примера." : "Include only request, title, cast, portrait and scenes as in the example.");
	if (data.request !== request)
		throw new Error(ru ? "Ответ для другого запроса. Скопируйте текущий запрос в чат." : "This reply belongs to another request. Copy the current prompt into your chat.");
	const { title, cast, portrait, scenes } = data;
	if (cast !== "stools" && cast !== "cups" && cast !== "boxes" && cast !== "cats")
		throw new Error(ru ? "Для cast выберите stools, cups, boxes или cats." : "Use stools, cups, boxes or cats for cast.");
	if (typeof portrait !== "boolean")
		throw new Error(ru ? "Укажите portrait true для 9:16 или false для 16:9." : "Set portrait to true for 9:16 or false for 16:9.");
	if (!caption(title, 40))
		throw new Error(ru ? "Название — одна строка до 40 знаков без ссылок и разметки." : "Use one plain title line of up to 40 characters without links or markup.");
	if (!Array.isArray(scenes) || scenes.length < 3 || scenes.length > 8)
		throw new Error(ru ? "В серии должно быть от 3 до 8 сцен." : "Include 3 to 8 scenes.");

	// JSON.parse keeps the last duplicate field and can silently round a
	// fraction. Check original tokens outside strings, even for escaped keys.
	const tokens = json.replace(/"(?:[^"\\]|\\.)*"/g, "");
	const numbers = tokens.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g) ?? [];
	let tenths = 0;
	const checked: Scene[] = scenes.map((scene: unknown, index: number) => {
		const label = ru ? `Сцена ${index + 1}. ` : `Scene ${index + 1}. `;
		if (!fields(scene, ["action", "line", "seconds"]))
			throw new Error(label + (ru ? "Оставьте только action, line и seconds." : "Include only action, line and seconds."));
		const { action, line, seconds } = scene;
		if (!isAction(action))
			throw new Error(label + (ru ? "Выберите действие из списка — " : "Choose an action from ") + ACTIONS.join(", ") + ".");
		if (!caption(line, 48))
			throw new Error(label + (ru ? "Нужна одна реплика до 48 знаков без ссылок и разметки." : "Use one plain line of up to 48 characters without links or markup."));
		if (typeof seconds !== "number" || seconds < 1 || seconds > 6 || !/^[1-6](?:\.\d)?$/.test(numbers[index]))
			throw new Error(label + (ru ? "Длительность от 1 до 6 секунд с точностью до десятых." : "Use 1 to 6 seconds, with at most one decimal place."));
		tenths += Math.round(seconds * 10);
		if (tenths > 360) throw new Error(label + (ru ? "Серия длиннее 36 секунд." : "The episode exceeds 36 seconds."));
		return { action, line: line.trim(), seconds };
	});
	if (tokens.split(":").length - 1 !== 5 + 3 * scenes.length)
		throw new Error(ru ? "В JSON повторяются поля. Оставьте каждое поле один раз." : "Duplicate fields in the JSON. Use each field only once.");
	const direction = brief.slice(0, dialogueCues(brief)[0]?.index);
	return withDirection({ film: { title: title.trim(), cast, portrait, scenes: checked }, direction });
}
