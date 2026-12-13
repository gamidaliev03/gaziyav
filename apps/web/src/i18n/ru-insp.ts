// Russian text of the inspector's one list (night 12.11, the inspector department), keyed by the English source text
// like ru.ts.
import { RU_INSPECTOR_INPUT } from "./ru-inspector-input";

export const RU_INSP: Record<string, string> = {
	...RU_INSPECTOR_INPUT,
	// the sound: clean-up, then the applied audio effects
	"Clean up": "Очистка звука",
	"Add audio effect": "Добавить аудиоэффект",
	"Remove {name}": "Удалить: {name}",
	// a keyed property: ‹ ◆ ›
	"Previous keyframe": "Предыдущий ключ",
	"Next keyframe": "Следующий ключ",
	// the advanced rows of a section
	Less: "Меньше",
	"Blend mode": "Режим наложения",
	"Box width": "Ширина поля",
	"Crop…": "Кадрировать…",
	// an effect's fx and its menu
	"Turn off": "Выключить",
	"Turn on": "Включить",
	"Apply to selected clips": "Применить к выделенным клипам",
	"Apply to all clips on the track": "Применить ко всем клипам дорожки",
	"Copy effect": "Копировать эффект",
	"Effect pasted to the selected clips": "Эффект вставлен в выделенные клипы",
	"No other clips on this track": "На этой дорожке больше нет клипов",
};
