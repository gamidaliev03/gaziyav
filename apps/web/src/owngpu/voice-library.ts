// description by Qwen3-TTS VoiceDesign — no real person's voice is cloned. Each voice's short reference sample is made
// once on a card (POST /api/own/voice-library/make) and kept with the app; that sample then drives the voice-from-a-
// sample models (Qwen3 Base, Chatterbox Multilingual) so the voice reads any text. Pure data + paths: no network here.

export interface LibraryVoice {
	/** Stable id: the picker's `own:lib:<id>`, the sample's file name. */
	id: string;
	/** ISO language of the sample and its main language. */
	lang: string;
	name: string;
	gender: "male" | "female";
	/** The picker's one line (English; its Russian is in i18n/ru-1127-owngpu.ts). */
	tone: string;
	/** What VoiceDesign is told (English, the model's own wording). */
	instruct: string;
	/** The sample's line, in its language. */
	line: string;
}

const RU_LINE = "Привет! Сегодня я расскажу вам одну короткую историю — слушайте внимательно, будет интересно.";
const EN_LINE = "Hi there! Today I'm going to tell you a short story — stay with me, it's worth it.";

const voiceRu = (id: string, name: string, gender: LibraryVoice["gender"], tone: string, instruct: string): LibraryVoice => ({ id, lang: "ru", name, gender, tone, instruct, line: RU_LINE });
const voiceEn = (id: string, name: string, gender: LibraryVoice["gender"], tone: string, instruct: string): LibraryVoice => ({ id, lang: "en", name, gender, tone, instruct, line: EN_LINE });

