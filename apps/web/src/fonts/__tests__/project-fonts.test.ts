import { expect, test } from "bun:test";
import { DEMO } from "@/demo/flag";
import { requireFonts } from "../bundled";
import { clearFontAtlasCache, loadFontAtlas, loadFonts } from "../google-fonts";

test("an unknown project font uses the local Cyrillic fallback without requesting its name online", async () => {
	const globals = globalThis as Record<string, unknown>;
	const saved = { document: globals.document, FontFace: globals.FontFace, fetch: globals.fetch, Image: globals.Image };
	const faces: string[] = [];
	const styles: string[] = [];
	const reads: string[] = [];
	const sheets: string[] = [];
	globals.Image = class {
		set src(url: string) { sheets.push(url); }
	};
	let release!: () => void;
	const pending = new Promise<void>((resolve) => { release = resolve; });
	globals.FontFace = class {
		constructor(readonly family: string) {}
		load() {
			faces.push(this.family);
			return pending.then(() => this);
		}
	};
	globals.document = {
		fonts: { add() {}, load: async () => [] },
		createElement: () => new EventTarget(),
		head: {
			appendChild(link: HTMLLinkElement) {
				styles.push(link.href);
				queueMicrotask(() => link.dispatchEvent(new Event("load")));
			},
		},
	};
	globals.fetch = async (url: string) => {
		reads.push(url);
		return { ok: true, json: async () => ({ fonts: { Roboto: { ch: 0 } } }) };
	};
	clearFontAtlasCache();
	try {
		const unknown = "Шрифт из старого проекта";
		await requireFonts([]);
		expect(faces).toEqual([]);
		// Recovery loads fonts in the background. Export can start before that promise settles.
		const opening = loadFonts({ families: [unknown, "Arial", "Roboto"] });
		let done = false;
		const exporting = requireFonts([unknown, unknown]).then(() => { done = true; });
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		const beforeRelease = { done, faces: [...faces] };
		release();
		await Promise.all([opening, exporting]);
		expect({ beforeRelease, styles, reads }).toEqual({
			beforeRelease: { done: false, faces: ["Golos Text"] },
			styles: DEMO ? [] : ["https://fonts.googleapis.com/css2?family=Roboto:wght@400;700&display=swap"],
			reads: DEMO ? [] : ["/fonts/font-atlas.json"],
		});
		expect(faces).toEqual(["Golos Text"]);
		expect(sheets).toEqual([]);
		if (!DEMO) {
			await loadFontAtlas();
			expect(reads).toHaveLength(1);
			expect(sheets).toEqual(["/fonts/font-chunk-0.avif"]);
		}
	} finally {
		release();
		clearFontAtlasCache();
		Object.assign(globals, saved);
	}
});
