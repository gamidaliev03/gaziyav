// «This is used again» — Adobe's mark for a reused source, done on the piece that is really repeated: a thin line along
// the bottom of a clip. Four kinds of source, each matched only with its own kind (a picture and a sound are different
// sources, even when they come from one file):
//   · video and audio have a range: the line lies ONLY over the source range another clip plays too. Two halves of one
//     split are not a repeat (their ranges touch, they don't overlap), and the same media used twice with different
//     ranges gets only the overlap marked. A clip with a changed speed is marked over the same piece of the source;
//   · a photo has no range: every clip of a picture that is on the timeline more than once is marked whole;
//   · an adjustment layer (any effect-only element) has no source at all: it is marked whole when another one has the
//     same effect with the same settings.
// The pieces of one split photo or layer (they play on from one another) count once, as the halves of a split video do.
// All the uses of one source share one colour; another source gets another colour (the owner, 17.11 and 27.11).
import { getClipTimeAtSourceTime, getRetimeCurveTable } from "@/retime/resolve";
import type { RetimeConfig, TimelineElement, TimelineTrack } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";

/** Twelve hues that stay apart on the dark timeline and on each other's clips. */
export const DUPLICATE_LINE_COLORS = [
	"#f5b942", // amber
	"#38bdf8", // sky
	"#a78bfa", // violet
	"#34d399", // emerald
	"#f472b6", // pink
	"#fb923c", // orange
	"#60a5fa", // blue
	"#a3e635", // lime
	"#fde047", // yellow
	"#e879f9", // fuchsia
	"#2dd4bf", // teal
	"#fda4af", // rose
] as const;

/** Shorter overlaps are a frame of slop at a cut, not a reuse (0.1 s). */
const MIN_OVERLAP = TICKS_PER_SECOND * 0.1;
/** Two pieces of one split meet within this (ticks). */
const TOUCH = 2;

/** What is repeated: a stretch of a video or of a sound, a picture, an effect with its settings. */
export type DuplicateKind = "video" | "audio" | "image" | "effect";

/** One repeated stretch of a clip, as fractions of its width. */
export interface DuplicateSegment {
	from: number;
	to: number;
}

export interface DuplicateMark {
	/** The line's colour (one per source, the same for all its uses). */
	color: string;
	kind: DuplicateKind;
	/** How many clips share this source. */
	uses: number;
	/** The repeated stretches, in clip time (0…1): one whole stretch for a photo or an effect layer. */
	segments: DuplicateSegment[];
}

/** A clip's place in its source, in ticks. */
interface Use {
	element: TimelineElement;
	kind: DuplicateKind;
	/** The source, with its kind: clips are matched only inside one key. */
	key: string;
	/** What it plays of the source (a photo or a layer: its own trimmed span, read only to tell split pieces). */
	sourceStart: number;
	sourceEnd: number;
}

const retimeOf = (element: TimelineElement): RetimeConfig | undefined => (element.type === "video" || element.type === "audio" ? element.retime : undefined);

/** Average speed of a clip (a ramp's rate is its average: source span ÷ length). */
function rateOf(retime: RetimeConfig | undefined): number {
	if (!retime) return 1;
	const rate = getRetimeCurveTable(retime)?.rate ?? retime.rate;
	return Number.isFinite(rate) && rate > 0 ? rate : 1;
}

/** JSON with sorted keys and without ids (two copies of one layer differ only by them). */
function stable(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
	if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
	const record = value as Record<string, unknown>;
	return `{${Object.keys(record)
		.filter((key) => key !== "id" && record[key] !== undefined)
		.sort()
		.map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
		.join(",")}}`;
}

/** An effect layer's identity: the effect and everything set on it. An element is immutable, so its key is kept. */
const effectKeys = new WeakMap<TimelineElement, string>();
function effectKey(element: Extract<TimelineElement, { type: "effect" }>): string {
	let key = effectKeys.get(element);
	if (key === undefined) {
		key = `effect:${element.effectType}:${element.primaryEffectEnabled !== false}:${stable(element.params)}:${stable(element.effects ?? [])}:${stable(element.animations ?? null)}:${stable(element.transition ?? null)}`;
		effectKeys.set(element, key);
	}
	return key;
}

function usageOf(element: TimelineElement): Use | null {
	if (!(element.duration > 0)) return null;
	const trim = element.trimStart ?? 0;
	switch (element.type) {
		case "video":
		case "audio": {
			// a library sound has no media of its own: its address is its source
			const source = element.type === "video" ? element.mediaId : element.sourceType === "library" ? (element.sourceUrl ? `lib:${element.sourceUrl}` : "") : element.mediaId;
			if (!source) return null;
			return { element, kind: element.type, key: `${element.type}:${source}`, sourceStart: trim, sourceEnd: trim + element.duration * rateOf(element.retime) };
		}
		case "image":
			return element.mediaId ? { element, kind: "image", key: `image:${element.mediaId}`, sourceStart: trim, sourceEnd: trim + element.duration } : null;
		case "effect":
			return element.effectType || element.effects?.length || element.transition
				? { element, kind: "effect", key: effectKey(element), sourceStart: trim, sourceEnd: trim + element.duration }
				: null;
		default:
			return null;
	}
}

