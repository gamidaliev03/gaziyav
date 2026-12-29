// Playback-only clock for the non-text visual presets of a compound's leaves.
// Keyframes and source trims already use their own retimed clip clock. Presets
// instead need the original clip's phase and duration (including fitted edges).
import type { TimelineElement } from "@/timeline/types";

type PresetKind = "in" | "out" | "loop";
const kinds: PresetKind[] = ["in", "out", "loop"];
const key = (kind: PresetKind) => `render.presetClock.${kind}`;
const isSet = (v: unknown) => typeof v === "string" && v.length > 0 && v !== "none";
interface Clock { offset: number; duration: number; rate: number; otherEdge: boolean }
export function readVisualPresetClock(params: Record<string, unknown>, kind: PresetKind): Clock | undefined {
 const c = params[key(kind)] as Clock | undefined;
 return c && Number.isFinite(c.offset) && Number.isFinite(c.duration) && c.duration >= 0 && Number.isFinite(c.rate) && c.rate > 0 ? c : undefined;
}

/** Map an authored leaf clock through an additional head cut or speed change.
 * Each preset has its own clock so a parent preset copied onto a different,
 * unanimated edge is still timed in the parent's normal placed clip clock. */
export function mapVisualPresetClock<T extends TimelineElement>(source: T, placed: T, head: number, rate: number): T {
 if (source.type !== "image" && source.type !== "video" && source.type !== "sticker" && !(source.type === "graphic" && typeof source.params.sceneId !== "string")) return placed;
 const authored = source.params as Record<string, unknown>;
 let params: Record<string, unknown> | undefined;
 for (const kind of kinds) {
  if (!isSet(authored[`anim.${kind}`])) continue;
  const old = readVisualPresetClock(authored, kind) ?? {
   offset: 0, duration: source.duration, rate: 1,
   otherEdge: kind === "in" ? isSet(authored["anim.out"]) : kind === "out" ? isSet(authored["anim.in"]) : false,
  };
  (params ??= { ...placed.params })[key(kind)] = { ...old, offset: old.offset + head * old.rate, rate: old.rate * rate };
 }
 return params ? { ...placed, params: params as T["params"] } : placed;
}
