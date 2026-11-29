// The fades a clip's handles set (components/fade-handles.tsx): its sound (params fadeIn / fadeOut — the mix envelope
// plays and exports them) and its picture (the In / Out animation «fade»).
import type { TimelineElement } from "@/timeline/types";

export type FadeSide = "in" | "out";
type Side = FadeSide;

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** Which fades a clip has: its sound (audio, video) and its picture (video, pictures). */
export function fadeKinds(element: TimelineElement): { sound: boolean; picture: boolean } {
	return { sound: element.type === "audio" || element.type === "video", picture: element.type === "video" || element.type === "image" };
}

/** The fade a clip shows now, seconds: the picture's «fade» animation, else its sound fade. */
export function fadeOf(element: TimelineElement, side: Side): number {
	const params = (element.params ?? {}) as Record<string, unknown>;
	const anim = params[side === "in" ? "anim.in" : "anim.out"];
	if (fadeKinds(element).picture && anim === "fade") return num(params[side === "in" ? "anim.inDuration" : "anim.outDuration"]);
	return num(params[side === "in" ? "fadeIn" : "fadeOut"]);
}

/**
 * The params for a fade of `seconds` on one side: the sound fade and the picture's «fade» animation together (another
 * In / Out animation the clip has keeps its kind and takes the length). 0 removes both.
 */
export function fadeParams(element: TimelineElement, side: Side, seconds: number): Record<string, unknown> {
	const params = (element.params ?? {}) as Record<string, unknown>;
	const { sound, picture } = fadeKinds(element);
	const out: Record<string, unknown> = {};
	if (sound) out[side === "in" ? "fadeIn" : "fadeOut"] = seconds;
	if (picture) {
		const kindKey = side === "in" ? "anim.in" : "anim.out";
		const lengthKey = side === "in" ? "anim.inDuration" : "anim.outDuration";
		const kind = params[kindKey];
		const own = typeof kind === "string" && kind !== "none" && kind !== "fade";
		if (seconds <= 0) {
			if (!own) out[kindKey] = "none";
		} else {
			if (!own) out[kindKey] = "fade";
			out[lengthKey] = seconds;
		}
	}
	return out;
}


/**
 * The longest a fade can be: what is left of the clip after the other side's fade (the two never cross), at most `max`.
 * Not half the clip each: a 5 s clip with a 0.5 s fade-out takes a 4.5 s fade-in (the handle stopped at 2.5 s while the
 * inspector went further, and its dot sat at the wrong place for a longer one).
 */
export function fadeLimit(duration: number, otherFade: number, max = 10): number {
	return Math.max(0, Math.min(max, duration - Math.max(0, Number.isFinite(otherFade) ? otherFade : 0)));
}

export const FADE_NEAR_FRAMES = 12;
// The dot sits 16 px in from the corner (clear of the trim handle): the band is never narrower than that place needs,
// and at a deep zoom, where 12 frames are hundreds of pixels, it does not grow back into «the whole clip».
const FADE_NEAR_MIN_PX = 28;
const FADE_NEAR_MAX_PX = 64;

/** The width, px, of the band at a clip's edge in which that side's fade dot shows. */
export function fadeNearPx(pxPerSecond: number, secondsPerFrame: number): number {
	const frames = FADE_NEAR_FRAMES * (pxPerSecond > 0 ? pxPerSecond : 0) * (secondsPerFrame > 0 ? secondsPerFrame : 1 / 30);
	return Math.max(FADE_NEAR_MIN_PX, Math.min(FADE_NEAR_MAX_PX, frames));
}

/** The side whose fade dot the pointer is near (`x` from the clip's left edge, px), or null over the clip's middle. */
export function fadeNearSide(x: number, width: number, band: number): FadeSide | null {
	if (!(width > 0) || !Number.isFinite(x)) return null;
	// a short clip: the two bands meet in the middle and the nearer edge wins (never both dots)
	const reach = Math.min(band, width / 2);
	if (x <= reach) return "in";
	if (x >= width - reach) return "out";
	return null;
}
