// User-facing sentences for the browser WaveSpeed AI client (Russian and English).

export type Lang = "ru" | "en";

export const SENTENCES = {
	"web.previous_provider": { ru: "Эту задачу принял другой сервис. Новая генерация не запускалась. Чтобы начать заново, выберите модель и подтвердите стоимость.", en: "Another service accepted this job. No new generation was started. To start again, choose a model and confirm its price." },
	"web.no_key": { ru: "Подключите API-ключ WaveSpeed в Настройки → Сервисы и нажмите «Повторить».", en: "Connect your WaveSpeed API key in Settings → Services and press Retry." },
	"web.key_refused": { ru: "WaveSpeed не принял ключ: проверьте его в Настройки → Сервисы и нажмите «Повторить».", en: "WaveSpeed didn't accept the key: check it in Settings → Services and press Retry." },
	"web.balance": { ru: "На счёте WaveSpeed недостаточно средств: пополните баланс и нажмите «Повторить» — ничего не списано.", en: "Your WaveSpeed balance is empty: top it up and press Retry — nothing was charged." },
	"web.refused": { ru: "Фильтр безопасности WaveSpeed отклонил запрос: измените описание или возьмите другой кадр.", en: "WaveSpeed's safety filter refused this request: adjust the prompt or pick another frame." },
	"web.invalid": { ru: "WaveSpeed не принял эти параметры: выберите другую модель или настройки и нажмите «Повторить».", en: "WaveSpeed didn't accept these settings: pick another model or option and press Retry." },
	"web.network": { ru: "Нет связи с WaveSpeed: проверьте интернет и нажмите «Повторить» — оплаченное не пропадёт.", en: "Can't reach WaveSpeed: check your connection and press Retry — nothing paid is lost." },
	"web.failed": { ru: "WaveSpeed не справился с задачей: нажмите «Повторить».", en: "WaveSpeed failed this job: press Retry." },
	"web.no_file": { ru: "Генерация завершилась, но файл не скачался: нажмите «Повторить» — второй раз платить не нужно.", en: "Generation finished, but the file didn't download: press Retry — you won't pay twice." },
	"web.cancelled": { ru: "Остановлено: задача отменена.", en: "Stopped: the job was cancelled." },
	"web.closed_before_send": { ru: "Вкладку закрыли до отправки — ничего не оплачено: нажмите «Повторить».", en: "The tab closed before anything was sent — nothing was paid: press Retry." },
	"web.over_limit": { ru: "Дороже согласованной суммы — ничего не отправлено: подтвердите новую цену.", en: "This costs more than agreed — nothing was sent: confirm the new price." },
	"web.prepare": { ru: "Этот браузер не смог подготовить клип: откройте редактор в свежем Chrome или Edge.", en: "This browser couldn't prepare the clip: open the editor in a recent Chrome or Edge." },
	"web.no_video": { ru: "В выбранном клипе нет видео — выберите клип с лицом.", en: "The chosen clip has no video — pick a clip with a face." },
	"web.no_sound": { ru: "В клипе нет звука, чтобы взять голос: выберите готовый голос или клип со звуком.", en: "The clip has no sound to take the voice from: pick a ready voice or a clip with sound." },
	"web.too_short": { ru: "Слишком короткий звук для голоса: нужно хотя бы 3 секунды речи.", en: "The sound is too short for a voice: at least 3 seconds of speech are needed." },
	"web.model_app_only": { ru: "Сохранённая модель недоступна: выберите актуальную модель WaveSpeed из списка.", en: "This saved model is unavailable: pick a current WaveSpeed model from the list." },
	"web.too_long": { ru: "Кусок длиннее, чем берёт модель: выберите кусок короче или другую модель.", en: "The piece is longer than the model takes: pick a shorter piece or another model." },
	"web.unknown_job": { ru: "Эта задача больше не известна странице.", en: "This job is no longer known to the page." },
	"web.no_text": { ru: "Напишите, что должен сказать голос.", en: "Type what the voice should say." },
	"web.voice_gone": { ru: "Этого голоса больше нет в этом браузере — клонируйте его заново в «Мои голоса».", en: "This voice is no longer in this browser — clone it again in My voices." },
	"web.trend_app_only": { ru: "Трендовые эффекты голоса доступны на Mac: выберите готовый голос или свой.", en: "Trending voice presets run in the Mac app: pick a ready voice or one of yours." },
	"web.no_speech": { ru: "В записи не слышно речи — возьмите 10–30 с, где говорит один человек.", en: "No speech found in this recording — use 10–30 s of one person talking." },
	"web.little_speech": { ru: "Здесь слишком мало речи — возьмите 10–30 с, где говорит один человек, чтобы голос был похож.", en: "Too little speech here — use 10–30 s of one person talking, so the voice sounds like them." },
	"web.llm_empty": { ru: "ИИ вернул пустой ответ. Попробуйте ещё раз.", en: "AI returned an empty answer. Try again." },
	"web.llm_length": { ru: "ИИ не уложился в длину ответа. Попробуйте ещё раз.", en: "AI ran out of answer length. Try again." },
	"web.llm_text": { ru: "ИИ не прислал годного текста. Нажмите «Повторить».", en: "AI sent no usable text. Press Retry." },
	"web.empty_chat": { ru: "Пустой разговор.", en: "Empty conversation" },
	"web.busy": { ru: "WaveSpeed сейчас занят (слишком много запросов): подождите немного и нажмите «Повторить».", en: "WaveSpeed is busy right now (rate limited): wait a moment, then press Retry." },
	"web.bad_model": { ru: "Эта модель здесь не предлагается.", en: "This model isn't offered for that." },
} as const satisfies Record<string, Record<Lang, string>>;

export type SentenceKey = keyof typeof SENTENCES;

export const say = (key: SentenceKey, lang: Lang = "ru"): string => SENTENCES[key][lang];

/** Quiet line shown beside lipsync estimate. */
export const APP_CHEAPER: Record<Lang, string> = {
	ru: "оценка по тарифам WaveSpeed; списывается напрямую с вашего ключа",
	en: "estimated from WaveSpeed rates; billed directly to your own key",
};

export class WebLipError extends Error {
	constructor(
		readonly key: SentenceKey,
		readonly details = "",
		readonly paid = false,
	) {
		super(key);
	}
}

export function keyForHttp(status: number, text: string): SentenceKey {
	const bare = status === 422 ? "" : text;
	if (status === 402 || /exhausted[_ ]balance|insufficient (balance|credit|funds)|user is locked|account is locked|top up/i.test(bare)) return "web.balance";
	if (status === 401 || status === 403) return "web.key_refused";
	if (status === 429) return "web.busy";
	if (status === 422 || status === 400) return /content_policy_violation|model_moderated|content polic|safety|flagged|nsfw|moderat/i.test(text) ? "web.refused" : "web.invalid";
	return "web.failed";
}

export function keyOf(error: unknown): SentenceKey {
	if (error instanceof WebLipError) return error.key;
	const name = (error as { name?: string })?.name;
	if (name === "AbortError") return "web.cancelled";
	if (error instanceof TypeError) return "web.network";
	return "web.failed";
}
