/**
 * What a gesture on the keyframe lanes does to a clip's animations — pure functions over `element.animations`
 * (the inspector's ◆, the player and the connector read the very same data). Bun-tested.
 */
import { isCompositeChannelData, isLeafChannelData } from "@/animation/channel-data";
import { applyKeyframeEase } from "@/animation/keyframe-ease";
import { isScalarChannel, normalizeChannel, normalizeScalarChannel } from "@/animation/interpolation";
import type {
	AnimationChannel,
	AnimationPath,
	ChannelData,
	CurveHandle,
	ElementAnimations,
	ScalarAnimationChannel,
	ScalarAnimationKey,
	SelectedKeyframeRef,
} from "@/animation/types";
import { generateUUID } from "@/utils/id";
import { type MediaTime, roundMediaTime } from "@/wasm";

/** The interpolation choices of a key (the lane's right-click menu and the inspector's ◆). */
export type KeyInterpolation = "linear" | "hold" | "ease-in" | "ease-out" | "ease-in-out" | "bezier";

export const KEY_INTERPOLATIONS: ReadonlyArray<{ id: KeyInterpolation; label: string }> = [
	{ id: "linear", label: "Linear" },
	{ id: "hold", label: "Hold" },
	{ id: "ease-in", label: "Ease in" },
	{ id: "ease-out", label: "Ease out" },
	{ id: "ease-in-out", label: "Ease in-out" },
	{ id: "bezier", label: "Bezier" },
];

const time = (ticks: number): MediaTime => roundMediaTime({ time: ticks });

// ───────────────────────── move / copy ─────────────────────────

export interface KeyRef {
	propertyPath: AnimationPath;
	keyframeId: string;
}

type AnyKey = { id: string; time: MediaTime; value: unknown };

/**
 * The keys of one channel after a move: the moved keys (or their copies) at their new places; a key the move lands on
 * is replaced (After Effects, Premiere — two keys on one frame showed one value).
 */
function moveChannelKeys<TKey extends AnyKey>({
	keys,
	moving,
	dt,
	duration,
	copyIds,
	valueFor,
}: {
	keys: readonly TKey[];
	moving: ReadonlySet<string>;
	dt: number;
	duration: number;
	/** Copy mode: the new id of each copied key (shared by the components of a composite channel). */
	copyIds: Map<string, string> | null;
	valueFor: (key: TKey) => TKey["value"];
}): TKey[] {
	const moved: TKey[] = [];
	for (const key of keys) {
		if (!moving.has(key.id)) continue;
		const nextTime = time(Math.min(duration, Math.max(0, key.time + dt)));
		const id = copyIds ? (copyIds.get(key.id) ?? key.id) : key.id;
		moved.push({ ...key, id, time: nextTime, value: valueFor(key) });
	}
	const landing = new Set(moved.map((key) => key.time));
	const stay = keys.filter((key) => (copyIds ? true : !moving.has(key.id)) && !landing.has(key.time));
	return [...stay, ...moved];
}

/**
 * Moves (or, with `copy`, copies) keys of one clip by `dt` ticks, clamped to the clip, and gives each scalar key the
 * value `valueFor(path, value)` returns. Returns the new animations and the refs of the keys that moved (or the copies).
 */
export function moveKeys({
	animations,
	keys,
	dt,
	duration,
	copy = false,
	valueFor,
}: {
	animations: ElementAnimations | undefined;
	keys: readonly KeyRef[];
	dt: number;
	duration: number;
	copy?: boolean;
	valueFor?: (path: AnimationPath, value: number) => number;
}): { animations: ElementAnimations | undefined; moved: KeyRef[] } {
	if (!animations || keys.length === 0) return { animations, moved: [] };
	const byPath = new Map<AnimationPath, Set<string>>();
	for (const ref of keys) {
		const set = byPath.get(ref.propertyPath) ?? new Set<string>();
		set.add(ref.keyframeId);
		byPath.set(ref.propertyPath, set);
	}
	const next: ElementAnimations = { ...animations };
	const moved: KeyRef[] = [];
	for (const [path, ids] of byPath) {
		const data = animations[path];
		if (!data) continue;
		const copyIds = copy ? new Map([...ids].map((id) => [id, generateUUID()])) : null;
		const moveOne = (channel: AnimationChannel, withValues: boolean): AnimationChannel => {
			if (isScalarChannel(channel)) {
				const keysNext = moveChannelKeys({
					keys: channel.keys,
					moving: ids,
					dt,
					duration,
					copyIds,
					valueFor: (key) => (withValues && valueFor ? valueFor(path, key.value) : key.value),
				});
				return normalizeScalarChannel({ channel: { ...channel, keys: keysNext } });
			}
			const keysNext = moveChannelKeys({ keys: channel.keys, moving: ids, dt, duration, copyIds, valueFor: (key) => key.value });
			return normalizeChannel({ channel: { ...channel, keys: keysNext } });
		};
		if (isLeafChannelData(data)) next[path] = moveOne(data, true);
		else if (isCompositeChannelData(data)) {
			const composite: Record<string, AnimationChannel | undefined> = {};
			for (const [component, channel] of Object.entries(data)) composite[component] = channel ? moveOne(channel, false) : channel;
			next[path] = composite as ChannelData;
		}
		for (const id of ids) moved.push({ propertyPath: path, keyframeId: copyIds?.get(id) ?? id });
	}
	return { animations: next, moved };
}

