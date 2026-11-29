// The inspector's tabs (./layout-places.ts — the owner, 14.11: tabs by sphere; 27.11: one system for every kind of
// element, no «AI»). Every section an element has — the panel's own and every plug-in's (./slots) — is placed in one
// of five named tabs: the element itself, its sound, speed, colour, effects; inside a tab, in its named group. Nothing
// is lost: a section this table does not name still shows, in the last group of «Effects».
import { generatorOf } from "@/generators/document";
import type { TimelineElement } from "@/timeline";
import { BLOCK_ORDER, type BlockId, EFFECTS_GROUPS, GROUP_TITLE, type GroupId, placeOf, worksInABrowser } from "./layout-places";
import { DEMO } from "@/demo/flag";
import { elementKind, type ElementKind } from "./registry";
import { getInspectorSections, type InspectorSection, type InspectorTabId } from "./slots";

export { type BlockId, EFFECTS_GROUPS, GROUP_TITLE, type GroupId, placeOf };

export interface PlacedSection {
	section: InspectorSection;
	rank: number;
	/** The list keeps it folded until the user opens it (a tool, Shadow…). */
	folded: boolean;
	/** The captioned group of the tab it stands in (./layout-places.ts GROUP_TITLE). */
	group?: GroupId;
	/** Built again for each clip: the section keeps state of its own per clip (a picked face, a tick). */
	fresh: boolean;
}

export interface InspectorBlockSpec {
	id: BlockId;
	title: string;
	sections: PlacedSection[];
}

/** Every tab id a section can be registered under: the list gathers them all. */
const ALL_TABS: InspectorTabId[] = [
	"basic",
	"text",
	"shape",
	"audio",
	"speed",
	"masks",
	"animation",
	"tracking",
	"effects",
	"color",
	"fix",
	"style",
	"ai",
	"cutout",
	"retouch",
	"tts",
	"bubble",
	"wordart",
	"captions",
];

/** Every section that applies to the clip, each once. */
export function clipSections(element: TimelineElement): InspectorSection[] {
	const seen = new Map<string, InspectorSection>();
	for (const tab of ALL_TABS) {
		for (const section of getInspectorSections({ tab, element })) seen.set(section.id, section);
	}
	return [...seen.values()];
}

// The element's own tab is named for what it is. A plate or template made with AI is a «Template» (its section, the
// fields its component declared, is titled so too): no tab of the inspector says «AI». A layer has no tab of its own:
// an adjustment or filter layer is «Color», an effect layer «Effects» — the same tabs a clip has.
const MAIN_TITLE: Record<ElementKind, string> = {
	video: "Video",
	image: "Photo",
	sticker: "Sticker",
	shape: "Shape",
	ai: "Template",
	text: "Text",
	audio: "Audio",
	effect: "Effect",
};

const TAB_TITLE: Record<Exclude<BlockId, "main">, string> = {
	audio: "Audio",
	speed: "Speed",
	color: "Color",
	effects: "Effects",
};

/** The tabs of a clip in order, each with its sections in order; a tab with nothing in it is left out. */
export function inspectorBlocks(element: TimelineElement): InspectorBlockSpec[] {
	const kind = elementKind(element);
	const blocks: Record<BlockId, PlacedSection[]> = { main: [], audio: [], speed: [], color: [], effects: [] };
	for (const section of clipSections(element)) {
		if (DEMO && !worksInABrowser(section.id)) continue;
		const place = placeOf(section.id, kind);
		blocks[place.block].push({ section, rank: place.rank * 1000 + (section.order ?? 0), folded: !!place.folded, group: place.group, fresh: !!place.fresh });
	}
	const title = element.type === "graphic" && generatorOf(element) ? "Generator" : MAIN_TITLE[kind];
	const spec: InspectorBlockSpec[] = BLOCK_ORDER.map((id) => ({ id, title: id === "main" ? title : TAB_TITLE[id], sections: blocks[id] }));
	for (const block of spec) block.sections.sort((a, b) => a.rank - b.rank);
	return spec.filter((block) => block.sections.length > 0);
}
