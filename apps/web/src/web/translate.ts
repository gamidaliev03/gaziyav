// The browser owns the language packs. Only ask to create one from a user gesture.
interface Translator {
	translate(text: string, options: { signal: AbortSignal }): Promise<string>;
	destroy(): void;
}

interface LanguagePair {
	sourceLanguage: string;
	targetLanguage: string;
}

interface BrowserTranslation {
	availability(pair: LanguagePair): Promise<string>;
	create(options: LanguagePair & {
		signal: AbortSignal;
		monitor: (events: { addEventListener(name: string, listener: (e: { loaded: number }) => void): void }) => void;
	}): Promise<Translator>;
}

function browserTranslation(): BrowserTranslation | undefined {
	return (globalThis as typeof globalThis & { Translator?: BrowserTranslation }).Translator;
}

export function canTranslate() {
	return !!browserTranslation();
}

export async function translateHere(text: string, toRussian: boolean, signal: AbortSignal, progress: (fraction: number) => void) {
	const api = browserTranslation();
	const pair = toRussian ? { sourceLanguage: "en", targetLanguage: "ru" } : { sourceLanguage: "ru", targetLanguage: "en" };
	if (!api || await api.availability(pair) === "unavailable") throw new Error("unavailable");
	signal.throwIfAborted();
	const translator = await api.create({
		...pair, signal,
		monitor: events => events.addEventListener("downloadprogress", event => progress(event.loaded * 0.9)),
	});
	try {
		signal.throwIfAborted();
		return await translator.translate(text, { signal });
	} finally {
		translator.destroy();
	}
}
