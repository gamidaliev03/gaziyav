"use client";

// Templates → Motion graphics: the ready-made Remotion graphics by category, as 76 px tiles (CapCut's material grid),
// each previewed over a photo of its theme. The themes (gaming, wedding, travel…) are headings inside the list, each
// over its graphics (the owner, 27.11: no row of chips over the list — the category column is the one filter). Hover
// plays one; a double-click, ↵, «+» or a drag onto the timeline adds it (at the playhead / where dropped).
import { EDITION } from "@/edition/cuts";
import dynamic from "next/dynamic";
import { useState } from "react";
import { useWhenStill } from "@/components/editor/panels/assets/list-scroll";
import { TILE_LABEL, TILE_THUMB, TileAddButton } from "@/components/editor/panels/assets/material-grid";
import { tileActivation } from "@/components/editor/panels/assets/tile-activation";
import { topicSearchWords } from "@/components/editor/panels/assets/topics";
import { FxBrowser } from "@/effects/components/fx-browser";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { ru } from "@/i18n/ru";
import { insertMograph } from "../mograph-insert";
import { mographGeneratorFamily } from "@/generators/library";
import { MOGRAPH_CATEGORIES, MOGRAPH_KINDS, MOGRAPH_THEMES, type MographKind, type Theme, themeName, themePhoto } from "../mograph";

const MographPreview = dynamic(() => import("./mograph-preview"), { ssr: false });

export function MographTile({ kind, theme }: { kind: MographKind; theme?: Theme }) {
	const editor = useEditor();
	const t = useT();
	const [hover, setHover] = useState(false);
	// At rest the tile is its prebuilt still (public/mograph/tiles, scripts/mograph-tiles.mjs) over the theme photo; the
	// live preview is built only under the pointer, once the list is still.
	// A graphic with a picture slot shows the theme's photo in it: under another theme's filter its still (made on its
	// first theme) would not match, so it is drawn live once the list is still.
	const stillFits = !theme || theme === kind.themes[0] || !(kind.images ?? []).some((i) => i.key !== "logo");
	const live = useWhenStill(hover || !stillFits);
	const add = () => insertMograph(editor, kind);
	return (
		// the whole tile is content (its live preview shows the graphic's sample words): the Russian scan skips it
		<div className="group relative" data-no-translate>
			<button
				type="button"
				data-mograph={kind.kind}
				title={t(kind.label)}
				aria-label={t(kind.label)}
				{...tileActivation(add)}
				data-no-translate
				draggable
				onDragStart={(event) =>
					editor.timeline.dragSource.begin({
						dataTransfer: event.dataTransfer,
						dragData: { id: kind.kind, type: "deferred", name: kind.label, elementType: "graphic", dur: kind.dur, place: async (start, hint) => insertMograph(editor, kind, start, hint) },
					})
				}
				onDragEnd={() => editor.timeline.dragSource.end()}
				onPointerEnter={() => setHover(true)}
				onPointerLeave={() => setHover(false)}
				onFocus={() => setHover(true)}
				onBlur={() => setHover(false)}
				className="flex w-full flex-col gap-1 text-left"
			>
				<div className={`pointer-events-none relative bg-neutral-800 ${TILE_THUMB}`} style={{ background: `#14161c url(${themePhoto(theme ?? kind.themes[0])}) center / cover` }}>
					{live ? (
						<MographPreview kind={kind} playing={hover} theme={theme} />
					) : (
						// biome-ignore lint/performance/noImgElement: a small transparent still the app ships (public/mograph/tiles); nothing for next/image to do
						<img src={`/mograph/tiles/${kind.kind}.webp`} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 size-full" />
					)}
				</div>
				<span className={TILE_LABEL}>{t(kind.label)}</span>
			</button>
			<TileAddButton onAdd={add} />
		</div>
	);
}

export function MographBrowser() {
	const t = useT();
	// his edition has no stickers under any name (the owner, 12–13.11): the «Stickers» category of the animated graphics
	// goes with the sticker packs (src/edition/cuts.ts); templates and old projects still play them
	// what the Generators tab lists (camera and tape, particles, light, grain — generators/library.ts) lives THERE: nothing
	// is offered in two places
	const items = MOGRAPH_KINDS.filter((k) => !k.hidden && (EDITION.stickers || k.category !== "Stickers") && !mographGeneratorFamily(k.kind));
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<FxBrowser
				groupLabel="Motion"
				items={items}
				getKey={(k) => k.kind}
				getName={(k) => t(k.label)}
				getCategory={(k) => k.category}
				getKeywords={(k) => [k.label, ru(k.label), k.category, ru(k.category), ...topicSearchWords(k.themes, (topic) => themeName(topic as Theme), ru), ...k.fields.filter((f) => f.type === "text").map((f) => String(f.default))]}
				categoryOrder={[...MOGRAPH_CATEGORIES]}
				// the themes are headings inside the list (WISHES 109): a graphic stands once, under its first theme
				getTopic={(k) => k.themes[0]}
				topicOrder={MOGRAPH_THEMES}
				topicLabel={(topic) => themeName(topic as Theme)}
				placeholder={t("Search motion graphics")}
				renderTile={(k) => <MographTile kind={k} />}
			/>
		</div>
	);
}
