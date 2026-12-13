import type { Episode } from "./plan";

const night = /(?:^|[^\p{L}\p{N}])(?:ноч(?:ь|ью|и|ей|ам|ами|ах|н(?:ая|ой|ую|ое|ые|ого|ом|ому|ым|ых|ыми))|полночь|полуночи|night(?:s|time|fall)?|midnight|tonight)(?![\p{L}\p{N}])/iu;

export function isNightText(text: string) {
	return night.test(text.replace(/(?:^|\s)(?:не\s+ночью|not\s+at\s+night)(?!\p{L})/giu, " "));
}

// A reveal in the last line still sets the lighting of the opening shot.
export function episodeAtNight(film: Episode) {
	return film.night === true || isNightText(film.title) || film.scenes.some(scene => isNightText(scene.line));
}
