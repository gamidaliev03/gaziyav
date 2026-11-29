// «на любой видюхе»). Every card runs the SAME flagship files: ComfyUI keeps what fits in the card's memory and streams
// the rest from the host's RAM each step, so a smaller card is slower, never a smaller model. Pure: no network.
import type { CardClass, OwnMeta } from "./catalog";

/** Speed of each card against an RTX 4090 (public generation benchmarks, rounded: a hint, not a promise). */
export const SPEED: Record<string, number> = {
	"RTX A4000": 0.35,
	"RTX 4060 Ti": 0.35,
	L4: 0.35,
	A10: 0.4,
	"RTX 4000Ada": 0.4,
	"RTX A4500": 0.42,
	"RTX A5000": 0.5,
	"RTX 4070 Ti": 0.55,
	"RTX 4070 Ti SUPER": 0.6,
	"RTX 3090": 0.6,
	"RTX 3090 Ti": 0.65,
	A40: 0.6,
	"RTX A6000": 0.65,
	"RTX 5070 Ti": 0.65,
	"RTX 4080": 0.75,
	"RTX 4080S": 0.8,
	"RTX 4080 SUPER": 0.8,
	"RTX 5000Ada": 0.75,
	"RTX 5080": 0.85,
	"A100 PCIE": 0.9,
	A100X: 0.9,
	L40: 0.95,
	"RTX 4090": 1,
	"RTX 6000Ada": 1,
	"A100 SXM4": 1,
	L40S: 1.05,
	"RTX PRO 4000": 0.6,
	"RTX PRO 4500": 0.8,
	"RTX PRO 5000": 1.1,
	"RTX 5090": 1.35,
	"RTX PRO 6000 Max-Q": 1.3,
	"H100 PCIE": 1.4,
	"RTX PRO 6000 S": 1.45,
	"RTX PRO 6000 WS": 1.5,
	"RTX PRO 6000": 1.5,
	"H100 NVL": 1.6,
	"H100 SXM": 1.8,
	H200: 1.9,
	"H200 NVL": 1.8,
	B200: 2.5,
};
/** The card each class's seconds in the manifest are for: its speed and its memory (GB). */
export const CLASS_REF: Record<CardClass, number> = { light: 1, fast: 1.35, big: 1.5 };
export const CLASS_VRAM_GB: Record<CardClass, number> = { light: 24, fast: 32, big: 96 };
/**
 * The honest floor: cards with less memory are never offered (a 14B video model streams most of itself every step on
 * them: one clip takes hours). Vast reports a 16 GB card as 15.x GB.
 */
export const VRAM_FLOOR_GB = 15;
/** A time the owner calls sensible for one unit (s): over it the card list says «long» and «Auto» takes a larger card. */
// ~30 s is not sensible: «Auto» takes the larger card (the 5090 class) instead of a slow cheap one
export const SENSIBLE_SECONDS: Record<string, number> = { image: 30, run: 30, clip: 180, second: 30, "1k-chars": 60 };

export const speedOf = (card: string, vramGb: number): number =>
	SPEED[card] ?? SPEED[card.replace(/_/g, " ")] ?? (vramGb >= 79 ? 1.2 : vramGb >= 31 ? 0.8 : 0.5);

/** How much slower a step gets when the largest file does not fit (the part past ~85 % of the memory crosses PCIe each step). */
export function offloadFactor(workGb: number | undefined, vramGb: number): number {
	const usable = vramGb * 0.85;
	return !workGb || workGb <= usable ? 1 : 1 + (1.5 * (workGb - usable)) / usable;
}

export const classOfVram = (vramGb: number): CardClass | null => (vramGb >= 79 ? "big" : vramGb >= 31 ? "fast" : vramGb >= VRAM_FLOOR_GB ? "light" : null);

/** The model fits that card at all (a backend that cannot stream from RAM needs its whole memory). */
export const fitsCard = (meta: Pick<OwnMeta, "minVramGb">, vramGb: number): boolean => !meta.minVramGb || vramGb >= meta.minVramGb - 0.5;

/** Seconds of one unit (`meta.seconds[].per`) on that card: its class's figure scaled by the card's speed and the streaming. */
export function unitSecondsOn(meta: Pick<OwnMeta, "seconds" | "workGb">, card: string, vramGb: number, measuredBase?: number | null): number | undefined {
	const cls = classOfVram(vramGb) ?? "light";
	const s = meta.seconds[cls] ?? meta.seconds.big ?? Object.values(meta.seconds)[0];
	if (!s) return undefined;
	const base = measuredBase && measuredBase > 0 ? measuredBase : s.base;
	return (base * CLASS_REF[cls] * offloadFactor(meta.workGb, vramGb)) / speedOf(card, vramGb) / offloadFactor(meta.workGb, CLASS_VRAM_GB[cls]);
}

/** The model's one unit on that card is over the sensible time (the list says «long»; «Auto» does not take that card). */
export function slowOn(meta: Pick<OwnMeta, "seconds" | "workGb">, card: string, vramGb: number): boolean {
	const s = unitSecondsOn(meta, card, vramGb);
	const per = Object.values(meta.seconds)[0]?.per ?? "image";
	return s !== undefined && s > (SENSIBLE_SECONDS[per] ?? 600);
}

/** The host RAM the model needs on that card (GB): the whole model when part of it streams from RAM, else none asked. */
export const ramNeedGb = (meta: Pick<OwnMeta, "ramGb" | "workGb">, vramGb: number): number =>
	meta.ramGb && offloadFactor(meta.workGb, vramGb) > 1 ? meta.ramGb : 0;
