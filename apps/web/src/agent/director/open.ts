/** The Media pool can open the editor's director without importing its renderer or audio decoder. */
const EVENT = "gz:cut-director";
export const getCutDirectorLabel = (lang: "ru" | "en") => lang === "ru" ? "Автомонтаж" : "Auto edit";

export function openCutDirector(ids?: readonly string[], brief?: string) {
	window.dispatchEvent(new CustomEvent(EVENT, { detail: { ids: ids?.slice(), brief } }));
}

export function onOpenCutDirector(open: (ids?: readonly string[], brief?: string) => void) {
	const receive = (event: Event) => {
		const detail = (event as CustomEvent<{ ids?: readonly string[]; brief?: string }>).detail;
		open(detail?.ids, detail?.brief);
	};
	window.addEventListener(EVENT, receive);
	return () => window.removeEventListener(EVENT, receive);
}

// The header is outside Media's selection provider. Ask for one ordered snapshot on
// open instead of subscribing the entire toolbar to each selection change.
let readSelection: (() => readonly string[]) | undefined;
export function registerCutSelection(read: () => readonly string[]) {
	readSelection = read;
	return () => { if (readSelection === read) readSelection = undefined; };
}

export function selectedCutSources() {
	const ids = readSelection?.();
	return ids?.length ? ids.slice() : undefined;
}
