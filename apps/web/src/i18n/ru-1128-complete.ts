// Russian for the completeness reds of 1.0.75 (WISHES 150 / 158, docs/maps-1127/wish-check.md «Final gate on v75e1»):
// the track header's menu, a Media item's file rows, a text's Translate…, the crop rows, the canvas Voice node, the
// panels' error line. One file per area so the areas never edit the same table.
export const RU_1128_COMPLETE: Record<string, string> = {
	// the track header (complete/track-menu.tsx)
	"Rename track…": "Переименовать дорожку…",
	"Rename track": "Переименовать дорожку",
	"Add track": "Добавить дорожку",
	"Delete track": "Удалить дорожку",
	"The main track stays": "Основная дорожка остаётся",
	// a Media item (complete/media-file-rows.tsx, media-actions.ts)
	"Rename…": "Переименовать…",
	"Replace file…": "Заменить файл…",
	"Replacing the file…": "Заменяем файл…",
	"Couldn't replace the file.": "Не удалось заменить файл.",
	"The app made this file: it is kept inside the project (Save a copy… puts it in a folder)":
		"Этот файл сделало приложение: он хранится в проекте («Сохранить копию…» положит его в папку)",
	"This file is no longer in Media.": "Этого файла больше нет в Медиа.",
	"This file can't be read.": "Этот файл не читается.",
	"Pick a video to replace this one.": "Выберите видео на замену.",
	"Pick a picture to replace this one.": "Выберите картинку на замену.",
	"Pick a sound to replace this one.": "Выберите звук на замену.",
	"The new file is shorter than the timeline uses: it needs at least {s} s.":
		"Новый файл короче, чем его использует таймлайн: нужно не меньше {s} с.",
	"Couldn't store the new file.": "Не удалось сохранить новый файл.",
	// the crop (complete/crop-section.tsx, crop-param-defs.ts)
	Cropping: "Кадрирование",
	"Left side": "Слева",
	"Right side": "Справа",
	"Top side": "Сверху",
	"Bottom side": "Снизу",
	"Crop window": "Окно кадрирования",
	"Crop left": "Обрезка слева",
	"Crop top": "Обрезка сверху",
	"Crop width": "Ширина кадра",
	"Crop height": "Высота кадра",
	// a text's Translate… (complete/translate-text.tsx): the one language of its list without a Russian name
	Uzbek: "Узбекский",
	// the canvas's wires and React Flow's own hidden lines, for a screen reader (nodes/components/board.tsx)
	"Wire from «{from}» to «{to}»": "Провод от «{from}» к «{to}»",
	"Press Enter or Space to select a node, Escape to cancel.": "Enter или пробел — выбрать ноду, Esc — отмена.",
	"Press Enter or Space to select a wire, Escape to cancel.": "Enter или пробел — выбрать провод, Esc — отмена.",
	"The node moved: {x}, {y}": "Нода сдвинута: {x}, {y}",
	Port: "Порт",
	// the Lipsync window on the own card (studio/components/lipsync-view.tsx)
	"Add the Vast.ai key first": "Сначала добавьте ключ Vast.ai",
	"The own card runs on your Vast.ai key.": "Своя карта работает на вашем ключе Vast.ai.",
	// the panels' error line (reliability/panel-error-boundary.tsx)
	"Claude chat": "Чат Claude",
};

export const RU_1128_COMPLETE_PATTERNS: Array<[RegExp, string]> = [];
