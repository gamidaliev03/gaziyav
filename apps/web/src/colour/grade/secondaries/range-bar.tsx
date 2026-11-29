"use client";

// One range of the qualifier: Hue, Saturation or Luminance, drawn over its own scale. The selected part is clear, the
// rest dimmed by exactly the key the matte pass makes there (the same function, params.ts), so the softness shows as it
// works. Two tall ticks are the low and high ends, two short ones under the bar the softness; dragging inside the
// range moves it whole. The hue wraps: a range may run across red.
import { useRef } from "react";
import type { ColorEdit } from "@/effects/components/color-controls";
import type { ParamValues } from "@/params";
import { band, hueBand, qNumber } from "./params";

export type RangeKind = "hue" | "sat" | "lum";

const KEYS: Record<RangeKind, { a: string; b: string; soft: string }> = {
	hue: { a: "qHue", b: "qHueW", soft: "qHueSoft" },
	sat: { a: "qSatLo", b: "qSatHi", soft: "qSatSoft" },
	lum: { a: "qLumLo", b: "qLumHi", soft: "qLumSoft" },
};

const SCALE: Record<RangeKind, string> = {
	hue: "linear-gradient(to right,#f00,#ff0 16.67%,#0f0 33.33%,#0ff 50%,#00f 66.67%,#f0f 83.33%,#f00)",
	sat: "linear-gradient(to right,#808080,#e03030)",
	lum: "linear-gradient(to right,#000,#fff)",
};

/** Stops the dimming is drawn with. */
const COLUMNS = 96;
/** A tick is caught within this many CSS pixels. */
const HIT = 7;

type Grab = "lo" | "hi" | "softLo" | "softHi" | "move";

/** The range in the bar's own units (degrees for hue, 0…1 else): low, high, softness. */
function rangeOf(kind: RangeKind, p: ParamValues): { lo: number; hi: number; soft: number; full: number } {
	const k = KEYS[kind];
	if (kind === "hue") {
		const c = qNumber(p, k.a);
		const w = qNumber(p, k.b);
		return { lo: c - w / 2, hi: c + w / 2, soft: qNumber(p, k.soft), full: 360 };
	}
	return { lo: qNumber(p, k.a), hi: qNumber(p, k.b), soft: qNumber(p, k.soft), full: 1 };
}

function patchOf(kind: RangeKind, lo: number, hi: number, soft: number): ParamValues {
	const k = KEYS[kind];
	if (kind === "hue") {
		const w = Math.min(360, Math.max(0, hi - lo));
		const c = ((((lo + hi) / 2) % 360) + 360) % 360;
		return { [k.a]: Math.round(c * 10) / 10, [k.b]: Math.round(w * 10) / 10, [k.soft]: Math.round(Math.min(90, Math.max(0, soft)) * 10) / 10 };
	}
	const l = Math.min(1, Math.max(0, lo));
	const h = Math.min(1, Math.max(l, hi));
	return { [k.a]: +l.toFixed(4), [k.b]: +h.toFixed(4), [k.soft]: +Math.min(0.5, Math.max(0, soft)).toFixed(4) };
}

