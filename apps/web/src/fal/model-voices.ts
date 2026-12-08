// The speech model's voices and languages, one list for the pickers, server and connector. Modal Qwen3 TTS has nine
// established `own:` speaker ids and ten languages; a model outside its platform has neither. The broader language table
// and legacy prefixes remain only so old saved records and refusal messages can still be read. Shared by page and server.
import { platformOf, type VoicePlatformId } from "../wavespeed/voice-platforms";

export { EL_PREFIX, MM_PREFIX } from "../wavespeed/voice-platforms";

export interface Lang {
	/** ISO 639-1 where there is one (yue: Cantonese). */
	code: string;
	/** Legacy language_boost spelling, retained for old saved records. */
	boost: string;
	ru: string;
	en: string;
}

/** Language names used by Qwen and by legacy saved jobs; languagesOf() narrows this list to the model's own enum. */
export const LANGS: Lang[] = [
	{ code: "en", boost: "English", ru: "Английский", en: "English" },
	{ code: "ru", boost: "Russian", ru: "Русский", en: "Russian" },
	{ code: "zh", boost: "Chinese", ru: "Китайский", en: "Chinese" },
	{ code: "yue", boost: "Chinese,Yue", ru: "Кантонский", en: "Cantonese" },
	{ code: "es", boost: "Spanish", ru: "Испанский", en: "Spanish" },
	{ code: "pt", boost: "Portuguese", ru: "Португальский", en: "Portuguese" },
	{ code: "fr", boost: "French", ru: "Французский", en: "French" },
	{ code: "de", boost: "German", ru: "Немецкий", en: "German" },
	{ code: "it", boost: "Italian", ru: "Итальянский", en: "Italian" },
	{ code: "ja", boost: "Japanese", ru: "Японский", en: "Japanese" },
	{ code: "ko", boost: "Korean", ru: "Корейский", en: "Korean" },
	{ code: "ar", boost: "Arabic", ru: "Арабский", en: "Arabic" },
	{ code: "tr", boost: "Turkish", ru: "Турецкий", en: "Turkish" },
	{ code: "uk", boost: "Ukrainian", ru: "Украинский", en: "Ukrainian" },
	{ code: "vi", boost: "Vietnamese", ru: "Вьетнамский", en: "Vietnamese" },
	{ code: "id", boost: "Indonesian", ru: "Индонезийский", en: "Indonesian" },
	{ code: "th", boost: "Thai", ru: "Тайский", en: "Thai" },
	{ code: "hi", boost: "Hindi", ru: "Хинди", en: "Hindi" },
	{ code: "nl", boost: "Dutch", ru: "Нидерландский", en: "Dutch" },
	{ code: "pl", boost: "Polish", ru: "Польский", en: "Polish" },
	{ code: "ro", boost: "Romanian", ru: "Румынский", en: "Romanian" },
	{ code: "el", boost: "Greek", ru: "Греческий", en: "Greek" },
	{ code: "cs", boost: "Czech", ru: "Чешский", en: "Czech" },
	{ code: "fi", boost: "Finnish", ru: "Финский", en: "Finnish" },
	{ code: "bg", boost: "Bulgarian", ru: "Болгарский", en: "Bulgarian" },
	{ code: "da", boost: "Danish", ru: "Датский", en: "Danish" },
	{ code: "he", boost: "Hebrew", ru: "Иврит", en: "Hebrew" },
	{ code: "ms", boost: "Malay", ru: "Малайский", en: "Malay" },
	{ code: "sk", boost: "Slovak", ru: "Словацкий", en: "Slovak" },
	{ code: "sv", boost: "Swedish", ru: "Шведский", en: "Swedish" },
	{ code: "hr", boost: "Croatian", ru: "Хорватский", en: "Croatian" },
	{ code: "hu", boost: "Hungarian", ru: "Венгерский", en: "Hungarian" },
	{ code: "no", boost: "Norwegian", ru: "Норвежский", en: "Norwegian" },
	{ code: "sl", boost: "Slovenian", ru: "Словенский", en: "Slovenian" },
	{ code: "ca", boost: "Catalan", ru: "Каталанский", en: "Catalan" },
	{ code: "nn", boost: "Nynorsk", ru: "Норвежский (нюнорск)", en: "Norwegian Nynorsk" },
	{ code: "af", boost: "Afrikaans", ru: "Африкаанс", en: "Afrikaans" },
	{ code: "fa", boost: "Persian", ru: "Персидский", en: "Persian" },
	{ code: "fil", boost: "Filipino", ru: "Филиппинский", en: "Filipino" },
	{ code: "ta", boost: "Tamil", ru: "Тамильский", en: "Tamil" },
];


export const langByCode = (code: string | undefined): Lang | undefined => LANGS.find((l) => l.code === code);
export const langByBoost = (boost: string | undefined): Lang | undefined => LANGS.find((l) => l.boost === boost);
/** A language by its ISO code or its name («ru», «Russian», «русский»): what a job is told to speak. */
export function langByWord(word: string | undefined): Lang | undefined {
	const w = String(word ?? "").trim().toLowerCase();
	if (!w || w === "auto") return undefined;
	return LANGS.find((l) => l.code === w || l.en.toLowerCase() === w || l.ru.toLowerCase() === w || l.boost.toLowerCase() === w);
}

export interface ModelVoice {
	/** The picker's card id. */
	id: string;
	/** What the model is sent. */
	voice: string;
	name: string;
	/** One line about the voice, when the list has one. */
	tone?: string;
	platform: VoicePlatformId;
}

/** The languages a model takes (Auto is always offered beside them); none: the model has no language field. */
export function languagesOf(modelId: string): Lang[] {
	const values = platformOf(modelId)?.language?.values;
	return values ? LANGS.filter((l) => l.code in values) : [];
}

/** The language displayed and sent when reopening settings or changing speech models. */
export function compatibleSpeechLanguage(modelId: string, value?: string): string {
	const code = langByWord(value)?.code;
	return code && platformOf(modelId)?.language?.values[code] ? code : "auto";
}

/** Whether this speech model has an explicit language field. */
export const takesLanguage = (modelId: string): boolean => !!platformOf(modelId)?.language;

/** The ready voices a model offers itself: its platform's, and no other platform's. */
export function voicesOf(modelId: string): ModelVoice[] {
	const platform = platformOf(modelId);
	return platform ? platform.voices.map((v) => ({ ...v, platform: platform.id })) : [];
}
