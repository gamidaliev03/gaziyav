import { DEMO } from "@/demo/flag";
import type { FontAtlas } from "@/fonts/types";
import { SYSTEM_FONTS } from "@/fonts/system-fonts";
import { isBundledFont, isRemoteFont, loadBundledFont, primeFont, withCanvasFallback } from "@/fonts/bundled";

const GOOGLE_FONTS_CSS = "https://fonts.googleapis.com/css2";
const FONT_ATLAS_PATH = "/fonts/font-atlas.json";
const FONT_CHUNK_PATH_PREFIX = "/fonts/font-chunk-";

const fullLoaded = new Set<string>();

let cachedAtlas: FontAtlas | null = null;
let atlasFetchPromise: Promise<FontAtlas | null> | null = null;

function encodeGoogleFontsFamily(family: string): string {
	return family.replace(/ /g, "+");
}

export function getCachedFontAtlas(): FontAtlas | null {
	return cachedAtlas;
}

export function clearFontAtlasCache(): void {
	cachedAtlas = null;
	atlasFetchPromise = null;
	fullLoaded.clear();
}

// Project imports only need the local family list. Leave the preview sheets to the picker.
function readFontAtlas(): Promise<FontAtlas | null> {
	if (atlasFetchPromise) return atlasFetchPromise;

	atlasFetchPromise = fetch(FONT_ATLAS_PATH)
		.then(async (response) => {
			if (!response.ok) return null;
			const data: FontAtlas = await response.json();
			return data?.fonts ? data : null;
		})
		.catch(() => null);

	return atlasFetchPromise;
}

export async function loadFontAtlas(): Promise<FontAtlas | null> {
	const atlas = await readFontAtlas();
	if (atlas && atlas !== cachedAtlas) {
		cachedAtlas = atlas;
		preloadChunkImages({ atlas });
	}
	return atlas;
}

function preloadChunkImages({ atlas }: { atlas: FontAtlas }): void {
	const maxChunk = Math.max(
		...Object.values(atlas.fonts).map((entry) => entry.ch),
	);
	for (let i = 0; i <= maxChunk; i++) {
		// hint browser to preload chunk images without blocking
		const img = new Image();
		img.src = `${FONT_CHUNK_PATH_PREFIX}${i}.avif`;
	}
}

export async function loadFullFont({
	family,
	weights = [400, 700],
}: {
	family: string;
	weights?: number[];
}): Promise<void> {
	if (fullLoaded.has(family)) return;
	// Bundled fonts never touch the network (offline-first); a downloaded one shows its stand-in at once and is
	// fetched in the background (a project opens without waiting for the internet; the preview redraws when it's here).
	if (isBundledFont(family)) {
		if (isRemoteFont(family)) await primeFont(family, 0);
		else await loadBundledFont(family);
		fullLoaded.add(family);
		return;
	}

	const url = `${GOOGLE_FONTS_CSS}?family=${encodeGoogleFontsFamily(family)}:wght@${weights.join(";")}&display=swap`;
	const link = document.createElement("link");
	link.rel = "stylesheet";
	link.href = url;
	document.head.appendChild(link);
	await new Promise<void>((resolve) => {
		link.addEventListener("load", () => resolve(), { once: true });
		link.addEventListener("error", () => resolve(), { once: true });
	});
	await Promise.all(
		weights.map((weight) =>
			document.fonts.load(`${weight} 16px "${family.replace(/"/g, '\\"')}"`),
		),
	);
	fullLoaded.add(family);
}

export async function loadFonts({
	families,
}: {
	families: string[];
}): Promise<void> {
	await Promise.all(withCanvasFallback(families).map(async (family) => {
		if (SYSTEM_FONTS.has(family)) return;
		if (!isBundledFont(family)) {
			// A project can name a private font. Only known online picker entries can use Google.
			if (DEMO) return;
			const atlas = await readFontAtlas();
			if (!atlas || !Object.hasOwn(atlas.fonts, family)) return;
		}
		await loadFullFont({ family });
	}));
}