export function RangeBar({ kind, label, params, edit }: { kind: RangeKind; label: string; params: ParamValues; edit: ColorEdit }) {
	const bar = useRef<HTMLDivElement>(null);
	const drag = useRef<{ grab: Grab; x: number; lo: number; hi: number; soft: number } | null>(null);
	const r = rangeOf(kind, params);
	const keyAt = (v: number) =>
		kind === "hue" ? hueBand(v, qNumber(params, "qHue"), qNumber(params, "qHueW"), qNumber(params, "qHueSoft")) : band(v, r.lo, r.hi, r.soft);
	const dim = Array.from({ length: COLUMNS }, (_, i) => 1 - keyAt(((i + 0.5) / COLUMNS) * r.full));
	const dimming = `linear-gradient(to right,${dim.map((a, i) => `rgba(0,0,0,${(a * 0.62).toFixed(3)}) ${(((i + 0.5) / COLUMNS) * 100).toFixed(2)}%`).join(",")})`;
	const wrap = (v: number) => (kind === "hue" ? (((v % 360) + 360) % 360) / 360 : v);
	const allHues = kind === "hue" && r.hi - r.lo >= 360;
	const ticks: Array<{ grab: Grab; at: number; tall: boolean }> = allHues
		? []
		: [
				{ grab: "lo", at: wrap(r.lo), tall: true },
				{ grab: "hi", at: wrap(r.hi), tall: true },
				...(kind !== "hue" && r.lo <= 0 ? [] : [{ grab: "softLo" as Grab, at: wrap(r.lo - r.soft), tall: false }]),
				...(kind !== "hue" && r.hi >= 1 ? [] : [{ grab: "softHi" as Grab, at: wrap(r.hi + r.soft), tall: false }]),
			];

	const grabAt = (clientX: number): Grab | null => {
		const box = bar.current?.getBoundingClientRect();
		if (!box) return null;
		let best: Grab | null = null;
		let bestD = HIT;
		for (const tick of ticks) {
			const d = Math.abs(box.left + tick.at * box.width - clientX);
			if (d <= bestD) {
				best = tick.grab;
				bestD = d;
			}
		}
		if (best) return best;
		const v = ((clientX - box.left) / box.width) * r.full;
		// a press inside the range moves it; on the whole hue circle it starts a new range around that hue
		if (allHues) return "move";
		return keyAt(v) > 0.5 ? "move" : null;
	};

	return (
		<div className="flex h-7 items-center gap-2 px-4" data-grade-range={kind}>
			<span className="text-muted-foreground w-[5.5rem] shrink-0 cursor-default text-xs select-none">{label}</span>
			<div
				ref={bar}
				role="slider"
				tabIndex={0}
				aria-label={label}
				aria-valuemin={0}
				aria-valuemax={r.full}
				aria-valuenow={Math.round(((r.lo + r.hi) / 2) * (kind === "hue" ? 1 : 100))}
				data-grade-range-value={`${+r.lo.toFixed(3)},${+r.hi.toFixed(3)},${+r.soft.toFixed(3)}`}
				className="relative h-6 min-w-0 flex-1 cursor-ew-resize touch-none rounded-[6px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
				style={{ background: SCALE[kind] }}
				onPointerDown={(event) => {
					if (event.button !== 0) return;
					const grab = grabAt(event.clientX);
					if (!grab) return;
					event.currentTarget.setPointerCapture(event.pointerId);
					let { lo, hi } = r;
					if (allHues && grab === "move") {
						// a first narrowing of the full circle: a 60° range around the pressed hue
						const box = event.currentTarget.getBoundingClientRect();
						const v = ((event.clientX - box.left) / box.width) * 360;
						lo = v - 30;
						hi = v + 30;
						edit.start();
						edit.preview({ qOn: true, ...patchOf(kind, lo, hi, r.soft) });
					} else edit.start();
					drag.current = { grab, x: event.clientX, lo, hi, soft: r.soft };
				}}
				onPointerMove={(event) => {
					const d = drag.current;
					const box = bar.current?.getBoundingClientRect();
					if (!d || !box) return;
					const delta = ((event.clientX - d.x) / box.width) * r.full;
					let { lo, hi, soft } = d;
					if (d.grab === "lo") lo = Math.min(hi, lo + delta);
					else if (d.grab === "hi") hi = Math.max(lo, hi + delta);
					else if (d.grab === "softLo") soft = Math.max(0, soft - delta);
					else if (d.grab === "softHi") soft = Math.max(0, soft + delta);
					else {
						const span = hi - lo;
						lo += delta;
						if (kind !== "hue") lo = Math.min(1 - span, Math.max(0, lo));
						hi = lo + span;
					}
					edit.preview({ qOn: true, ...patchOf(kind, lo, hi, soft) });
				}}
				onPointerUp={() => {
					if (!drag.current) return;
					drag.current = null;
					edit.end();
				}}
				onLostPointerCapture={() => {
					if (!drag.current) return;
					drag.current = null;
					edit.end();
				}}
				onDoubleClick={() => edit.apply(kind === "hue" ? { qHue: 0, qHueW: 360, qHueSoft: 12 } : patchOf(kind, 0, 1, 0.05))}
				onKeyDown={(event) => {
					if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
					event.preventDefault();
					const step = (event.shiftKey ? 0.002 : 0.01) * r.full * (event.key === "ArrowLeft" ? -1 : 1);
					const span = r.hi - r.lo;
					const lo = kind === "hue" ? r.lo + step : Math.min(1 - span, Math.max(0, r.lo + step));
					edit.apply({ qOn: true, ...patchOf(kind, lo, lo + span, r.soft) });
				}}
			>
				<span className="pointer-events-none absolute inset-0 rounded-[4px]" style={{ background: dimming }} aria-hidden />
				{ticks.map((tick) => (
					<span
						key={tick.grab}
						data-grade-range-tick={tick.grab}
						className={tick.tall ? "absolute -top-0.5 -bottom-0.5 w-[3px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_.5px_rgba(0,0,0,.6)]" : "absolute -bottom-1 h-1.5 w-[3px] -translate-x-1/2 rounded-full bg-white/70 shadow-[0_0_0_.5px_rgba(0,0,0,.6)]"}
						style={{ left: `${tick.at * 100}%` }}
					/>
				))}
			</div>
		</div>
	);
}
