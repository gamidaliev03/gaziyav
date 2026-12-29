// A compound clip's own sound and picture settings, carried down to the clips it plays (owner, 21.11: «звуковые
// настройки применить» to a compound like to any clip). Flattening (flatten.ts) replaces a compound by its inner
// clips; this hands each of them what was set on the compound, so preview and export both get it:
//   sound — mute (and its track's mute) and a still volume baked into the clip's own (dB add); a fade, ducking, pan
//           and audio effects of the compound; keyframed compound volume and its fades travel as an «outer» layer
//           the clip envelope multiplies in (sounds/mix/envelope.ts), over the compound's own place in time.
//   picture — the compound's effects (its Color and Effects tabs) after the clip's own.
// Pure: no editor core, no wasm.
import type { AnimationChannel, ChannelData, ElementAnimations, ScalarChannel } from "@/animation/types";
import { isLeafChannelData } from "@/animation/channel-data";
import type { TimelineElement, TimelineTrack } from "@/timeline/types";
import type { MediaTime } from "@/wasm";

/** Params key of the outer layers on a flattened clip (never saved: flattened tracks are made for playback only). */
export const OUTER_MIX = "compound.outerMix";

/** A nested compound held closed while Dismiss materializes only its parent. */
export const HELD_COMPOSITION = "timeline.compound-held";

/** One compound's gain over a clip inside it: its place (ticks, the flattened timeline's time), fades, volume curve. */
export interface OuterMixLayer {
	start: number;
	duration: number;
	fadeIn: number;
	fadeOut: number;
	/** Only when the compound's volume has keyframes: its base dB and the keyframes (ticks from `start`). */
	volume?: { base: number; animations: ElementAnimations };
}

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

const hasKeys = (animations: ElementAnimations | undefined, path: string) => {
	const keys = (animations?.[path] as { keys?: unknown[] } | undefined)?.keys;
	return Array.isArray(keys) && keys.length > 0;
};

const AUDIO_FX_PARAM = /^fx\.[a-z]+$/;

/** True when the compound has any sound setting of its own (else its clips are left exactly as they are). */
export function hasCompoundSound(compound: TimelineElement, trackMuted: boolean): boolean {
	const p = compound.params as Record<string, unknown>;
	return (
		trackMuted ||
		p.muted === true ||
		num(p.volume) !== 0 ||
		num(p.fadeIn) > 0 ||
		num(p.fadeOut) > 0 ||
		readOuterMix(p).length > 0 ||
		p.duckUnderVoice === true ||
		num(p.pan) !== 0 ||
		hasKeys(compound.animations, "volume") ||
		hasKeys(compound.animations, "pan") ||
		Object.keys(p).some((k) => AUDIO_FX_PARAM.test(k) && p[k] === true)
	);
}

const clampDb = (v: number) => Math.max(-60, Math.min(20, v));
const clampPan = (v: number) => Math.max(-100, Math.min(100, v));

/** A copied scalar curve with the same static offset as its base parameter.
 * Relative Bezier handles, key IDs and timing are preserved for Dismiss too. */
function offsetScalarKeys(animations: ElementAnimations | undefined, path: "volume" | "pan", offset: number, clamp: (v: number) => number): ElementAnimations | undefined {
	const channel = animations?.[path] as ScalarChannel | undefined;
	if (!Array.isArray(channel?.keys) || channel.keys.length === 0 || !channel.keys.every(k => typeof k.value === "number" && Number.isFinite(k.value))) return animations;
	return { ...animations, [path]: { ...channel, keys: channel.keys.map(k => ({ ...k, value: clamp(k.value + offset) })) } };
}

