// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
export const RU_1127_GEN: Record<string, string> = {
	// keys
	"Add a WaveSpeed or kie.ai key: Settings → Services": "Добавьте ключ WaveSpeed или kie.ai: Настройки → Сервисы",
	"Add your WaveSpeed or kie.ai key in Settings → Services.": "Добавьте ключ WaveSpeed или kie.ai: Настройки → Сервисы.",
	"Add your WaveSpeed key first: Settings → Services.": "Сначала добавьте ключ WaveSpeed: Настройки → Сервисы.",
	"Add your kie.ai key first: Settings → Services.": "Сначала добавьте ключ kie.ai: Настройки → Сервисы.",
	// the price
	"Generate · {price}": "Сгенерировать · {price}",
	"Generate · from {price}": "Сгенерировать · от {price}",
	"{cost} for {what}": "{cost}: {what}",
	"Spend {cost}?": "Потратить {cost}?",
	"List price, charged to your own key.": "Цена по прайсу, списывается с вашего ключа.",
	// a model's own inputs
	"Picture to change": "Картинка для правки",
	"Reference clip": "Клип-образец",
	"Another reference clip": "Другой клип-образец",
	"Reference sound": "Звук-образец",
	"Another reference sound": "Другой звук-образец",
	"Pick the picture to change.": "Выберите картинку для правки.",
	"Pick the clip.": "Выберите клип.",
	"Pick the last frame.": "Выберите последний кадр.",
	"{model} takes {n} clips at most.": "{model} берёт не больше {n, plural, one {# клипа} other {# клипов}}.",
	"{model} takes {n} sounds at most.": "{model} берёт не больше {n, plural, one {# звука} other {# звуков}}.",
	"Set «{name}».": "Заполните «{name}».",
	"Several shots": "Несколько планов",
	"Expand the prompt": "Дополнить описание",
	"Web search": "Поиск в интернете",
	"Picture search": "Поиск картинок",
	"File format": "Формат файла",
	"Prompt strength": "Сила описания",
	"Safety check": "Проверка содержания",
	"Still camera": "Неподвижная камера",
	"LoRA (high noise)": "LoRA (сильный шум)",
	"LoRA (low noise)": "LoRA (слабый шум)",
	"link or name": "ссылка или имя",
	// Claude's step in the chat
	"Generating a picture": "Генерирую картинку",
	"Generating a video": "Генерирую видео",
	// WaveSpeed's answers on a job
	"WaveSpeed: the balance is empty. Top it up on wavespeed.ai, then press Retry. Nothing was charged.": "На WaveSpeed кончились деньги. Пополните баланс на wavespeed.ai. Ничего не списано.",
	// (the same two as the server words them while studio/server/errors.ts still renames WaveSpeed)
	"Lipsync service: the balance is empty. Top it up on the service, then press Retry. Nothing was charged.": "На WaveSpeed кончились деньги. Пополните баланс на wavespeed.ai. Ничего не списано.",
	"Add your lipsync service key first: Settings → Services.": "Сначала добавьте ключ WaveSpeed: Настройки → Сервисы.",
	"WaveSpeed didn't accept the key. Check it in Settings → Services.": "WaveSpeed не принял ключ. Проверьте его: Настройки → Сервисы.",
	"WaveSpeed didn't start the job. Press Retry.": "WaveSpeed не запустил задачу.",
	"WaveSpeed finished without a file. Press Retry.": "WaveSpeed закончил без файла.",
	"WaveSpeed couldn't open a file it was sent. Press Retry.": "WaveSpeed не смог открыть отправленный файл.",
	"The picture is no longer known. Pick it again.": "Картинка потерялась. Выберите её снова.",
	"The clip is no longer known. Pick it again.": "Клип потерялся. Выберите его снова.",
	"The sound is no longer known. Pick it again.": "Звук потерялся. Выберите его снова.",
};

export const RU_1127_GEN_PATTERNS: Array<[RegExp, string]> = [
	[/^WaveSpeed is out of money: made on kie\.ai with (.+) for (\$[\d.]+)\.$/, "На WaveSpeed кончились деньги: сделано на kie.ai, $1, $2."],
	[/^WaveSpeed didn't accept these settings: (.+)\.$/, "WaveSpeed не принял настройки: $1."],
	[/^WaveSpeed's content filter refused this: (.+)\. Change the description or the picture and press Retry\. Nothing was charged\.$/, "Фильтр WaveSpeed не пропустил: $1. Измените описание или картинку. Ничего не списано."],
	[/^WaveSpeed didn't finish within (\d+) min\. Press Retry to keep waiting for this job, or pick another model\.$/, "WaveSpeed не уложился в $1 мин. Задача ещё идёт там; можно выбрать другую модель."],
	[/^WaveSpeed never started this job: it stayed in its queue for (\d+) min\. Nothing was charged\. Press Retry, or pick another model\.$/, "WaveSpeed так и не начал: задача простояла в очереди $1 мин. Ничего не списано. Выберите другую модель."],
	[/^There is no video model «(.+)»\. Pick one from the list\.$/, "Нет видеомодели «$1». Выберите из списка."],
	[/^There is no image model «(.+)»\. Pick one from the list\.$/, "Нет модели картинок «$1». Выберите из списка."],
	[/^(WaveSpeed|kie\.ai)'s content filter refused this picture on (.+) at (\d\d:\d\d): it isn't sent again \(nothing was spent\)\. Use another picture, or another model\.$/, "Фильтр $1 не пропустил эту картинку на $2 в $3: повторно она не отправляется, ничего не потрачено. Возьмите другую картинку или модель."],
];
