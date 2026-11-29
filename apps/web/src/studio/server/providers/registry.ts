// Settings → Services: one row per ability, and the services each can use — Gaziyav's own (the default, as 1.0.58 does
// it) first, then the services of OpenFilm's providers registry (openfilm/*.mjs, MIT), each with the key it needs.
// Shared by the page and the server (no Node imports here).

export type Ability = "tts" | "music" | "sfx" | "asr" | "cutout" | "image" | "image-search" | "video" | "video-search" | "translate" | "web-search";

export interface Row {
	id: Ability;
	ru: { name: string; note: string };
	en: { name: string; note: string };
}

export const ROWS: Row[] = [
	{ id: "tts", ru: { name: "Озвучка", note: "Голос за кадром из текста" }, en: { name: "Voice-over", note: "Speech from text" } },
	{ id: "music", ru: { name: "Генерация музыки", note: "Музыка по описанию" }, en: { name: "Music generation", note: "Music from a description" } },
	{ id: "sfx", ru: { name: "Генерация звуков", note: "Звуковые эффекты по описанию" }, en: { name: "Sound generation", note: "Sound effects from a description" } },
	{ id: "asr", ru: { name: "Транскрипция", note: "Слова и субтитры из речи" }, en: { name: "Transcription", note: "Words and captions from speech" } },
	{ id: "cutout", ru: { name: "Удаление фона (на этом Mac)", note: "Фон с картинки убирается без интернета" }, en: { name: "Background removal (on this Mac)", note: "A picture's background taken out offline" } },
	{ id: "image", ru: { name: "Генерация картинок", note: "Картинки по описанию" }, en: { name: "Image generation", note: "Pictures from a description" } },
	{ id: "image-search", ru: { name: "Поиск картинок", note: "Картинки из интернета, которые можно брать" }, en: { name: "Image search", note: "Pictures from the web you may use" } },
	{ id: "video", ru: { name: "Генерация видео", note: "Клипы по описанию и картинке" }, en: { name: "Video generation", note: "Clips from a description and a picture" } },
	{ id: "video-search", ru: { name: "Поиск видео", note: "Стоковые клипы из интернета" }, en: { name: "Video search", note: "Stock clips from the web" } },
	{ id: "translate", ru: { name: "Перевод субтитров", note: "Субтитры на другой язык" }, en: { name: "Caption translation", note: "Captions in another language" } },
	{ id: "web-search", ru: { name: "Поиск в интернете", note: "Факты для титров и сценариев" }, en: { name: "Web search", note: "Facts for titles and scripts" } },
];

/** A service with a key of its own (kept by the app like the fal.ai key; `gz` = the key the app keeps for it). */
export interface Service {
	id: string;
	name: string;
	keysUrl: string;
	/** Also works with no key (a key lifts its limits). */
	keyless?: boolean;
	/** How the key looks, said where it is pasted. */
	hint?: { ru: string; en: string };
}

export const SERVICES: Service[] = [
	{ id: "wavespeed", name: "WaveSpeed", keysUrl: "https://wavespeed.ai/accesskey" },
	{ id: "kie", name: "kie.ai", keysUrl: "https://kie.ai/api-key" },
	{ id: "pexels", name: "Pexels", keysUrl: "https://www.pexels.com/api/" },
	{ id: "pixabay", name: "Pixabay", keysUrl: "https://pixabay.com/api/docs/" },
	{ id: "brave", name: "Brave Search", keysUrl: "https://api-dashboard.search.brave.com/app/keys" },
	{ id: "tavily", name: "Tavily", keysUrl: "https://app.tavily.com/home" },
	{ id: "keenable", name: "Keenable", keysUrl: "https://app.keenable.ai/console", keyless: true },
	// the own card (docs/OWN-GPU.md §2 «Licences»): a few open models sit behind their authors' terms on Hugging Face —
	// the user's OWN read key opens them (never a bypass); everything else on the own card needs no key here
	{ id: "huggingface", name: "Hugging Face", keysUrl: "https://huggingface.co/settings/tokens", hint: { ru: "Для некоторых моделей своей карты: токен «Read» с вашего аккаунта", en: "For some models of the own card: a «Read» token of your account" } },
];

/**
 * Services that are not offered anywhere (pickers, voice lists) until their own key is in. The owner, 22.11: ElevenLabs
 * did not work for him, so it is out of every list until its key is pasted in Settings → Services (the key row stays).
 */
export const HIDDEN_WITHOUT_KEY: ReadonlySet<string> = new Set(["elevenlabs"]);

/** The keys the app hands this listener (services.ts): WaveSpeed's and kie.ai's have listeners of their own. */
export const OWN_KEYS = ["pexels", "pixabay", "brave", "tavily", "keenable", "huggingface"];

export interface Option {
	/** "gaziyav" (Gaziyav's own way), a provider id, or "<provider>:<model>". */
	id: string;
	ru: string;
	en: string;
	/** The keys it needs, any of them (none: «без ключа»). */
	keys: string[];
	/** OpenFilm's provider id that runs it, and its model. */
	provider?: string;
	model?: string;
	/** It works with no key at all. */
	free?: boolean;
	/** Chosen, it is used by the panels and the chat's tools now (false: shown, not yet run by Gaziyav 1). */
	wired: boolean;
}