/** Where a source time lies in the clip, 0…1 (through the speed ramp when the clip has one). */
function clipFraction(use: Use, sourceTime: number): number {
	const { element } = use;
	const span = use.sourceEnd - use.sourceStart;
	if (!(span > 0)) return 0;
	const retime = retimeOf(element);
	const linear = (sourceTime - use.sourceStart) / span;
	const fraction = retime && getRetimeCurveTable(retime) ? getClipTimeAtSourceTime({ sourceTime: sourceTime - use.sourceStart, retime, duration: element.duration }) / element.duration : linear;
	return Math.min(1, Math.max(0, fraction));
}

/** The repeated stretches of the clips of one video or sound: `index → segments` (clips sorted by where they start in the source). */
function rangedSegments(list: Use[]): Map<Use, DuplicateSegment[]> {
	const out = new Map<Use, DuplicateSegment[]>();
	const sorted = [...list].sort((a, b) => a.sourceStart - b.sourceStart);
	const add = (use: Use, from: number, to: number) => {
		const segment = { from: clipFraction(use, from), to: clipFraction(use, to) };
		const segments = out.get(use);
		if (segments) segments.push(segment);
		else out.set(use, [segment]);
	};
	for (let i = 0; i < sorted.length; i++) {
		const use = sorted[i];
		// the clips after it start later in the source: the overlap runs from their start; touching ranges (a split) end the walk
		for (let j = i + 1; j < sorted.length; j++) {
			const other = sorted[j];
			if (use.sourceEnd - other.sourceStart < MIN_OVERLAP) break;
			const to = Math.min(use.sourceEnd, other.sourceEnd);
			if (to - other.sourceStart < MIN_OVERLAP) continue;
			add(use, other.sourceStart, to);
			add(other, other.sourceStart, to);
		}
	}
	for (const [use, segments] of out) {
		segments.sort((a, b) => a.from - b.from);
		// One stretch when neighbours meet
		const merged: DuplicateSegment[] = [];
		for (const segment of segments) {
			const last = merged.at(-1);
			if (last && segment.from - last.to < 0.002) last.to = Math.max(last.to, segment.to);
			else merged.push({ ...segment });
		}
		out.set(use, merged);
	}
	return out;
}

/**
 * Whether the clips of one photo or one layer are a repeat: more than one clip once the pieces of a split are counted
 * as one (a piece plays on from the one before it: it starts where that one ends, on the timeline and in its own span).
 */
function isRepeated(list: Use[]): boolean {
	if (list.length < 2) return false;
	const sorted = [...list].sort((a, b) => a.element.startTime - b.element.startTime);
	let runs = 1;
	for (let i = 1; i < sorted.length; i++) {
		const before = sorted[i - 1];
		const use = sorted[i];
		const playsOn = Math.abs(before.element.startTime + before.element.duration - use.element.startTime) <= TOUCH && Math.abs(before.sourceEnd - use.sourceStart) <= TOUCH;
		if (!playsOn) runs++;
	}
	return runs > 1;
}

const WHOLE: readonly DuplicateSegment[] = [{ from: 0, to: 1 }];

const sameMark = (a: DuplicateMark, b: DuplicateMark): boolean =>
	a.color === b.color && a.kind === b.kind && a.uses === b.uses && a.segments.length === b.segments.length && a.segments.every((s, i) => s.from === b.segments[i].from && s.to === b.segments[i].to);

/** The marks of the last call: a clip whose mark did not change keeps the same object (and does not draw again). */
let last = new Map<string, DuplicateMark>();

/**
 * Every repeated stretch, per element: `elementId → { color, kind, uses, segments }`. An element with no repetition is
 * not in the map at all (it wears no line).
 */
export function duplicateMarks(tracks: ReadonlyArray<TimelineTrack> | null | undefined): Map<string, DuplicateMark> {
	const out = new Map<string, DuplicateMark>();
	if (!tracks) return out;
	const perSource = new Map<string, Use[]>();
	for (const track of tracks) {
		for (const element of track.elements as TimelineElement[]) {
			const use = usageOf(element);
			if (!use) continue;
			const list = perSource.get(use.key);
			if (list) list.push(use);
			else perSource.set(use.key, [use]);
		}
	}
	// the repeated sources and what each of their clips repeats
	const repeated: Array<{ list: Use[]; first: number; firstId: string; segments: Map<Use, readonly DuplicateSegment[]> }> = [];
	for (const list of perSource.values()) {
		if (list.length < 2) continue;
		const ranged = list[0].kind === "video" || list[0].kind === "audio";
		const segments: Map<Use, readonly DuplicateSegment[]> = ranged ? rangedSegments(list) : isRepeated(list) ? new Map(list.map((use) => [use, WHOLE])) : new Map();
		if (segments.size === 0) continue;
		const head = list.reduce((a, b) => (b.element.startTime < a.element.startTime || (b.element.startTime === a.element.startTime && b.element.id < a.element.id) ? b : a));
		repeated.push({ list, first: head.element.startTime, firstId: head.element.id, segments });
	}
	// The order the repeated sources first appear on the timeline decides their colours: each its own while the hues
	// last, whatever its kind — a picture never wears the colour of a sound.
	repeated.sort((a, b) => a.first - b.first || a.firstId.localeCompare(b.firstId));
	repeated.forEach(({ list, segments }, order) => {
		const color = DUPLICATE_LINE_COLORS[order % DUPLICATE_LINE_COLORS.length];
		for (const [use, stretches] of segments) {
			const mark: DuplicateMark = { color, kind: use.kind, uses: list.length, segments: stretches as DuplicateSegment[] };
			const before = last.get(use.element.id);
			out.set(use.element.id, before && sameMark(before, mark) ? before : mark);
		}
	});
	last = out;
	return out;
}
