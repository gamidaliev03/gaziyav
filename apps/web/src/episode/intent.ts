// Keep start-screen routing independent of the renderer and the story collection.
// Pasted labels and dashes may use non-breaking spaces. Keep line breaks as shot boundaries.
const cue = /(?:^[\t\p{Zs}]*(?:[—–-][\t\p{Zs}]+)?|[\t\p{Zs}])(мама|папа|малыш(?:ка)?|реб[её]нок|сын|дочка|дочь|dad|daddy|mom|mum|mommy|mummy|kid|child)[\t\p{Zs}]*[:：][\t\p{Zs}]*|^[\t\p{Zs}]*[—–-](?:[\t\p{Zs}]+|$)/gimu;
export const dialogueCues = (text: string) => [...text.matchAll(cue)];
export const hasLink = (text: string) => /(?:[a-z][\w+.-]*:\/\/|(?:javascript|data|file|blob|mailto):|www\.|\b[\w-]+\.(?:com|net|org|ru|io|app|me)\b)/iu.test(text);

const editing = /(?:смонтир|нарежь|вырежи|обрежь|субтитр|из (?:моих|этого|файлов|записи)|убери (?:пауз|дубл|первый дубль)|найди фразу|распознай|\b(?:trim|cut|footage from|my clips?|subtitles|transcribe|remove the first take)\b)/iu;

export function wantsEpisode(brief: string) {
	if (hasLink(brief)) return false;
	const cues = dialogueCues(brief);
	// "Cut!" inside a character's line is dialogue. Only the brief directs the editor.
	const header = cues.length ? brief.slice(0, cues[0].index) : brief;
	if (editing.test(header)) return false;
	if (/(?:мульт(?:ик|фильм|сериал|аци)|сериал про|семей(?:ство|ку) табурет|без (?:исходников|файлов)|\b(?:animated (?:story|series|short)|cartoon|no footage)\b)/iu.test(header)) return true;
	if (cues.some(marker => marker[1])) return cues.length >= 2;
	return cues.length >= 3 && !editing.test(brief);
}
