// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
export const RU_1127_ENGINE: Record<string, string> = {
	// «Compact» export (wish 118): the fifth Bit rate item, its one field, the size line, the pass's stages
	Compact: "Компактный",
	"Size, MB": "Размер, МБ",
	"File size in MB": "Размер файла в МБ",
	"| Size: estimating…": "| Размер: оценка…",
	"| Size: about {size} · {quality} · ~{wait}":
		"| Размер: около {size} · {quality} · ~{wait}",
	"| Size: about {size}, the least this video holds · ~{wait}":
		"| Размер: около {size}, меньше это видео не сожмётся · ~{wait}",
	excellent: "отлично",
	good: "хорошо",
	"visibly soft": "заметно мыло",
	"Listening to the sound": "Слушаем звук",
	"Compact: first pass": "Компактный: первый проход",
	"Compact: second pass": "Компактный: второй проход",
	"Compact: encoding by the Mac": "Компактный: кодирует Mac",
	"Compact: checking the picture": "Компактный: проверяем картинку",
	"Compact: encoding again, larger": "Компактный: кодируем ещё раз, крупнее",
};

export const RU_1127_ENGINE_PATTERNS: Array<[RegExp, string]> = [];
