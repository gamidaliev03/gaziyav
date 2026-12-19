// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
import { LANGS } from "../fal/model-voices";

export const RU_1127_VOICES: Record<string, string> = {
	// «＋ Add voice»: the list's last row and its one dialog
	"Add voice": "Добавить голос",
	"For {platform} voice models": "Для моделей {platform}",
	"From the timeline": "С таймлайна",
	"10–30 s of one person talking": "10–30 с речи одного человека",
	"On {platform} adding a voice is free.": "На {platform} голос добавляется бесплатно.",
	"A clone on {platform} costs {price}, more than a dollar, once per voice.": "Клон на {platform} стоит {price} — больше доллара. Платится один раз за голос.",
	"A clone on {platform} costs {price}, once per voice.": "Клон на {platform} стоит {price}, один раз за голос.",
	"Clone for {price}": "Клонировать за {price}",
	"Select the clip on the timeline first": "Сначала выделите клип на таймлайне",
	"This clip has no sound of its own.": "У этого клипа нет своего звука.",
	"This file is not available any more. Import it again.": "Файл больше недоступен. Импортируйте его заново.",
	"The voice wasn't added.": "Голос не добавлен.",
	"Training the voice on WaveSpeed": "Обучаем голос на WaveSpeed",
	"taking the voice from the sample": "берём голос из образца",
	"No speech found in this recording — use 10–30 s of one person talking.": "В записи не слышно речи — нужно 10–30 с, где говорит один человек.",
	"The voice sample is too short to clone: take at least 10 s of the person speaking.": "Образец слишком короткий: нужно хотя бы 10 с речи.",
	// the Voice tab
	"Add your WaveSpeed key to voice text.": "Добавьте ключ WaveSpeed, чтобы озвучивать текст.",
	"Voicing the text on WaveSpeed": "Озвучиваем текст на WaveSpeed",
	"voicing on WaveSpeed": "озвучиваем на WaveSpeed",
	// a refusal with no name in it
	"This voice is no longer on this Mac. Choose another voice.": "Этого голоса больше нет на этом Mac. Выберите другой.",
	// the ready voices' one line (MiniMax)
	"Man · smooth": "Мужской · бархатный",
	"Man · bold": "Мужской · смелый",
	"Woman · upbeat": "Женский · бодрый",
	"Woman · gentle": "Женский · нежный",
	"Woman · solemn": "Женский · строгий",
	Boy: "Мальчик",
	Girl: "Девочка",
	Commanding: "Властный",
	// the speech models' notes
	"Nine voices, 10 languages, your own voice for free": "Девять голосов, 10 языков, свой голос бесплатно",
	"The cheapest MiniMax, 40 languages": "Самый дешёвый MiniMax, 40 языков",
	"HD sound, 40 languages": "HD-звук, 40 языков",
	"Natural and fast, 40 languages": "Естественно и быстро, 40 языков",
	"The newest MiniMax, fast": "Новейший MiniMax, быстрый",
	"The newest MiniMax, HD sound": "Новейший MiniMax, HD-звук",
	"41 voices": "41 голос",
	"41 voices, tags like [whispering]": "41 голос, теги вроде [whispering]",
	"41 voices, tags like [pause]": "41 голос, теги вроде [pause]",
	"Your voice from a sample, no fee: it is part of the speech price": "Ваш голос по образцу, без доплаты: входит в цену озвучки",
	"Once per voice; it speaks on every MiniMax model afterwards": "Один раз за голос; потом он говорит на любой модели MiniMax",
	// Modal voice and lipsync execution
	"The first ▶ generates the sample, then it's kept on this Mac": "Первый ▶ создаёт образец и сохраняет его на этом Mac",
	"Most play at once; the rest are generated on the first ▶, then kept": "Большинство звучит сразу; остальные создаются при первом ▶ и сохраняются",
	"Connect Modal first: Settings → Services.": "Подключите Modal: Настройки → Сервисы.",
	"voicing on Modal": "озвучиваем в Modal",
	"sending the piece to Modal": "отправляем фрагмент в Modal",
};

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The server's refusals (wavespeed/voice-rules.ts VOICE_REFUSALS): one sentence each, with the names in them.
export const RU_1127_VOICES_PATTERNS: Array<[RegExp, string]> = [
	[/^«(.+)» is a (.+) voice\. Switch the voice model to (.+), or choose a (.+) voice\.$/, "«$1» — голос $2. Переключите модель голоса на $3 или выберите голос $4."],
	[/^«(.+)» is a (.+) voice\. Switch the voice model to (.+), or add the voice again for (.+)\.$/, "«$1» — голос $2. Переключите модель голоса на $3 или добавьте голос заново для $4."],
	[/^(.+) has no voice «(.+)»\. Choose a voice from its list\.$/, "У $1 нет голоса «$2». Выберите голос из списка."],
	[/^«(.+)» has no trained voice\. Add the voice again\.$/, "Голос «$1» не обучен. Добавьте его заново."],
	[/^(.+) makes no voices\. Choose a voice model: (.+)\.$/, "$1 не озвучивает. Выберите модель голоса: $2."],
	[/^There is no voice model «(.+)»\. Choose one of: (.+)\.$/, "Модели голоса «$1» нет. Есть: $2."],
	[/^(.+) has no voice cloning\. To add your voice, choose a voice model that has it\.$/, "У $1 нет клонирования голоса. Чтобы добавить свой голос, выберите модель, где оно есть."],
	[/^Cloning a voice on (.+) costs (\$[\d.]+), once per voice\. Confirm the price to go on\.$/, "Клон голоса на $1 стоит $2, один раз за голос. Подтвердите цену, чтобы продолжить."],
	[/^Cloning a voice on (.+) now costs (\$[\d.]+)\. Check the price and press the button again\.$/, "Клон голоса на $1 теперь стоит $2. Проверьте цену и нажмите кнопку ещё раз."],
	[/^Only (\d+) s of speech here — use 10–30 s of one person talking, so the voice sounds like them\.$/, "Здесь только $1 с речи — нужно 10–30 с, где говорит один человек, иначе голос не будет похож."],
	[/^(.+) on Modal reads a saved voice sample for each speech job; standalone voice training is not available\.$/, "$1 в Modal использует сохранённый образец голоса при каждой озвучке; отдельное обучение голоса недоступно."],
	[/^There is no Modal lipsync model «(.+)»\. Choose a model from the Modal catalog\.$/, "Модели lipsync «$1» нет в Modal. Выберите модель из каталога Modal."],
	[/^Modal has no lipsync model for (.+)\.$/, "В Modal нет модели lipsync для $1."],
	[/^(.+) on Modal does not support a seed\. Run another take without a seed\.$/, "$1 в Modal не поддерживает seed. Запустите другой дубль без seed."],
	[/^(.+) on Modal does not support lip guidance\.$/, "$1 в Modal не поддерживает настройку lip guidance."],
	[/^(.+) on Modal does not support Sync length modes\. Choose the length in the editor\.$/, "$1 в Modal не поддерживает режимы длины Sync. Выберите длину в редакторе."],
	// a language the model has no word for: the language by its Russian name
	...LANGS.map((l): [RegExp, string] => [new RegExp(`^(.+) has no ${literal(l.en)} language\\. Choose another language or another voice model\\.$`), `У модели $1 нет языка: ${l.ru.toLowerCase()}. Выберите другой язык или другую модель голоса.`]),
	[/^(.+) has no (.+) language\. Choose another language or another voice model\.$/, "У модели $1 нет языка «$2». Выберите другой язык или другую модель голоса."],
];