// ───────────────────────── Bezier handles ─────────────────────────

function straightRight(from: ScalarAnimationKey, to: ScalarAnimationKey): CurveHandle {
	return { dt: time((to.time - from.time) / 3), dv: (to.value - from.value) / 3 };
}

/** The handle a key shows on a side (its own, or the straight one a Bezier segment uses without one). */
export function handleOf(
	channel: ScalarAnimationChannel,
	index: number,
	side: "left" | "right",
): CurveHandle | null {
	const key = channel.keys[index];
	if (!key) return null;
	if (side === "right") {
		const next = channel.keys[index + 1];
		if (!next || key.segmentToNext !== "bezier") return null;
		return key.rightHandle ?? straightRight(key, next);
	}
	const previous = channel.keys[index - 1];
	if (!previous || previous.segmentToNext !== "bezier") return null;
	return key.leftHandle ?? { dt: time(-(key.time - previous.time) / 3), dv: -(key.value - previous.value) / 3 };
}

/**
 * A key's handle dragged to `handle` (dt in ticks from the key, dv in the value's units). Aligned (the default) turns
 * the other side with it at its own length, as Adobe's graph does; `broken` (⌥) leaves the other side where it is.
 */
export function setKeyHandle({
	animations,
	path,
	keyframeId,
	side,
	handle,
	broken = false,
}: {
	animations: ElementAnimations | undefined;
	path: AnimationPath;
	keyframeId: string;
	side: "left" | "right";
	handle: { dt: number; dv: number };
	broken?: boolean;
}): ElementAnimations | undefined {
	const data = animations?.[path];
	if (!animations || !data || !isLeafChannelData(data) || !isScalarChannel(data)) return animations;
	const channel = normalizeScalarChannel({ channel: data });
	const keys = [...channel.keys];
	const index = keys.findIndex((key) => key.id === keyframeId);
	if (index < 0) return animations;
	const key = { ...keys[index] };
	const previous = keys[index - 1];
	const next = keys[index + 1];
	if (side === "right") {
		if (!next) return animations;
		const dt = Math.min(next.time - key.time, Math.max(1, handle.dt));
		key.rightHandle = { dt: time(dt), dv: handle.dv };
		key.segmentToNext = "bezier";
		if (!broken && previous && previous.segmentToNext === "bezier") {
			const otherDt = key.leftHandle?.dt ?? time(-(key.time - previous.time) / 3);
			key.leftHandle = { dt: otherDt, dv: (handle.dv / dt) * otherDt };
		}
	} else {
		if (!previous) return animations;
		const dt = Math.max(-(key.time - previous.time), Math.min(-1, handle.dt));
		key.leftHandle = { dt: time(dt), dv: handle.dv };
		if (previous.segmentToNext !== "bezier") {
			keys[index - 1] = { ...previous, segmentToNext: "bezier", rightHandle: previous.rightHandle ?? straightRight(previous, key) };
		}
		if (!broken && next && key.segmentToNext === "bezier") {
			const otherDt = key.rightHandle?.dt ?? time((next.time - key.time) / 3);
			key.rightHandle = { dt: otherDt, dv: (handle.dv / dt) * otherDt };
		}
	}
	key.tangentMode = broken ? "broken" : "aligned";
	keys[index] = key;
	return { ...animations, [path]: normalizeScalarChannel({ channel: { ...channel, keys } }) };
}

// ───────────────────────── interpolation ─────────────────────────

/** Bezier with smooth handles (After Effects' «auto Bezier»): the curve passes each key at its neighbours' slope. */
function smoothBezier(channel: ScalarAnimationChannel, ids: ReadonlySet<string>): ScalarAnimationChannel {
	const keys = [...channel.keys];
	for (let i = 0; i < keys.length; i++) {
		if (!ids.has(keys[i].id)) continue;
		const key = { ...keys[i] };
		const previous = keys[i - 1];
		const next = keys[i + 1];
		const slope = previous && next
			? (next.value - previous.value) / Math.max(1, next.time - previous.time)
			: next
				? (next.value - key.value) / Math.max(1, next.time - key.time)
				: previous
					? (key.value - previous.value) / Math.max(1, key.time - previous.time)
					: 0;
		if (next) {
			const dt = (next.time - key.time) / 3;
			key.rightHandle = { dt: time(dt), dv: slope * dt };
			key.segmentToNext = "bezier";
		}
		if (previous) {
			const dt = -(key.time - previous.time) / 3;
			key.leftHandle = { dt: time(dt), dv: slope * dt };
			// A hold before the key stays a hold (as the eases leave it).
			if (previous.segmentToNext === "linear") {
				keys[i - 1] = { ...previous, segmentToNext: "bezier", rightHandle: previous.rightHandle ?? straightRight(previous, key) };
			}
		}
		key.tangentMode = "aligned";
		keys[i] = key;
	}
	return normalizeScalarChannel({ channel: { ...channel, keys } });
}

