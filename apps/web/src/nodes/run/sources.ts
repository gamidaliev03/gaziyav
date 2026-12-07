// Where a node's value comes from without a generator: typed words, a file (into Media at once), a Media asset, the
// selected timeline clip (its own piece of the source), a span of the timeline (the sound under it, the frame at a time,
// the words said in it) — and the one way a result goes onto the timeline: «Add to timeline», the Media tile's «+».
import { insertMediaIntoRow } from "@/components/editor/panels/assets/source/source-monitor";
import { renderStillFrame } from "@/export/still-frame";
import type { MediaAsset } from "@/media/types";
import { studioApi } from "@/studio/client/api";
import { clipById, replaceClip } from "@/studio/client/editor-bridge";
import { renderAudioUnder } from "@/studio/client/voice-timeline";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import { isTrackLocked } from "@/timeline/track-lock";
import { buildElementFromMedia, buildTextElement } from "@/timeline/element-utils";
import { transcribeWords } from "@/transcribe/client";
import { transcribeTimeline } from "@/transcribe/timeline";
import { mediaTime, mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { type BoardNode, immediateOutput, type NodeKind, type NodeOutput, OUT_TYPE, type SourceRef } from "../model";
import { clipSource } from "../components/clip-source";
import type { NodeRunner, PriceQuote, RunCtl } from "../types";
import { aborted, assetOfOpen, editor, outputOf, str, toMedia } from "./common";

const FREE: PriceQuote = { usd: 0, steps: 0 };

// ─── picking (the window calls these; the store keeps the SourceRef) ───────────────────────────────────────────────

/** A file the user picked for a node: into Media of the open project at once (origin «source»), kept as {from:"media"}. */
export async function importPicked(file: File): Promise<SourceRef> {
	const projectId = editor().project.getActiveOrNull()?.metadata.id;
	if (!projectId) throw new Error("Open a project first.");
	const asset = await toMedia(file, projectId, "source");
	return { from: "media", id: asset.id };
}

/** Which clip types a node of this kind takes from the timeline. */
const TAKES: Record<NodeKind, readonly string[]> = {
	text: ["text", "video", "audio"],
	audio: ["audio", "video"],
	picture: ["image"],
	video: ["video"],
	voice: [],
	lipsync: [],
	dub: [],
};

/**
 * The selected timeline clip as a node's source: its own piece of the file (trimStart, duration × retime rate), a text
 * clip's words. A Picture node with a video clip selected takes the frame under the playhead. null: nothing fitting is
 * selected.
 */
export function selectedSource(kind: NodeKind): SourceRef | null {
	const ed = editor();
	const tracks = ed.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return null;
	const picked = new Set(ed.selection.getSelectedElements().map((s) => s.elementId));
	const all: Array<{ track: TimelineTrack; element: TimelineElement }> = [];
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio] as TimelineTrack[]) for (const element of track.elements as TimelineElement[]) if (picked.has(element.id)) all.push({ track, element });
	const hit = all.find((x) => TAKES[kind].includes(x.element.type));
	if (!hit) {
		if (kind === "picture" && all.some((x) => x.element.type === "video")) {
			const at = ed.playback.getCurrentTime() / TICKS_PER_SECOND;
			return { from: "span", start: at, end: at, what: "frame" };
		}
		return null;
	}
	const el = hit.element as TimelineElement & { mediaId?: string; trimStart?: number; retime?: { rate?: number }; params?: { content?: unknown } };
	const type = el.type as "video" | "image" | "audio" | "text";
	const rate = el.retime?.rate ?? 1;
	const asset = el.mediaId ? ed.media.getAssets().find((a) => a.id === el.mediaId) : undefined;
	const base = { from: "clip" as const, elementId: el.id, trackId: hit.track.id, mediaId: el.mediaId ?? "", name: asset?.name ?? el.name ?? "", type };
	if (type === "text") return { ...base, text: typeof el.params?.content === "string" ? el.params.content : "" };
	if (type === "image") return base;
	return { ...base, trim: { from: (el.trimStart ?? 0) / TICKS_PER_SECOND, length: (el.duration / TICKS_PER_SECOND) * rate } };
}

