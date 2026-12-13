import type { CutSource } from "./plan";

// Deliberately limited to counts and total time. Do not include project names, paths,
// pasted prompts or filenames in text the user might take to a third-party chat.
export function chatBrief(sources: CutSource[], ru: boolean) {
	const videos = sources.filter((a) => a.type === "video");
	const photos = sources.filter((a) => a.type === "image").length;
	const audio = sources.filter((a) => a.type === "audio").length;
	const seconds = Math.floor(videos.reduce((sum, a) => sum + (Number.isFinite(a.duration) ? a.duration! : 0), 0));
	return ru
		? `Помоги составить команду для локального автомонтажа Gaziyav. В проекте видео — ${videos.length} (всего ${seconds} с), фото — ${photos}, аудиофайлов — ${audio}. Сначала спроси, о чём ролик, для кого он и где я его опубликую. После ответа верни одну строку без пояснений. Укажи длительность от 1 до 180 секунд, формат 9:16, 16:9, 1:1 или 4:5, темп быстрый, обычный или спокойный. По желанию добавь титр «до 40 символов», «без звука», «без обрезки» или «в обратном порядке». Если есть аудиофайл, можно указать «под музыку». Пример — Быстрый ролик 15 секунд 9:16, титр «Наша поездка». Не придумывай содержимое материалов.`
		: `Help me write a command for Gaziyav's local Auto edit. I have ${videos.length} videos (${seconds} seconds total), ${photos} photos and ${audio} audio files. First ask about the subject, audience and destination. After my answer return one line without explanation. Specify 1–180 seconds, 9:16, 16:9, 1:1 or 4:5, and fast, steady or slow. Optionally add title "up to 40 characters", silent, no crop or reverse order. With an audio file you can add "with music". Example — Fast 15s 9:16 reel, title "Our trip". Do not invent anything about the footage.`;
}
