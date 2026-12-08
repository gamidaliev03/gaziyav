// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
export const RU_1127_MEDIA: Record<string, string> = {
	// Media by kind (110): the headings inside the list, the switch and the sort in «View and sort»
	Photos: "Фото",
	"Group by kind": "Группировать по типу",
	"By kind": "По типу",
	"Date modified": "Дата изменения",
	"Source or result": "Источник или результат",
	"Search media and web images": "Поиск медиа и картинок в интернете",
	"Search project media": "Поиск по проекту",
	"Back to project search": "Вернуться к поиску по проекту",
	"Search for images and clips on the web": "Найдите фото и видео в интернете",
	Relevance: "По релевантности",
	// web pictures dragged onto the timeline (112)
	"{n} pictures": "{n, plural, one {# картинка} few {# картинки} other {# картинок}}",
	"The picture could not be fetched.": "Картинка не загрузилась.",
	"The pictures could not be fetched.": "Картинки не загрузились.",
	"Not fetched: {n} of {m} pictures.": "Не загрузились картинки: {n} из {m}.",
	"Not enough disk space for the picture.": "Для картинки не хватает места на диске.",
	"The picture was not added.": "Картинка не добавлена.",
};

export const RU_1127_MEDIA_PATTERNS: Array<[RegExp, string]> = [];