/** The In/Out range or the selected clip's span on the timeline, for «the sound under it» / «the words said in it». */
export function selectedSpan(what: "audio-under" | "mix" | "words"): SourceRef | null {
	const ed = editor();
	const sel = ed.selection.getSelectedElements()[0];
	const tracks = ed.scenes.getActiveSceneOrNull()?.tracks;
	if (!sel || !tracks) return null;
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio] as TimelineTrack[]) {
		const el = (track.elements as TimelineElement[]).find((e) => e.id === sel.elementId);
		if (el) return { from: "span", start: el.startTime / TICKS_PER_SECOND, end: (el.startTime + el.duration) / TICKS_PER_SECOND, what };
	}
	return null;
}

// ─── «Add to timeline» ────────────────────────────────────────────────────────────────────────────────────────────

/** A title's length when it lands: the editor's own ⌘⌥T title. */
const TITLE_SECONDS = 3;

/**
 * A node's result onto the timeline, the way a Media tile's «+» puts it (insertMediaIntoRow: a picture or a clip into
 * the row at the playhead, a sound under the film); a piece of a file (a timeline piece passed through) places only that
 * piece at the playhead; a text is a title at the playhead (the editor's own title insert). One undo step. false:
 * nothing to place (an empty text, an asset gone from Media).
 */
export function addToTimeline(output: NodeOutput | undefined): boolean {
	if (output?.type === "text") return addTitle(output.text ?? "");
	if (!output?.mediaId) return false;
	const ed = editor();
	const asset = ed.media.getAssets().find((a) => a.id === output.mediaId);
	if (!asset) return false;
	if (!output.trim || asset.type === "image") {
		insertMediaIntoRow({ editor: ed, assets: [asset] });
		return true;
	}
	insertPiece(asset, output.trim);
	return true;
}

/** Words as a title at the playhead, as ⌘⌥T adds one (the default text style, a free text track). */
function addTitle(words: string): boolean {
	const text = words.trim();
	const ed = editor();
	if (!text || !ed.project.getActiveOrNull()) return false;
	const element = buildTextElement({
		raw: { ...DEFAULTS.text.element, name: text.length > 30 ? `${text.slice(0, 30)}…` : text, duration: mediaTime({ ticks: TITLE_SECONDS * TICKS_PER_SECOND }), params: { ...DEFAULTS.text.element.params, content: text } },
		startTime: ed.playback.getCurrentTime(),
	});
	ed.timeline.insertElement({ element, placement: { mode: "auto" } });
	return true;
}

/** The source clip must still be in place and show the same piece of the same file. */
export function sourceClipOf(source: Extract<SourceRef, { from: "clip" }> | undefined) {
	if (!source) return null;
	const ed = editor();
	const clip = clipById(ed, source.elementId);
	if (!clip || clip.trackId !== source.trackId || isTrackLocked(ed.timeline.getTrackById({ trackId: clip.trackId }))) return null;
	const current = clipSource(clip.element, clip.trackId, "video");
	if (!current || current.mediaId !== source.mediaId) return null;
	if (source.trim && (!current.trim || Math.abs(source.trim.from - current.trim.from) > 0.001 || Math.abs(source.trim.length - current.trim.length) > 0.001)) return null;
	return clip;
}

/**
 * «Replace the clip»: the result takes the place of the timeline clip it was made of (the lipsync panel's own replace:
 * same place, same track, captions and followers kept, the rest moves along). One undo step; only on the button.
 */
export function replaceSourceClip(output: NodeOutput | undefined, source: Extract<SourceRef, { from: "clip" }> | undefined): boolean {
	const ed = editor();
	const asset = output?.mediaId ? ed.media.getAssets().find((a) => a.id === output.mediaId) : undefined;
	const clip = sourceClipOf(source);
	if (!asset || asset.type !== "video" || !clip) return false;
	replaceClip(ed, clip, asset);
	return true;
}