export const VOICE_LIBRARY: LibraryVoice[] = [
	// Russian first
	voiceRu("ru-narrator-m", "Андрей", "male", "Man · narrator, deep", "A Russian man in his forties, deep warm baritone, calm and measured, documentary narrator, clear diction"),
	voiceRu("ru-narrator-f", "Ольга", "female", "Woman · narrator, warm", "A Russian woman in her thirties, warm soft alto, calm storytelling pace, audiobook narrator"),
	voiceRu("ru-ad-m", "Максим", "male", "Man · ad, energetic", "A young Russian man in his twenties, bright energetic voice, fast upbeat advertising delivery, smiling tone"),
	voiceRu("ru-ad-f", "Алина", "female", "Woman · ad, bright", "A young Russian woman in her twenties, bright clear voice, lively and friendly, commercial voice-over"),
	voiceRu("ru-news-m", "Дмитрий", "male", "Man · news, firm", "A Russian male news anchor in his forties, firm confident voice, neutral professional delivery"),
	voiceRu("ru-news-f", "Екатерина", "female", "Woman · news, crisp", "A Russian female news anchor in her thirties, crisp confident voice, steady professional pace"),
	voiceRu("ru-calm-m", "Илья", "male", "Man · calm, soft", "A Russian man in his thirties, soft gentle voice, slow and relaxed, meditation guide"),
	voiceRu("ru-calm-f", "Мария", "female", "Woman · calm, gentle", "A Russian woman in her thirties, gentle breathy voice, slow soothing pace, relaxing"),
	voiceRu("ru-young-m", "Кирилл", "male", "Young man · casual", "A Russian young man about twenty, casual relaxed voice, friendly vlogger tone"),
	voiceRu("ru-young-f", "Соня", "female", "Young woman · cheerful", "A Russian young woman about twenty, cheerful playful voice, quick and expressive, social media style"),
	voiceRu("ru-old-m", "Виктор", "male", "Old man · wise", "An elderly Russian man about seventy, slightly hoarse low voice, slow and wise, grandfather telling a tale"),
	voiceRu("ru-old-f", "Галина", "female", "Old woman · kind", "An elderly Russian woman about seventy, kind warm voice, slow, a grandmother telling a story"),
	voiceRu("ru-epic-m", "Святослав", "male", "Man · epic trailer", "A Russian man with a very deep powerful bass, dramatic slow epic movie trailer delivery"),
	voiceRu("ru-teacher-f", "Наталья", "female", "Woman · teacher, clear", "A Russian woman in her forties, clear articulate voice, patient explaining tone, teacher"),
	voiceRu("ru-sport-m", "Артём", "male", "Man · sport, excited", "A Russian male sports commentator, loud excited fast voice, high energy"),
	voiceRu("ru-whisper-f", "Вера", "female", "Woman · whisper, intimate", "A Russian woman speaking in a soft close whisper, intimate ASMR style, slow"),
	voiceRu("ru-cartoon", "Тошка", "male", "Cartoon · child-like", "A high bright cartoon character voice, playful and squeaky, designed animated voice, not a real child"),
	voiceRu("ru-business-m", "Олег", "male", "Man · business", "A Russian businessman in his forties, confident medium voice, persuasive presentation pace"),
	voiceRu("ru-radio-f", "Ирина", "female", "Woman · radio host", "A Russian female radio host, warm smooth voice with a smile, relaxed evening show"),
	voiceRu("ru-rough-m", "Борис", "male", "Man · rough, gritty", "A Russian man in his fifties, rough gritty low voice, tough and serious"),
	// English
	voiceEn("en-narrator-m", "James", "male", "Man · narrator", "An American man in his forties, deep warm narrator voice, calm documentary delivery"),
	voiceEn("en-narrator-f", "Emma", "female", "Woman · narrator", "A British woman in her thirties, warm clear voice, gentle audiobook pacing"),
	voiceEn("en-ad-m", "Tyler", "male", "Man · ad, upbeat", "A young American man, bright upbeat commercial voice, energetic and friendly"),
	voiceEn("en-ad-f", "Chloe", "female", "Woman · ad, bright", "A young American woman, bright cheerful commercial voice, lively"),
	voiceEn("en-trailer-m", "Victor", "male", "Man · trailer", "A man with a very deep powerful voice, dramatic movie trailer delivery"),
	voiceEn("en-calm-f", "Lily", "female", "Woman · calm", "A woman with a soft soothing voice, slow relaxed meditation guide"),
	// other languages the clone models speak
	{ id: "de-m", lang: "de", name: "Lukas", gender: "male", tone: "Man · German, clear", instruct: "A German man in his thirties, clear friendly voice, natural pace", line: "Hallo! Heute erzähle ich euch eine kurze Geschichte — hört gut zu." },
	{ id: "es-f", lang: "es", name: "Lucía", gender: "female", tone: "Woman · Spanish, warm", instruct: "A Spanish woman in her thirties, warm expressive voice, lively", line: "¡Hola! Hoy os voy a contar una historia corta — escuchad con atención." },
	{ id: "fr-f", lang: "fr", name: "Camille", gender: "female", tone: "Woman · French, soft", instruct: "A French woman in her thirties, soft elegant voice, calm", line: "Bonjour ! Aujourd'hui, je vais vous raconter une petite histoire." },
	{ id: "it-m", lang: "it", name: "Marco", gender: "male", tone: "Man · Italian, lively", instruct: "An Italian man in his thirties, lively warm voice, expressive", line: "Ciao! Oggi vi racconto una breve storia — ascoltate bene." },
	{ id: "pt-f", lang: "pt", name: "Beatriz", gender: "female", tone: "Woman · Portuguese, bright", instruct: "A Brazilian Portuguese woman in her twenties, bright friendly voice", line: "Olá! Hoje vou contar uma pequena história para vocês." },
	{ id: "ja-f", lang: "ja", name: "Yui", gender: "female", tone: "Woman · Japanese, gentle", instruct: "A Japanese woman in her twenties, gentle clear voice, polite", line: "こんにちは！今日は短いお話をしますね。" },
	{ id: "ko-m", lang: "ko", name: "Minho", gender: "male", tone: "Man · Korean, calm", instruct: "A Korean man in his thirties, calm warm voice, clear", line: "안녕하세요! 오늘은 짧은 이야기를 들려드릴게요." },
	{ id: "zh-f", lang: "zh", name: "Lin", gender: "female", tone: "Woman · Chinese, clear", instruct: "A Chinese woman in her thirties, clear pleasant voice, natural pace", line: "大家好！今天我给你们讲一个小故事。" },
];

export const libraryVoice = (id: string): LibraryVoice | undefined => VOICE_LIBRARY.find((v) => v.id === id);
/** The picker's id of a library voice, and back. */
export const LIB_PREFIX = "own:lib:";
export const libIdOf = (voice: string | undefined): string | null => (voice?.startsWith(LIB_PREFIX) ? voice.slice(LIB_PREFIX.length) : voice?.startsWith("lib:") ? voice.slice(4) : null);
