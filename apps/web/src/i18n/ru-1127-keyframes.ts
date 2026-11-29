// Russian for the 27.11 list, area «keyframes» (timeline/keyframes/**: the clip's keyframe lanes, the volume line's
// points, the interpolation menu). One file per area so the areas never edit the same table.
// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
export const RU_1127_KEYFRAMES: Record<string, string> = {
	// the clip's disclosure ◆
	"Show keyframes": "Показать ключевые кадры",
	"Hide keyframes": "Скрыть ключевые кадры",
	// the clip's menu: Keyframes ▸ (Keyframes, Show keyframes, Hide keyframes have their lines)
	"Show lane": "Показать дорожку",
	// a lane and its «+»
	"⌥-click to add a keyframe": "⌥-щелчок — добавить ключевой кадр",
	"Add a parameter": "Добавить параметр",
	"Every parameter has its lane": "У каждого параметра уже есть дорожка",
	"BG Color": "Цвет фона",
	"BG Pad X": "Отступ фона X",
	"BG Pad Y": "Отступ фона Y",
	"BG Offset X": "Сдвиг фона X",
	"BG Offset Y": "Сдвиг фона Y",
	// the volume line and a dragged key's value beside the pointer
	"{n} dB": "{n} дБ",
	"⇧ fine": "⇧ точнее",
	"Drag to adjust clip volume · ⌥-click adds a keyframe": "Тяните — меняется громкость клипа · ⌥-щелчок добавляет ключевой кадр",
	// the interpolation menu (a ◆ on the timeline, the inspector's ◆); Linear, Hold, Ease in, Ease out have their lines
	"Interpolation": "Интерполяция",
	"Ease in-out": "Разгон и замедление",
	"Bezier": "Безье",
	// Shortcuts → Other
	"Add a keyframe on a volume line or a keyframe lane": "Добавить ключевой кадр на линии громкости или дорожке ключевых кадров",
	"⌥ Click": "⌥ Щелчок",
	"Copy keyframes while dragging": "Копировать ключевые кадры при перетаскивании",
	"Move a keyframe without snapping": "Двигать ключевой кадр без привязки",
	"⇧ Drag": "⇧ Перетаскивание",
};

export const RU_1127_KEYFRAMES_PATTERNS: Array<[RegExp, string]> = [];