/** A piece of a file at the playhead on a free track (as Claude's add_media with sourceFrom / duration). */
function insertPiece(asset: MediaAsset, trim: { from: number; length: number }) {
	const ed = editor();
	const element = buildElementFromMedia({ mediaId: asset.id, mediaType: asset.type, name: asset.name, duration: mediaTimeFromSeconds({ seconds: Math.max(0.1, trim.length) }), startTime: ed.playback.getCurrentTime() });
	const full = mediaTimeFromSeconds({ seconds: asset.duration ?? trim.from + trim.length });
	const fps = ed.project.getActive().settings.fps;
	const frame = mediaTimeFromSeconds({ seconds: fps.denominator / fps.numerator });
	const from = Math.max(0, Math.min(mediaTimeFromSeconds({ seconds: trim.from }), full - frame));
	element.trimStart = from as typeof element.trimStart;
	element.duration = Math.min(element.duration, Math.max(1, full - from)) as typeof element.duration;
	element.trimEnd = Math.max(0, full - from - element.duration) as typeof element.trimEnd;
	if ("sourceDuration" in element) element.sourceDuration = full as typeof element.sourceDuration;
	ed.timeline.insertElement({ element, placement: { mode: "auto" } });
}

// ─── runners ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The node's value without a run (typed words, a picked asset, a clip's piece), as model.immediateOutput gives it. */
function immediate(node: BoardNode): NodeOutput | undefined {
	return immediateOutput({ id: "_", name: "", nodes: [node], edges: [], view: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 }, node.id);
}

const joinWords = (words: Array<{ text: string }>) =>
	words
		.map((w) => w.text.trim())
		.filter(Boolean)
		.join(" ")
		.replace(/\s+([,.!?;:…])/g, "$1")
		.trim();

/** Typed words: pressing the node makes nothing new (its words are its output). */
export const typedTextRunner: NodeRunner = {
	price: () => FREE,
	async run(node) {
		return { type: "text", text: str(node.params.text), madeAt: Date.now(), sig: "" };
	},
};

/** A timeline span made into a Media asset: the sound under it, or the frame at its start. */
async function spanAsset(src: Extract<SourceRef, { from: "span" }>, ctl: RunCtl): Promise<MediaAsset> {
	const ed = editor();
	if (src.what === "frame") {
		ctl.onStage("Taking the frame", 0);
		const { blob, seconds } = await renderStillFrame(ed, undefined, Math.round(src.start * TICKS_PER_SECOND));
		return toMedia(new File([blob], `Frame ${seconds.toFixed(2)} s.png`, { type: "image/png" }), ctl.projectId, "source");
	}
	ctl.onStage("Taking the sound under it", 0);
	const file = await renderAudioUnder(ed, src.start, Math.max(src.end, src.start + 0.1));
	if (!file) throw new Error("No sound under this part of the timeline");
	return toMedia(file, ctl.projectId, "source");
}

const SPAN_VIDEO_HELP = "Select one video clip on the timeline and press «Take the selected clip»";

/**
 * A span as a video: the frames of the one video clip that plays through the whole span (the topmost picture there),
 * as a piece of its file. A span over a cut, a gap or no video says in one sentence what to pick instead.
 */
