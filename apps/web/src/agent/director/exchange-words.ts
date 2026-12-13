// Manual exchange is available even when there is no connected assistant.
export const exchangeWords = {
	ru: {
		manual: "План из внешнего чата · вручную",
		instructions: "Скопируйте запрос в ChatGPT, Claude или Codex и опишите правку. В нём номера и таймкоды без файлов, имён и текста задания. Чат может быть платным.",
		answer: "Проверим план на устройстве. До подтверждения монтаж не изменится.",
		copyManually: "Буфер обмена недоступен. Выделите и скопируйте запрос ниже.",
		compare: "Исправить и сравнить",
		changeCount: (count: number) => `Отрезков с правками — ${count}.`,
		json: "Не удалось прочитать JSON. Скопируйте план целиком, от первой { до последней }.",
		onePlan: "В ответе несколько блоков. Выберите один план и вставьте только его JSON.",
		fields: "Нужны поля request и shots из примера. Кроме них можно добавить только title.",
		numbers: "Проверьте отрезки. Для каждого нужны только source, from и frames — целые числа без кавычек и повторов.",
		stale: "Этот ответ для другого плана. Скопируйте текущий запрос и отправьте его в чат.",
		source: (id: number) => `Источник №${id} недоступен для монтажа. Укажите в source номер видео или фото с пометкой OK.`,
		start: (id: number, start: number, last: number) => `Видео №${id}. Укажите в from начальный кадр от ${start} до ${last} включительно.`,
		photo: (id: number, from: number) => `Фото №${id} начинается с кадра 0. Заменим ${from} на 0.`,
		trim: (id: number, from: number, count: number, requested: number) =>
			`В видео №${id} с кадра ${from} доступно ${count} из ${requested} кадров.`,
	},
	en: {
		manual: "Plan from external chat · manual",
		instructions: "Paste the prompt into ChatGPT, Claude or Codex and describe the change. It includes source numbers and timing, without files, names or your brief. Chat fees may apply.",
		answer: "We’ll check the plan on this device. Your edit changes only after you confirm.",
		copyManually: "Clipboard unavailable. Select and copy the prompt below.",
		compare: "Fix and compare",
		changeCount: (count: number) => `${count} shots need changes.`,
		json: "Could not read the JSON. Copy the entire plan, from the first { to the last }.",
		onePlan: "The reply has multiple blocks. Choose one plan and paste only its JSON.",
		fields: "Include request and shots as in the example. The only other field allowed is title.",
		numbers: "Each shot needs only source, from and frames. Use whole numbers without quotes or repeated fields.",
		stale: "This reply is for another plan. Copy the current prompt and ask the chat for an updated shot list.",
		source: (id: number) => `Source #${id} is unavailable. Set source to a video or photo number marked OK.`,
		start: (id: number, start: number, last: number) => `Video #${id}. Set from to a start frame between ${start} and ${last} inclusive.`,
		photo: (id: number, from: number) => `Photo #${id} starts at frame 0. Change ${from} to 0.`,
		trim: (id: number, from: number, count: number, requested: number) =>
			`Video #${id} has ${count} of the requested ${requested} frames from frame ${from}.`,
	},
} as const;