const EASE_OF: Record<Exclude<KeyInterpolation, "bezier">, Parameters<typeof applyKeyframeEase>[0]["ease"]> = {
	linear: "linear",
	hold: "hold",
	"ease-in": "ease-in",
	"ease-out": "ease-out",
	"ease-in-out": "ease",
};

/** Sets the interpolation of the given keys (several paths of one clip). Discrete keys (a colour) only hold. */
export function applyInterpolation({
	animations,
	keys,
	kind,
}: {
	animations: ElementAnimations | undefined;
	keys: readonly KeyRef[];
	kind: KeyInterpolation;
}): ElementAnimations | undefined {
	let next = animations;
	const byPath = new Map<AnimationPath, Set<string>>();
	for (const ref of keys) {
		const set = byPath.get(ref.propertyPath) ?? new Set<string>();
		set.add(ref.keyframeId);
		byPath.set(ref.propertyPath, set);
	}
	for (const [path, ids] of byPath) {
		if (kind !== "bezier") {
			next = applyKeyframeEase({ animations: next, propertyPath: path, keyframeIds: ids, ease: EASE_OF[kind] });
			continue;
		}
		const data = next?.[path];
		if (!next || !data || !isLeafChannelData(data) || !isScalarChannel(data)) continue;
		next = { ...next, [path]: smoothBezier(normalizeScalarChannel({ channel: data }), ids) };
	}
	return next;
}

/** What a key's interpolation reads as in the menu (the side going out of the key first, then the side coming in). */
export function classifyInterpolation(channel: AnimationChannel | undefined, keyframeId: string): KeyInterpolation | null {
	if (!channel || !isScalarChannel(channel)) return channel ? "hold" : null;
	const normalized = normalizeScalarChannel({ channel });
	const index = normalized.keys.findIndex((key) => key.id === keyframeId);
	if (index < 0) return null;
	const key = normalized.keys[index];
	const previous = normalized.keys[index - 1];
	const next = normalized.keys[index + 1];
	// a hold is the key's own choice, also on the last key (nothing follows to jump to, but it was chosen: the menu ticks it)
	if (key.segmentToNext === "step") return "hold";
	type Side = "linear" | "flat" | "curve" | null;
	// a Bezier side without a handle of its own is drawn straight: it reads as linear
	const sideOf = (segment: ScalarAnimationKey["segmentToNext"], handle: CurveHandle | undefined): Side =>
		segment === "linear" || !handle ? "linear" : Math.abs(handle.dv) < 1e-9 ? "flat" : "curve";
	const outSide: Side = !next ? null : sideOf(key.segmentToNext, key.rightHandle);
	// a hold before the key is the key before's own choice: it does not count here
	const inSide: Side = !previous || previous.segmentToNext === "step" ? null : sideOf(previous.segmentToNext, key.leftHandle);
	if (outSide === null && inSide === null) return key.segmentToNext === "bezier" ? "bezier" : "linear";
	if ((outSide ?? "linear") === "linear" && (inSide ?? "linear") === "linear") return "linear";
	// a first or a last key eased on its one side reads as eased in and out (the two are the same there)
	if ((outSide === "flat" || outSide === null) && (inSide === "flat" || inSide === null)) return "ease-in-out";
	if (outSide === "flat") return "ease-out";
	if (inSide === "flat") return "ease-in";
	return "bezier";
}

/** The channel a ref's key lives in (the first component of a composite one). */
export function channelOfPath(animations: ElementAnimations | undefined, path: AnimationPath): AnimationChannel | undefined {
	const data = animations?.[path];
	if (!data) return undefined;
	if (isLeafChannelData(data)) return data;
	if (isCompositeChannelData(data)) return Object.values(data).find((channel): channel is AnimationChannel => !!channel);
	return undefined;
}

/** The one interpolation every given key has, or null when they differ (no tick in the menu). */
export function commonInterpolation(animations: ElementAnimations | undefined, keys: readonly KeyRef[]): KeyInterpolation | null {
	let common: KeyInterpolation | null = null;
	for (const ref of keys) {
		const kind = classifyInterpolation(channelOfPath(animations, ref.propertyPath), ref.keyframeId);
		if (!kind) continue;
		if (common && common !== kind) return null;
		common = kind;
	}
	return common;
}

/** Refs of one clip's keys, for the editor's selection. */
export function toSelectedRefs(trackId: string, elementId: string, keys: readonly KeyRef[]): SelectedKeyframeRef[] {
	return keys.map((key) => ({ trackId, elementId, propertyPath: key.propertyPath, keyframeId: key.keyframeId }));
}
