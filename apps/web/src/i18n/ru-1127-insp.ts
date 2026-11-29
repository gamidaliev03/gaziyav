// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
//
// The inspector's captions and names that this area newly shows already have their Russian lines elsewhere and are not
// repeated here: «Applied effects» (ru-map), «Motion», «Cutout», «Quality», «Face», «Other», «Voice and music»,
// «Retouch» (ru), «Audio effects», «Inspector · Effects», «Effects · Transitions» (ru-map), «Template» (ru-editor).
export const RU_1127_INSP: Record<string, string> = {
	// Color → «AI color correction» on an adjustment layer and on everything that is not a video file (wish 104)
	"White balance and levels of this layer, set from the picture under it.": "Баланс белого и уровни слоя — по картинке под ним.",
	"White balance and levels set from the picture itself.": "Баланс белого и уровни — по самой картинке.",
	// Auto color (the clip's and the layer's menu, the timeline's ⋯, ⌘K)
	"Balancing colour": "Выравниваю цвет",
	"Select a clip or an adjustment layer on the timeline first.": "Сначала выделите клип или корректирующий слой на таймлайне.",
	"Nothing under this layer to balance.": "Под слоем нет картинки: выравнивать нечего.",
	"This clip has no picture to balance.": "У клипа нет картинки: выравнивать нечего.",
	"Couldn't read the picture of the clip.": "Не удалось прочитать картинку клипа.",
	"Couldn't read frames of this clip.": "Не удалось прочитать кадры клипа.",
};

export const RU_1127_INSP_PATTERNS: Array<[RegExp, string]> = [
	[/^Auto color: exposure (\S+), contrast (\S+), temperature (\S+), tint (\S+)$/, "Автоцвет: экспозиция $1, контраст $2, температура $3, оттенок $4"],
	[/^Auto color applied to (\d+) clips$/, "Автоцвет применён, клипов: $1"],
	[/^Balancing colour(…| \d+%)$/, "Выравниваю цвет$1"],
	[/^Balancing colour (\d+) of (\d+)(…| \d+%)?$/, "Выравниваю цвет: $1 из $2$3"],
];
