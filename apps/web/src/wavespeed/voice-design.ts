const LANGUAGES: Record<string, string> = {
	chinese: "Chinese",
	english: "English",
	japanese: "Japanese",
	korean: "Korean",
	german: "German",
	french: "French",
	russian: "Russian",
	portuguese: "Portuguese",
	spanish: "Spanish",
	italian: "Italian",
};
const GENDERS: Record<string, string> = { female: "female", male: "male" };
const AGES: Record<string, string> = { "young-adult": "young adult", adult: "adult", senior: "older adult" };
const TIMBRES: Record<string, string> = { warm: "warm and rounded", bright: "bright and clear", deep: "deep and resonant", soft: "soft and breathy", husky: "slightly husky" };
const DELIVERIES: Record<string, string> = { calm: "calm, measured delivery", energetic: "energetic, lively delivery", narrative: "natural documentary narration", confident: "confident, articulate delivery" };

const RULE = /^vd-(chinese|english|japanese|korean|german|french|russian|portuguese|spanish|italian)-(female|male)-(young-adult|adult|senior)-(warm|bright|deep|soft|husky)-(calm|energetic|narrative|confident)$/;

export interface VoiceDesignInfo {
	id: string;
	language: string;
	languageName: string;
	gender: string;
	age: string;
	timbre: string;
	delivery: string;
	name: string;
	hint: string;
	instruct: string;
}

export function voiceDesignInfo(id: string | undefined | null): VoiceDesignInfo | null {
	const match = RULE.exec(String(id ?? ""));
	if (!match) return null;
	const [, language, gender, age, timbre, delivery] = match;
	const languageName = LANGUAGES[language];
	const name = `${timbre[0].toUpperCase()}${timbre.slice(1)} ${gender} · ${delivery}`;
	return {
		id: match[0], language, languageName, gender, age, timbre, delivery, name,
		hint: `${languageName} · ${age.replace("-", " ")} · ${timbre} · ${delivery}`,
		instruct: `A ${TIMBRES[timbre]} ${AGES[age]} ${GENDERS[gender]} voice, ${DELIVERIES[delivery]}. Speak natural ${languageName} with clear pronunciation.`,
	};
}
