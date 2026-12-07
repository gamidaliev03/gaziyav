export const SPEECH_LANGUAGE_NAMES: Record<string, string> = { ru: "russian", en: "english", de: "german", fr: "french", es: "spanish", it: "italian", pt: "portuguese", ja: "japanese", ko: "korean", zh: "chinese" };

const WORDS: Record<string, string[]> = {
	en: ["the", "and", "is", "are", "you", "this", "with", "hello", "welcome"],
	de: ["der", "die", "das", "und", "ist", "nicht", "ich", "mit", "für", "hallo", "welt"],
	fr: ["le", "les", "des", "est", "une", "je", "vous", "bonjour", "monde", "avec", "pour"],
	es: ["el", "los", "las", "es", "una", "hola", "mundo", "con", "para", "que"],
	it: ["il", "gli", "di", "è", "una", "ciao", "mondo", "con", "per", "che"],
	pt: ["o", "a", "os", "as", "e", "é", "um", "uma", "olá", "mundo", "com", "como", "está", "para", "que", "você", "não"],
};

export function detectSpeechLanguage(text: string): string | undefined {
	if (/[぀-ヿ]/u.test(text)) return "ja";
	if (/[가-힯]/u.test(text)) return "ko";
	if (/[Ѐ-ӿ]/u.test(text)) return "ru";
	if (/[一-鿿]/u.test(text)) return "zh";
	const words: string[] = text.toLocaleLowerCase().match(/[a-zà-öø-ÿā-ſ]+/gi) ?? [];
	const scores: Record<string, number> = {};
	for (const [language, hints] of Object.entries(WORDS)) scores[language] = hints.filter((word) => words.includes(word)).length;
	if (/[äöüß]/i.test(text)) scores.de += 3;
	if (/[àâêëîïôûùœ]/i.test(text)) scores.fr += 3;
	if (/[¿¡ñ]/i.test(text)) scores.es += 3;
	if (/[ãõç]/i.test(text)) scores.pt += 3;
	const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
	return best?.[1] ? best[0] : /[a-zà-öø-ÿā-ſ]/i.test(text) ? "en" : undefined;
}
