// Russian strings for the Lip Sync panel.
// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
export const RU_1127_LIPSYNC: Record<string, string> = {
	"The AI agent needs a WaveSpeed key: Settings → Services.": "ИИ-агенту нужен ключ WaveSpeed: Настройки → Сервисы.",
	"Add your WaveSpeed key first": "Сначала добавьте ключ WaveSpeed",
	"Lipsync and voices run on your WaveSpeed key.": "Липсинк и голоса работают на вашем ключе WaveSpeed.",
	// the window, top to bottom
	Words: "Слова",
	Recording: "Запись",
	"Choose video for Lipsync": "Выбрать видео для липсинка",
	"Source video": "Исходное видео",
	"This audio file is not available any more. Import it again.": "Аудиофайл недоступен. Импортируйте его снова.",
	"Sound from timeline": "Звук с таймлайна",
	"Selected voice": "Выбранный голос",
	"Result destination": "Куда попадёт результат",
	"Preview in Lipsync": "Предпросмотр в липсинке",
	"Choose a recording": "Выберите запись",
	"Preparing the recording…": "Подготавливаем запись…",
	"Choose another model": "Выбрать другую модель",
	"Show the original take": "Показать исходный дубль",
	"The original take is unavailable.": "Исходный дубль недоступен.",
	"The photo will become a {s}-second clip.": "Фото станет клипом длительностью {s} с.",
	"Play the clip": "Воспроизвести клип",
	"Insert and shift": "Вставить со сдвигом",
	"Only Media": "Только в Медиа",
	"Into Media · the timeline stays as it is": "В Медиа · таймлайн не меняется",
	"Sent: {s} of video": "Отправится: {s} видео",
	"Sample by {model}": "Пробу делает {model}",
	"Sample seconds aren’t paid twice": "Секунды пробы не оплачиваются дважды",
	// the run's own lines (no provider named)
	"Lipsync · {model}": "Липсинк · {model}",
	Voicing: "Озвучка",
	"in the queue · {n} ahead": "в очереди · впереди {n}",
	"The provider didn't finish within {time}. The job was cancelled.": "Сервис не закончил за {time}. Задача отменена.",
	"The provider didn't finish in time. The job was cancelled.": "Сервис не закончил вовремя. Задача отменена.",
	"The provider stopped answering {time} ago. The job may still finish; a retry is not charged twice.": "Сервис не отвечает уже {time}. Задача может доделаться; повтор второй раз не спишется.",
	"The provider stopped the job.": "Сервис остановил задачу.",
	"The provider answered with an error. Nothing was lost.": "Сервис ответил ошибкой. Ничего не потеряно.",
	"The step didn't finish within {time}. Nothing was lost.": "Шаг не закончился за {time}. Ничего не потеряно.",
	"Lipsync produced no video.": "Липсинк не вернул видео.",
	"The lipsync costs {sum} — more than agreed. Nothing was sent.": "Липсинк стоит {sum} — больше согласованного. Ничего не отправлено.",
	"The lipsync needs a budget of {sum}. Check the new price or shorten the clip.": "Для липсинка нужен лимит {sum}. Проверьте новую цену или сократите клип.",
	"Done: {name} is in Media.": "Готово: {name} в Медиа.",
	// the lipsync models of the WaveSpeed catalog (wavespeed/catalog.ts)
	"Good lips for cents": "Хорошие губы за центы",
	"Realistic, billed by the length of the speech": "Реалистично, цена по длине речи",
	// an estimate before the voice is made: an upper bound (the bill follows the real speech)
	"up to {price}": "до {price}",
	"Resume Lipsync": "Продолжить липсинк",
	"≈ {p} per short line": "≈ {p} за короткую реплику",
};

export const RU_1127_LIPSYNC_PATTERNS: Array<[RegExp, string]> = [
	// the run's done line of «Only Media» (a file name inside)
	[/^Done: (.+) is in Media\.$/, "Готово: $1 в Медиа."],
];
