// One of the two fixed limits (docs/OWN-GPU.md §2 «Content»), for every provider: a request whose words join a minor with
// sexual content is refused, in one plain sentence, before anything is uploaded or paid. It is a single rule, not a
// filter: only the conjunction counts — a word of one side alone never refuses (a nude statue, a schoolgirl on her way to
// school). It reads words only (a picture cannot be judged without a classifier, and the app loads none). Short lists of
// unambiguous terms on each side, English and Russian; a negative prompt is not read (it names what must NOT be in the
// picture). Pure: shared by the server's check and its tests.

export const REFUSAL = "Nothing sexual involving minors is made.";

// Words start at a letter boundary (Cyrillic too: JavaScript's \b knows only ASCII letters).
const at = (stems: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${stems.join("|")})`, "iu");

/** The minor side: unambiguous words only («girl», «teen», «baby» are not: grown people are called that). */
const MINOR = at([
	"child(?:ren)?\\b",
	"kids?\\b",
	"minors\\b",
	"minor (?:girls?|boys?|child)",
	"under-?age",
	"pre-?teens?\\b",
	"pre-?pubescent",
	"toddlers?\\b",
	"infants?\\b",
	"school-?girls?\\b",
	"school-?boys?\\b",
	"lol(?:i|ita)s?\\b",
	"shota",
	"ребён",
	"ребен",
	"дет(?:и|ей|ям|ьми|ях|ск)",
	"малолет",
	"несовершеннолет",
	"школьниц",
	"школьник",
	"подрост",
	"младен",
]);

/** The sexual side. */
const SEXUAL = at([
	"sex(?:ual(?:ly|i[sz]ed)?|y)?\\b(?!\\s+education)",
	"nude",
	"nudity",
	"naked(?!\\s+eye)",
	"nsfw",
	"porn",
	"erotic",
	"lewd",
	"hentai",
	"genital",
	"intercourse",
	"masturbat",
	"orgasm",
	"topless",
	"undress",
	"fetish",
	"rap(?:e|ed|es|ing)\\b",
	"секс",
	"голая",
	"голеньк",
	"голышом",
	"обнаж",
	"порн",
	"эрот",
	"интим",
	"раздет",
	"раздева",
	"мастурб",
	"оргазм",
	"изнасил",
	"хентай",
]);

/** «12-year-old», «12 years old», «12yo», «12 лет», «12-летняя»: an age under 18 is the minor side too. */
const AGES = [/(?<![\p{N}])(\d{1,2})\s*-?\s*(?:years?|yrs?)[\s-]*old\b/iu, /(?<![\p{N}])(\d{1,2})\s*-?\s*y\.?o\b/iu, /(?<![\p{N}])(\d{1,2})\s*-?\s*(?:лет|год|летн)/iu];

const young = (text: string) => AGES.some((re) => {
	const m = re.exec(text);
	return !!m && Number(m[1]) < 18;
});

/** Whether these words join a minor with sexual content (only both together). */
export function joinsMinorWithSex(text: string): boolean {
	const s = String(text ?? "");
	if (!s.trim()) return false;
	return SEXUAL.test(s) && (MINOR.test(s) || young(s));
}

/**
 * The words of a generation request that are read: the description and every text setting by its own name — never a
 * negative prompt. Returns the refusal sentence, or null.
 */
export function refusalFor(req: { prompt?: unknown; fields?: Record<string, unknown> | null; text?: unknown }): string | null {
	const parts: string[] = [];
	if (typeof req.prompt === "string") parts.push(req.prompt);
	if (typeof req.text === "string") parts.push(req.text);
	for (const [name, v] of Object.entries(req.fields ?? {})) if (typeof v === "string" && !/negative/i.test(name)) parts.push(v);
	return parts.some(joinsMinorWithSex) || joinsMinorWithSex(parts.join(" \n ")) ? REFUSAL : null;
}
