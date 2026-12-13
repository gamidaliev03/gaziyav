import { dialogueCues, hasLink } from "./intent";
import type { Action, Role, Scene } from "./plan";

function speaker(name: string | undefined, previous?: Role): Role {
	if (!name) return previous === "kid" ? "mom" : "kid";
	if (/^(?:мама|m[ou]m)/iu.test(name)) return "mom";
	if (/^(?:папа|dad)/iu.test(name)) return "dad";
	return "kid";
}

function direction(line: string, index: number, last: boolean): Action {
	const text = line.toLowerCase().replace(/ё/g, "е");
	if (/танц|пляш|пляс|\b(?:danc\w*|boogie)\b/.test(text)) return "dance";
	if (/беж|беги|гонк|догон|наперегонки|\b(?:run|running|race|chase|catch up)\b/.test(text)) return "race";
	if (/пряч|спрят|прятк|тихо|тсс|\b(?:hide|hiding|hidden|shh)\b/.test(text)) return "hide";
	if (/пирамид|башн|друг на друга|на плечи|\b(?:tower|stack|climb)\b/.test(text)) return "stack";
	if (/прыг|скач|подскок|поймал|\b(?:jump\w*|bounce|hop|caught)\b/.test(text)) return "jump";
	if (last || /домой|спать|\b(?:home|bedtime)\b/.test(text)) return "home";
	if (!index || line.endsWith("?")) return "gather";
	return line.endsWith("!") ? "jump" : "gather";
}

function lengthInSeconds(line: string, last: boolean) {
	const pauses = (line.match(/[,;:…]|[?!.](?=\s)/g) ?? []).length;
	const tenths = Math.round(6 + Array.from(line).length * 0.78 + pauses * 2 + (last ? 4 : 0));
	return Math.max(14, Math.min(60, tenths)) / 10;
}

/** Text preceding the first speaker or dash is direction. Everything after it belongs to a shot. */
export function dialogue(brief: string, ru: boolean) {
	if (hasLink(brief)) throw new Error(ru ? "Уберите ссылки из сюжета и реплик." : "Remove links from the brief and dialogue.");
	const cues = dialogueCues(brief);
	if (!cues.length) return null;
	if (cues.length < 3 || cues.length > 8) throw new Error(ru
		? `Найдено реплик — ${cues.length}. Нужно от 3 до 8. Укажите героя или начните строку с тире.`
		: `Found ${cues.length} lines. Use 3–8, each with a speaker or a leading dash.`);
	const header = brief.slice(0, cues[0].index).trim();
	if (/^(?:бабушка|дедушка|автор|ведущий|рассказчик|narrator|grandma|grandpa)\s*:/imu.test(header))
		throw new Error(ru ? "Выберите роль для первой реплики — Мама, Папа или Малыш." : "Choose Mom, Dad or Kid for the first line.");
	const roles: Role[] = [];
	const scenes = cues.map<Scene>((cue, index) => {
		const line = brief.slice(cue.index + cue[0].length, cues[index + 1]?.index).trim();
		if (/[\r\n]/.test(line)) throw new Error(ru
			? `После реплики ${index + 1} укажите героя или начните следующую строку с тире.`
			: `After line ${index + 1}, add a speaker or start the next line with a dash.`);
		if (!line || Array.from(line).length > 48) throw new Error(ru
			? `Реплика ${index + 1} должна содержать от 1 до 48 знаков.`
			: `Line ${index + 1} must contain 1 to 48 characters.`);
		roles.push(speaker(cue[1], roles[index - 1]));
		const last = index === cues.length - 1;
		return { line, action: direction(line, index, last), seconds: lengthInSeconds(line, last) };
	});
	const quoted = /[«“"]([^»”"\n]+)[»”"]/.exec(header)?.[1]?.trim();
	const opening = scenes[0].line.split(/[.!?…](?=\s)/, 1)[0];
	const title = quoted || (Array.from(opening).length <= 40 ? opening : Array.from(opening).slice(0, 39).join("").replace(/\s+\S*$/, "") + "…");
	return { header, roles, scenes, title };
}