/** OpenFilm's models of each ability, by provider (openfilm/*.mjs `models`, read 21.11). */
/** The search services' models (22.11: the AI services of OpenFilm's list are out; WaveSpeed and kie.ai are Gaziyav's own). */
const MODELS: Record<string, Partial<Record<Ability, Array<[string, string]>>>> = {
	pexels: { "image-search": [["photos", "Photos"]], "video-search": [["videos", "Videos"]] },
	pixabay: { "image-search": [["photo", "Photos"], ["illustration", "Illustrations"], ["all", "Photos and illustrations"]], "video-search": [["film", "Footage"], ["animation", "Animation"], ["all", "Footage and animation"]] },
	brave: { "web-search": [["web", "Web Search"]] },
	tavily: { "web-search": [["basic", "Search"], ["advanced", "Advanced Search"]] },
	keenable: { "web-search": [["web", "Web Search"]] },
};

/** The model names in Russian where they are words, not names. */
const RU_MODEL: Record<string, string> = { Photos: "Фото", Illustrations: "Иллюстрации", "Photos and illustrations": "Фото и иллюстрации", Videos: "Видео", Footage: "Съёмка", Animation: "Анимация", "Footage and animation": "Съёмка и анимация", "Web Search": "Веб-поиск", Search: "Поиск", "Advanced Search": "Расширенный поиск", "Neural voices": "Нейроголоса" };

/** What Gaziyav 1 itself does for each ability (1.0.58), the default of its row. */
const OWN: Record<Ability, Omit<Option, "id" | "wired"> | null> = {
	tts: { ru: "WaveSpeed", en: "WaveSpeed", keys: ["wavespeed"] },
	music: { ru: "Газияв: музыка из библиотеки", en: "Gaziyav: music from the library", keys: [], free: true },
	sfx: { ru: "Газияв: звуки из библиотеки", en: "Gaziyav: sounds from the library", keys: [], free: true },
	asr: { ru: "Газияв: на этом Mac (Whisper)", en: "Gaziyav: on this Mac (Whisper)", keys: [], free: true },
	cutout: { ru: "Газияв: на этом Mac", en: "Gaziyav: on this Mac", keys: [], free: true },
	image: { ru: "kie.ai", en: "kie.ai", keys: ["kie"] },
	"image-search": { ru: "Wikimedia Commons", en: "Wikimedia Commons", keys: [], free: true },
	video: { ru: "kie.ai", en: "kie.ai", keys: ["kie"] },
	"video-search": { ru: "Газияв: Pexels, Pixabay и Wikimedia", en: "Gaziyav: Pexels, Pixabay and Wikimedia", keys: [], free: true },
	translate: { ru: "Gaziyav AI", en: "Gaziyav AI", keys: [], free: true },
	"web-search": { ru: "Википедия", en: "Wikipedia", keys: [], free: true },
};

/** Free services of every kind that need no key (Gaziyav 2's free media, the same calls). */
const FREE: Partial<Record<Ability, Option[]>> = {
	"image-search": [{ id: "free-media", ru: "Openverse, NASA и Commons", en: "Openverse, NASA and Commons", keys: [], free: true, wired: true }],
	"video-search": [{ id: "archive", ru: "Internet Archive", en: "Internet Archive", keys: [], free: true, wired: true }],
};

/** What Gaziyav 1 runs through the ported providers now (the rest is listed and waits). */
const WIRED = new Set<Ability>(["tts", "image", "video", "image-search", "video-search", "web-search"]);

const SERVICE_NAME = (id: string) => SERVICES.find((s) => s.id === id)?.name ?? id;

/** Every option of a row: Gaziyav's own first, the free ones, then each service's models by name. */
export function optionsOf(ability: Ability): Option[] {
	const own = OWN[ability];
	const out: Option[] = own ? [{ id: "gaziyav", ...own, wired: true }] : [];
	out.push(...(FREE[ability] ?? []));
	for (const [provider, kinds] of Object.entries(MODELS)) {
		for (const [model, name] of kinds[ability] ?? []) {
			const service = SERVICES.find((s) => s.id === provider);
			out.push({
				id: `${provider}:${model}`,
				ru: `${SERVICE_NAME(provider)} · ${RU_MODEL[name] ?? name}`,
				en: `${SERVICE_NAME(provider)} · ${name}`,
				keys: [provider],
				provider,
				model,
				...(service?.keyless ? { free: true } : {}),
				wired: WIRED.has(ability),
			});
		}
	}
	return out;
}

export const optionOf = (ability: Ability, id: string | undefined): Option | undefined => optionsOf(ability).find((o) => o.id === id);

export const isAbility = (v: unknown): v is Ability => ROWS.some((r) => r.id === v);

/** The line when a service's key isn't in yet, naming the service (one exact string per service: i18n has each). */
export const needsKeyLine = (id: string, voice = false) => {
	const name = SERVICES.find((s) => s.id === id)?.name ?? id;
	const a = /^[aeiou]/i.test(name) ? "an" : "a";
	return voice ? `The ${name} voice needs ${a} ${name} key: Settings → Services.` : `This needs ${a} ${name} key: Settings → Services.`;
};
export const needsKeyLineRu = (id: string, voice = false) => {
	const name = SERVICES.find((s) => s.id === id)?.name ?? id;
	return voice ? `Для голоса ${name} нужен ключ ${name}: Настройки → Сервисы.` : `Для этого нужен ключ ${name}: Настройки → Сервисы.`;
};
