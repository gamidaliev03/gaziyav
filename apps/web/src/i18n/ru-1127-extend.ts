// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
export const RU_1127_EXTEND: Record<string, string> = {
	// the command and the clip's menu
	"Extend clip": "Продлить клип",
	"Extend clip…": "Продлить клип…",
	"Picture quality…": "Качество картинки…",
	"Remove background…": "Удалить фон…",
	// the small window
	"What happens next": "Что происходит дальше",
	"Write what happens next.": "Напишите, что происходит дальше.",
	"Continues the clip": "Продолжает клип",
	"From the frame": "Из кадра",
	"No models": "Нет моделей",
	"How it joins": "Как встаёт",
	"Push the next clips": "Сдвинуть следующие",
	"Lay on top": "Положить сверху",
	"The piece goes after the playhead; the clips after it move on": "Кусок встаёт после плейхеда, следующие клипы сдвигаются",
	"The piece lies on a track above from the playhead; nothing moves": "Кусок ложится на дорожку выше с плейхеда, ничего не сдвигается",
	"Extend · {price}": "Продлить · {price}",
	"Extend · from {price}": "Продлить · от {price}",
	// the job and its refusals
	"Put the playhead on a video or photo clip": "Поставьте плейхед на видео или фото",
	"Open a project first.": "Сначала откройте проект.",
	"The frame couldn't be read. Move the playhead by a frame.": "Кадр не прочитался. Сдвиньте плейхед на кадр.",
	"This clip's file isn't on this Mac. Pick a model that starts from the frame.": "Файла этого клипа нет на Mac. Выберите модель, которая работает из кадра.",
	"The clip is gone. Right-click a clip on the timeline.": "Клипа уже нет. Нажмите правой кнопкой на клип на таймлайне.",
	"The clip changed during preparation. Try again from the timeline.": "Клип изменился во время подготовки. Запустите продолжение ещё раз с таймлайна.",
	"The timeline changed: the new piece is in the original project's Media.": "Таймлайн изменился. Новый фрагмент сохранён в Медиа исходного проекта.",
	"The clip's track is gone: the new piece is in Media.": "Дорожки клипа уже нет: новый кусок лежит в Медиа.",
	"The model didn't make the piece. Pick another model.": "Модель не сделала кусок. Выберите другую модель.",
};

export const RU_1127_EXTEND_PATTERNS: Array<[RegExp, string]> = [];