function spanVideo(src: Extract<SourceRef, { from: "span" }>): NodeOutput {
	const tracks = editor().scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) throw new Error(SPAN_VIDEO_HELP);
	const start = Math.min(src.start, src.end);
	const end = Math.max(src.start, src.end);
	// overlay[0] is the top layer, the main track the bottom: the first one found is what is seen
	for (const track of [...tracks.overlay, tracks.main] as TimelineTrack[]) {
		for (const el of track.elements as Array<TimelineElement & { mediaId?: string; trimStart?: number; retime?: { rate?: number }; hidden?: boolean }>) {
			if (el.type !== "video" || !el.mediaId || el.hidden) continue;
			const at = el.startTime / TICKS_PER_SECOND;
			const until = at + el.duration / TICKS_PER_SECOND;
			if (at > start + 1e-3 || until < end - 1e-3) continue;
			const asset = assetOfOpen(el.mediaId);
			const rate = el.retime?.rate && el.retime.rate > 0 ? el.retime.rate : 1;
			const length = Math.max(0.1, end - start) * rate;
			const from = (el.trimStart ?? 0) / TICKS_PER_SECOND + (start - at) * rate;
			return { ...outputOf("video", asset), trim: { from: Math.round(from * 1000) / 1000, length: Math.round(length * 1000) / 1000 }, seconds: length };
		}
	}
	throw new Error(SPAN_VIDEO_HELP);
}

/** Audio / Picture / Video taken from the timeline: a clip's piece is the output itself; a span is made an asset. */
export function timelineRunner(kind: "audio" | "picture" | "video"): NodeRunner {
	return {
		price: () => FREE,
		async run(node, _inputs, ctl) {
			const src = node.source;
			if (!src) throw new Error("Pick a source first");
			if (src.from === "span") {
				if (kind === "video") return spanVideo(src);
				const asset = await spanAsset(src, ctl);
				return outputOf(OUT_TYPE[kind], asset);
			}
			const out = immediate(node);
			if (!out) throw new Error("Pick a source first");
			assetOfOpen(out.mediaId);
			return out;
		},
	};
}

/** Text from the timeline: a title's words, or what is said in a clip / a span (heard on this Mac). */
export const timelineTextRunner: NodeRunner = {
	price: () => FREE,
	async run(node, _inputs, ctl) {
		const src = node.source;
		if (!src) throw new Error("Pick a source first");
		const ed = editor();
		if (src.from === "clip") {
			if (src.type === "text") return { type: "text", text: src.text ?? "", madeAt: Date.now(), sig: "" };
			const heard = await transcribeTimeline({ editor: ed, target: { trackId: src.trackId, elementId: src.elementId }, signal: ctl.signal, title: "Hearing the speech", onProgress: (stage, p) => ctl.onStage(stage, p) });
			aborted(ctl.signal);
			const text = joinWords(heard.words);
			if (!text) throw new Error("No speech found in this clip — pick a clip where the person talks.");
			return { type: "text", text, madeAt: Date.now(), sig: "" };
		}
		if (src.from === "span") {
			ctl.onStage("Taking the sound under it", 0);
			const file = await renderAudioUnder(ed, src.start, Math.max(src.end, src.start + 0.1));
			if (!file) throw new Error("No sound under this part of the timeline");
			const heard = await transcribeWords({ media: file, name: file.name, signal: ctl.signal, onProgress: (stage, p) => ctl.onStage(stage, p) });
			const text = joinWords(heard.words);
			if (!text) throw new Error("No speech found in this part of the timeline.");
			return { type: "text", text, madeAt: Date.now(), sig: "" };
		}
		throw new Error("Pick a source first");
	},
};

/** Text written by the editor's own script helper (Gaziyav AI: studioApi.script «write»), from the wired idea or its own. */
export const generateTextRunner: NodeRunner = {
	price: () => FREE,
	async run(node, inputs, ctl) {
		// the window's field is «prompt» (params.ts); a wired idea comes first, the field joins it
		const own = (str(node.params.prompt) || str(node.params.idea)).trim();
		const wired = inputs.idea ? (inputs.idea[0]?.text ?? "").trim() : "";
		const idea = [wired, own].filter(Boolean).join("\n");
		if (!idea) throw new Error("Describe what the text is about first");
		ctl.onStage("Writing", 0);
		const seconds = typeof node.params.seconds === "number" && node.params.seconds > 0 ? node.params.seconds : 15;
		const r = await studioApi.script({ action: { kind: "write", idea }, current: str(node.params.text), seconds, context: str(node.params.context, "voice-over") }, ctl.signal);
		return { type: "text", text: r.text, madeAt: Date.now(), sig: "" };
	},
};
