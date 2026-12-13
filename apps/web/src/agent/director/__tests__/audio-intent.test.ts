import { describe, expect, test } from "bun:test";
import { readCutBrief } from "../plan";

describe("Auto edit separates soundtrack and source audio", () => {
	const cases: [ru: string, en: string, music: boolean, mute: boolean][] = [
		["Сохрани голоса, без музыки", "Keep the voices, no music", false, false],
		["Убери музыку, оставь исходный звук", "Remove the music, keep original sound", false, false],
		["Музыку убери, речь сохрани", "Mute the music, keep the dialogue", false, false],
		["Выключи фоновую музыку", "Turn off the background music", false, false],
		["Не добавляй музыку", "Don't add music", false, false],
		["Фоновую музыку не добавляй", "Do not add background music", false, false],
		["Музыка не нужна", "No music needed", false, false],
		["  Музыки не надо  ", "Music off", false, false],
		["Сделай без  фоновой\nмузыки", "Without any background music", false, false],
		["Никакой музыки, только голоса", "No soundtrack, only voices", false, false],
		["Без трека, сохрани голос", "Without a soundtrack, keep the voice", false, false],
		["Монтаж в бит, но без музыки", "Cut on the beat, but don't add music", false, false],
		["Без звука, без музыки", "Silent, no music", false, true],
		["Убери исходный звук и музыку", "Mute original audio, remove the soundtrack", false, true],
		["Без исходного звука, под музыку", "Mute the source, with music", true, true],
		["Убери музыку и исходный звук", "Mute the music and the original audio", false, true],
		["Без исходного звука и музыки", "Without original audio and music", false, true],
		["Под музыку без звука камеры", "With music without camera audio", true, true],
		["Выключи исходный звук, добавь музыку", "Mute original with music", true, true],
		["Без музыкальной дорожки", "Without an added soundtrack", false, false],
		["Не надо добавлять музыку", "Don't include any music", false, false],
		["Не используй фоновый трек", "Don't use a backing track", false, false],
		["Только музыку не добавляй", "Mute only the music", false, false],
		["С музыкой, но без звука", "With music but no audio", false, true],
		["Отключи музыку, не трогай исходный звук", "Mute the background music, don't mute original sound", false, false],
		["Динамичный ролик про музыкантов", "Upbeat video about musicians", false, false],
		["Оставь только музыку", "Music only", true, true],
		["С музыкой убери паузы", "With music remove pauses", true, false],
		["Уберите музыку, пожалуйста", "Please turn the music off", false, false],
		["Без дополнительной музыки", "Without extra music", false, false],
		["Не добавляйте фоновую музыку", "Do not add a backing track", false, false],
		["Сохрани музыку и исходный звук", "Keep music and original sound", true, false],
		["Без музыки и звука", "No music or sound", false, true],
		["Под музыку, но в итоге без музыки", "With music, actually no music", false, false],
		["В битве за мяч", "A heartbeat", false, false],
		["Только музыка", "Only music", true, true],
		["Не убирай музыку, сохрани речь", "Don't remove the music, keep speech", true, false],
		["Не отключай исходный звук, добавь музыку", "Don’t mute original audio, add music", true, false],
		["Добавь музыку, но оставь голос", "Add music but keep the voices", true, false],
		["Под бит, в темпе", "Cut to the beat", true, false],
		["Оставь исходный звук", "Unmute the original audio", false, false],
		["Титр «Только музыка», без музыки", 'Title "Music only", without music', false, false],
		["Под музыку, титр «Убери музыку»", 'With music, title "Remove music"', true, false],
	];
	for (const [ru, en, music, mute] of cases) {
		for (const brief of [ru, en]) {
			test(brief, () => expect(readCutBrief(brief)).toMatchObject({ music, mute }));
		}
	}
});
