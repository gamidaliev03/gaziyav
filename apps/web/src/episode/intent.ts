// Keep the start screen independent of the renderer and the script collection.
export function wantsEpisode(brief: string) {
	return /(?:мульт(?:ик|фильм|сериал|аци)|сериал про|семей(?:ство|ку) табурет|без (?:исходников|файлов)|\b(?:animated (?:story|series|short)|cartoon|no footage)\b)/iu.test(brief)
		&& !/(?:смонтир|нарежь|вырежи|субтитр|из (?:моих|этого|файлов)|\b(?:trim|cut|footage from|my clips|subtitles)\b)/iu.test(brief);
}