/** A clip inside the compound with the compound's sound on top of its own. */
export function withCompoundSound<T extends TimelineElement>(el: T, compound: TimelineElement, trackMuted: boolean): T {
	// Dismiss keeps nested compounds closed (temporarily marked as a held graphic).
	// They still play sound; do not drop the containing compound's mix settings
	// just because the nested composition was not expanded during this edit.
	if (el.type !== "audio" && el.type !== "video" && !(el.type === "graphic" && el.definitionId === HELD_COMPOSITION)) return el;
	const c = compound.params as Record<string, unknown>;
	const params: Record<string, unknown> = { ...(el.params as Record<string, unknown>) };
	if (trackMuted || c.muted === true) params.muted = true;
	const animatedVolume = hasKeys(compound.animations, "volume");
	let animations = el.animations;
	const volumeOffset = num(c.volume);
	if (!animatedVolume && volumeOffset !== 0) {
		params.volume = clampDb(num(params.volume) + volumeOffset);
		// Animated volume is resolved from its keys, not the base parameter.
		// Apply the same bounded dB offset to copied scalar keys, preserving the
		// original IDs, timings and relative Bezier handles. Dismiss can then
		// materialize the audible curve without persisting a render-only marker.
		animations = offsetScalarKeys(animations, "volume", volumeOffset, clampDb);
	}
	if (c.duckUnderVoice === true && params.voiceRole !== "yes") params.duckUnderVoice = true;
	const panOffset = num(c.pan);
	const animatedPan = hasKeys(compound.animations, "pan");
	if (animatedPan && !hasKeys(el.animations, "pan")) {
		// The compound's own keys are in its placed timeline clock. Its child
		// may start later or have already been cut/retimed. Transfer the whole
		// curve into the child's local clock, with its constant balance added.
		// Keep handles relative and preserve the authored channel for Dismiss.
		const parentPan = compound.animations?.pan as ScalarChannel;
		const childPan = num(params.pan);
		params.pan = clampPan(childPan + panOffset);
		if (parentPan.keys.every(k => typeof k.value === "number" && Number.isFinite(k.value))) {
			const shift = compound.startTime - el.startTime;
			animations = { ...animations, pan: { ...parentPan, keys: parentPan.keys.map(k => ({
				...k, time: (k.time + shift) as MediaTime, value: clampPan(k.value + childPan),
			})) } };
		}
	} else if (!animatedPan && panOffset !== 0) {
		// A static compound Balance belongs to the child's entire pan curve,
		// not just clips with a constant pan.
		params.pan = clampPan(num(params.pan) + panOffset);
		animations = offsetScalarKeys(animations, "pan", panOffset, clampPan);
	}
	// Two authored moving pan envelopes require a separate composition rule;
	// preserve the child's existing curve rather than overwriting its keys.
	// the compound's audio effects on every clip that doesn't have that effect itself (its settings with it)
	for (const [k, v] of Object.entries(c)) {
		if (!AUDIO_FX_PARAM.test(k) || v !== true || params[k] === true) continue;
		params[k] = true;
		for (const [sk, sv] of Object.entries(c)) if (sk.startsWith(`${k}.`)) params[sk] = sv;
	}
	if (num(c.fadeIn) > 0 || num(c.fadeOut) > 0 || animatedVolume) {
		const layer: OuterMixLayer = {
			start: compound.startTime,
			duration: compound.duration,
			fadeIn: Math.max(0, num(c.fadeIn)),
			fadeOut: Math.max(0, num(c.fadeOut)),
			...(animatedVolume ? { volume: { base: num(c.volume), animations: { volume: compound.animations?.volume } as ElementAnimations } } : {}),
		};
		params[OUTER_MIX] = [...readOuterMix(params), layer];
	}
	// A marked export's temporary compound may already carry the authored fade in
	// parent-time coordinates rather than new direct fades on the shortened window.
	// The child was placed in that same time above; preserve the envelope once,
	// alongside its own and any nested gain layers.
	const inherited = readOuterMix(c);
	if (inherited.length) params[OUTER_MIX] = [...readOuterMix(params), ...inherited];
	return { ...el, params: params as T["params"], ...(animations !== el.animations ? { animations } : {}) };
}

/** The outer layers on a flattened clip (none on a clip of the timeline itself). */
export function readOuterMix(params: Record<string, unknown> | undefined): OuterMixLayer[] {
	const list = params?.[OUTER_MIX];
	return Array.isArray(list) ? (list as OuterMixLayer[]) : [];
}

const VISUAL_TYPES = ["video", "image", "text", "sticker", "graphic"];
const isSet = (v: unknown) => typeof v === "string" && v !== "" && v !== "none";

