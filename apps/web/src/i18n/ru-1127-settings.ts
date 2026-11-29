// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
export const RU_1127_SETTINGS: Record<string, string> = {
	// Settings → Services → API keys: the row's state in a word
	Works: "Работает",
	Refused: "Не принят",
	"No money left": "Нет денег",
	"No key": "Нет ключа",
	"Where to get the key": "Где взять ключ",
	"no key needed; a key lifts limits": "без ключа; ключ снимает лимиты",
	"That doesn't look like a whole key. Copy it again.": "Это не похоже на целый ключ. Скопируйте его ещё раз.",
	// Settings → Services → Defaults, and Project settings → Services
	Defaults: "По умолчанию",
	"Video search": "Поиск видео",
	"own card": "своя карта",
	"As in Settings: {name}": "Как в настройках: {name}",
	// the service per job (WISHES 122): the row's first choice, and the quiet word beside a window's model list
	"Own card": "Своя карта",
	"As in Settings": "Как в настройках",
	Service: "Сервис",
	"→ kie.ai": "→ kie.ai",
	"WaveSpeed is out of money: runs go to kie.ai": "На WaveSpeed закончились деньги: генерации идут на kie.ai",
	// the old provider's sentences without its name (1.0.74: «fal.ai» is never shown)
	"The AI service": "ИИ-сервис",
	"voicing on the AI service": "озвучивает в ИИ-сервисе",
};

export const RU_1127_SETTINGS_PATTERNS: Array<[RegExp, string]> = [
	[/^As in Settings: (.+)$/, "Как в настройках: $1"],
];
