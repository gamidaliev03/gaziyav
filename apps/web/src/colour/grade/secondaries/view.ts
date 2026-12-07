// The secondaries' own state in the grading window (nothing here is project data):
// - the key view of one node (Matte: the key in grey; Highlight: the selection in colour, the rest grey). It is NOT a
//   param: the player's scene build injects it into that node's params (scene-builder.ts, preview only), so an export
//   started while it is on renders the grade, never the matte;
// - what a click on the player does (pick a colour for the qualifier or a hue for the hue curves);
// - which window's handles are on the player, and whether the Windows palette is showing.
import { create } from "zustand";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import { VIEW_KEY, VIEW_OFF, type HueCurveKey } from "./params";

export type PickMode = null | "qualifier" | "hue" | "track";

interface SampleTarget {
	kind: "clip" | "layer";
	trackId: string;
	elementId: string;
	nodeId: string;
}

interface SecondariesState {
	/** The node whose key is viewed, and how (0 off, 1 matte, 2 highlight). */
	view: { elementId: string; nodeId: string; view: number } | null;
	pick: PickMode;
	sample: SampleTarget | null;
	/** The hue curve a hue pick drops its points on. */
	hueKey: HueCurveKey;
	/** The window whose handles are on the player. */
	windowId: string | null;
	/** The Windows palette is showing (its handles are drawn on the player only then). */
	windowsShown: boolean;
	setView: (view: SecondariesState["view"]) => void;
	setSample: (sample: SampleTarget | null) => void;
	setPick: (pick: PickMode) => void;
	setHueKey: (key: HueCurveKey) => void;
	setWindowId: (id: string | null) => void;
	setWindowsShown: (shown: boolean) => void;
}

export const useSecondaries = create<SecondariesState>()((set) => ({
	view: null,
	pick: null,
	sample: null,
	hueKey: "hueSat",
	windowId: null,
	windowsShown: false,
	setView: (view) => set({ view: view && view.view !== VIEW_OFF ? view : null }),
	setSample: (sample) => set({ sample }),
	setPick: (pick) => set({ pick }),
	setHueKey: (hueKey) => set({ hueKey }),
	setWindowId: (windowId) => set({ windowId }),
	setWindowsShown: (windowsShown) => set({ windowsShown }),
}));

/** The tracks the player builds its picture from, with the viewed node's key view put in (preview only). */
export function withGradeView(tracks: SceneTracks): SceneTracks {
	const { view, sample } = useSecondaries.getState();
	if (sample) return withGradeSample(tracks, sample);
	if (!view) return tracks;
	const patch = (element: TimelineElement): TimelineElement => {
		if (element.id !== view.elementId || !("effects" in element) || !element.effects) return element;
		return {
			...element,
			effects: element.effects.map((e) => (e.id === view.nodeId && e.type === GRADE_EFFECT_TYPE ? { ...e, params: { ...e.params, [VIEW_KEY]: view.view } } : e)),
		} as TimelineElement;
	};
	const patchTrack = <T extends { elements: TimelineElement[] }>(track: T): T => {
		if (!track.elements.some((e) => e.id === view.elementId)) return track;
		return { ...track, elements: track.elements.map(patch) };
	};
	return { ...tracks, main: patchTrack(tracks.main), overlay: tracks.overlay.map((t) => patchTrack(t as never)) as SceneTracks["overlay"] };
}

/** Keep the clip's own image, or the composite below an adjustment layer, before the chosen node. */
export function withGradeSample(tracks: SceneTracks, sample: SampleTarget): SceneTracks {
	const onOverlay = tracks.overlay.findIndex((track) => track.id === sample.trackId);
	if (onOverlay < 0 && tracks.main.id !== sample.trackId) return tracks;
	const patch = <T extends { id: string; elements: TimelineElement[] }>(track: T, above: boolean): T => {
		if (track.id !== sample.trackId) return above || sample.kind === "clip" ? { ...track, hidden: true } : track;
		const elements = track.elements.map((element) => {
			if (element.id !== sample.elementId) return sample.kind === "clip" ? { ...element, hidden: true } : element;
			if (!("effects" in element) || !element.effects) return element;
			const at = element.effects.findIndex((effect) => effect.id === sample.nodeId);
			if (at < 0) return element;
			return { ...element, effects: element.effects.slice(0, at) };
		});
		return { ...track, elements };
	};
	return { ...tracks, main: patch(tracks.main, false), overlay: tracks.overlay.map((track, i) => patch(track as never, i < onOverlay)) as SceneTracks["overlay"] };
}