/** True when the compound has a picture setting the renderer only sees on its clips (effects, In / Out / Loop, shadow). */
export function hasCompoundPicture(compound: TimelineElement): boolean {
	const p = compound.params as Record<string, unknown>;
	const fx = (compound as { effects?: unknown[] }).effects;
	return (Array.isArray(fx) && fx.length > 0) || isSet(p["anim.in"]) || isSet(p["anim.out"]) || isSet(p["anim.loop"]) || p["shadow.enabled"] === true;
}

/** Move the effect's scalar/discrete keys, including every leaf of a composite
 * parameter such as RGBA. Bezier handles are relative to their key and stay
 * unchanged; only the key's time origin moves. */
function shiftEffectChannel(data: ChannelData, delta: number): ChannelData {
	if (delta === 0) return data;
	const shift = (channel: AnimationChannel): AnimationChannel => ({
		...channel,
		keys: channel.keys.map(key => ({ ...key, time: (key.time + delta) as MediaTime })),
	}) as AnimationChannel;
	if (isLeafChannelData(data)) return shift(data);
	return Object.fromEntries(Object.entries(data).map(([key, channel]) => [key, isLeafChannelData(channel) ? shift(channel) : channel]));
}

/**
 * The compound's picture on a clip inside it: its effects (Color and Effects tabs) after the clip's own; its In
 * animation on the clips it starts with, its Out on the ones it ends with, its Loop on all (each clip keeps its own);
 * its drop shadow on the clips without one.
 */
export function withCompoundPicture<T extends TimelineElement>(el: T, compound: TimelineElement): T {
	if (!VISUAL_TYPES.includes(el.type)) return el;
	let out = el;
	const fx = (compound as { effects?: unknown[] }).effects;
	if (Array.isArray(fx) && fx.length > 0) {
		const own = (el as { effects?: { id?: string }[] }).effects ?? [];
		const ids = new Set(own.map((e) => e.id));
		const added = (fx as { id?: string }[]).filter((e) => !ids.has(e.id)).map((e) => ({ ...e, id: `${e.id}~${compound.id}` }));
		out = { ...out, effects: [...own, ...added] } as T;
		// the compound's effect keyframes (`effects.<id>.params.<key>`, compound time) follow, in the clip's own time
		const shift = compound.startTime - el.startTime;
		const moved: ElementAnimations = {};
		for (const e of added) {
			const from = `effects.${e.id?.slice(0, -(compound.id.length + 1))}.`;
			for (const [pathKey, channel] of Object.entries(compound.animations ?? {})) {
				if (!pathKey.startsWith(from) || !channel) continue;
				moved[`effects.${e.id}.${pathKey.slice(from.length)}`] = shiftEffectChannel(channel, shift);
			}
		}
		if (Object.keys(moved).length > 0) out = { ...out, animations: { ...(out.animations ?? {}), ...moved } };
	}
	const c = compound.params as Record<string, unknown>;
	const params: Record<string, unknown> = { ...(out.params as Record<string, unknown>) };
	let changed = false;
	const copy = (keys: string[]) => {
		for (const k of keys) if (c[k] !== undefined) params[k] = c[k];
		changed = true;
	};
	const tick = 1;
	if (isSet(c["anim.in"]) && !isSet(params["anim.in"]) && el.startTime <= compound.startTime + tick) copy(["anim.in", "anim.inDuration"]);
	if (isSet(c["anim.out"]) && !isSet(params["anim.out"]) && el.startTime + el.duration >= compound.startTime + compound.duration - tick) copy(["anim.out", "anim.outDuration"]);
	if (isSet(c["anim.loop"]) && !isSet(params["anim.loop"])) copy(["anim.loop", "anim.loopDuration"]);
	if (c["shadow.enabled"] === true && params["shadow.enabled"] !== true) copy(Object.keys(c).filter((k) => k.startsWith("shadow.")));
	return changed ? ({ ...out, params: params as T["params"] } as T) : out;
}

/** Whether a track of the timeline being flattened is muted (a compound on it is silent too). */
export const isTrackMuted = (track: TimelineTrack) => "muted" in track && track.muted === true;
