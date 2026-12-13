import { TTS_MAX_CHARS } from "./tts-models";

export function normalizeVoice(text: string) {
	text = text.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");
	if (text.length > TTS_MAX_CHARS) throw new Error(`Сократите текст до ${TTS_MAX_CHARS} знаков.`);
	if (/\d/.test(text)) throw new Error("Запишите числа словами.");
	text = text.replace(/([аеёиоуыэюя])\u0301/g, "+$1");
	if (/\u0301|\+(?![аеёиоуыэюя])|\+[а-яё]+\+/.test(text)) {
		throw new Error("Поставьте один знак + перед ударной гласной.");
	}
	if (!/[аеёиоуыэюя]/.test(text) || /[^а-яё +,.:;!?«»„“”"'()…–—-]/.test(text)) {
		throw new Error("Введите текст на русском языке без латиницы и специальных символов.");
	}
	if (/[а-яё]{59}/.test(text.replace(/\+/g, ""))) throw new Error("Разделите длинное слово пробелом.");

	return text;
}
