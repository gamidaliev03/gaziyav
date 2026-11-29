"use client";

// A node's hue curves: Hue vs Hue, Hue vs Sat, Hue vs Lum, Lum vs Sat, Sat vs Sat (OKLCh). The middle line changes
// nothing; a click on the field adds a point on the curve (and drags it), a drag moves a point, a double-click removes
// it. The picker drops three points around the hue (or lightness, or saturation) clicked on the player — the colour
// the node gets — and the middle one is then pulled. The scale of x is drawn under the field.
import { ColorPickerIcon } from "@hugeicons/core-free-icons";
import { useEffect, useRef } from "react";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Segmented } from "@/components/ui/segmented";
import type { ColorEdit } from "@/effects/components/color-controls";
import { useT } from "@/i18n";
import type { ParamValues } from "@/params";
import type { CurvePoint } from "../spline";
import { MAX_CURVE_POINTS } from "../spline";
import { rgbOfOklch } from "./hue";
import { deltaCurve, formatDeltaPoints, isFlatCurve, parseDeltaPoints } from "./hue-spline";
import { HUE_CURVE_KEYS, type HueCurveKey, PERIODIC_CURVES } from "./params";
import { iconButton } from "./qualifier";
import { useSecondaries } from "./view";

const TABS: Record<HueCurveKey, string> = {
	hueHue: "Hue vs Hue",
	hueSat: "Hue vs Sat",
	hueLum: "Hue vs Lum",
	lumSat: "Lum vs Sat",
	satSat: "Sat vs Sat",
};
const HIT = 9;

const css = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;
/** The scale under the field: the hues at one lightness and chroma, or dark → light, or grey → saturated. */
const SCALE: Record<"hue" | "lum" | "sat", string> = {
	hue: `linear-gradient(to right,${Array.from({ length: 13 }, (_, i) => `${css(rgbOfOklch(0.72, 0.13, i / 12))} ${((i / 12) * 100).toFixed(1)}%`).join(",")})`,
	lum: "linear-gradient(to right,#000,#fff)",
	sat: `linear-gradient(to right,#808080,${css(rgbOfOklch(0.63, 0.25, 0.08))})`,
};
const scaleOf = (key: HueCurveKey) => (PERIODIC_CURVES.has(key) ? SCALE.hue : key === "lumSat" ? SCALE.lum : SCALE.sat);

export function HueCurves({ params, edit }: { params: ParamValues; edit: ColorEdit }) {
	const t = useT();
	const key = useSecondaries((s) => s.hueKey);
	const setKey = useSecondaries((s) => s.setHueKey);
	const pick = useSecondaries((s) => s.pick);
	const setPick = useSecondaries((s) => s.setPick);
	const svg = useRef<SVGSVGElement>(null);
	const drag = useRef<{ index: number; points: CurvePoint[] } | null>(null);
	const points = parseDeltaPoints(params[key]);
	const curve = deltaCurve(key, points);
	const path = Array.from({ length: 129 }, (_, k) => {
		const x = k / 128;
		return `${k === 0 ? "M" : "L"}${(x * 100).toFixed(2)},${(100 - curve(x) * 100).toFixed(2)}`;
	}).join(" ");
	useEffect(
		() => () => {
			if (useSecondaries.getState().pick === "hue") useSecondaries.getState().setPick(null);
		},
		[],
	);

	const toCurve = (clientX: number, clientY: number): CurvePoint => {
		const r = svg.current?.getBoundingClientRect();
		if (!r) return [0, 0.5];
		const x = ((clientX - r.left) / r.width) * 104 - 2;
		const y = ((clientY - r.top) / r.height) * 104 - 2;
		return [Math.min(1, Math.max(0, x / 100)), Math.min(1, Math.max(0, 1 - y / 100))];
	};
	const hitPoint = (clientX: number, clientY: number): number => {
		const r = svg.current?.getBoundingClientRect();
		if (!r) return -1;
		let best = -1;
		let bestD = HIT;
		points.forEach(([x, y], i) => {
			const d = Math.hypot(clientX - (r.left + ((x * 100 + 2) / 104) * r.width), clientY - (r.top + ((100 - y * 100 + 2) / 104) * r.height));
			if (d <= bestD) {
				best = i;
				bestD = d;
			}
		});
		return best;
	};
	const moved = (list: CurvePoint[], index: number, [x, y]: CurvePoint): CurvePoint[] => {
		const lo = index > 0 ? list[index - 1][0] + 0.01 : 0;
		const hi = index < list.length - 1 ? list[index + 1][0] - 0.01 : 1;
		return list.map((p, i) => (i === index ? ([Math.min(hi, Math.max(lo, x)), y] as CurvePoint) : p));
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-2 p-2" data-grade-hue-curves>
			<div className="flex items-center gap-2">
				<Segmented<HueCurveKey>
					aria-label={t("Hue curves")}
					value={key}
					onValueChange={setKey}
					items={HUE_CURVE_KEYS.map((k) => ({ value: k, label: t(TABS[k]) }))}
					itemProps={(k) => ({ "data-grade-hue-tab": k })}
				/>
				<button
					type="button"
					data-grade-pick="hue"
					aria-pressed={pick === "hue"}
					title={t("Pick a colour in the player")}
					aria-label={t("Pick a colour in the player")}
					className={iconButton(pick === "hue")}
					onClick={() => setPick(pick === "hue" ? null : "hue")}
				>
					<HugeiconsIcon icon={ColorPickerIcon} className="size-3.5" />
				</button>
				<span className="min-w-0 flex-1" />
				{!isFlatCurve(params[key]) && (
					<button type="button" data-grade-hue-reset={key} className="text-muted-foreground hover:text-foreground h-6 rounded-[4px] px-1.5 text-[11px]" onClick={() => edit.apply({ [key]: "" })}>
						{t("Reset")}
					</button>
				)}
			</div>
			<div className="flex min-h-0 flex-1 flex-col gap-1">
				<div className="relative min-h-0 flex-1">
				<svg
					ref={svg}
					viewBox="-2 -2 104 104"
					preserveAspectRatio="none"
					className="absolute inset-0 size-full cursor-crosshair touch-none rounded-md bg-black/30"
					role="img"
					aria-label={t(TABS[key])}
					data-grade-hue-field={key}
					data-grade-curve-points={formatDeltaPoints(points)}
					onPointerDown={(event) => {
						if (event.button !== 0) return;
						const hit = hitPoint(event.clientX, event.clientY);
						let list = points;
						let index = hit;
						if (hit < 0) {
							if (points.length >= MAX_CURVE_POINTS) return;
							const [x] = toCurve(event.clientX, event.clientY);
							const rx = Math.round(x * 10000) / 10000;
							if (points.some(([px]) => Math.abs(px - rx) < 0.01)) return;
							// the new point sits on the curve where it was pressed (it does not jump), then follows the drag
							list = [...points, [rx, curve(rx)] as CurvePoint].sort((a, b) => a[0] - b[0]);
							index = list.findIndex((p) => p[0] === rx);
						}
						event.currentTarget.setPointerCapture(event.pointerId);
						drag.current = { index, points: list };
						edit.start();
						if (hit < 0) edit.preview({ [key]: formatDeltaPoints(list) });
					}}
					onPointerMove={(event) => {
						const d = drag.current;
						if (!d) return;
						edit.preview({ [key]: formatDeltaPoints(moved(d.points, d.index, toCurve(event.clientX, event.clientY))) });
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
					onDoubleClick={(event) => {
						const hit = hitPoint(event.clientX, event.clientY);
						if (hit < 0) return;
						edit.apply({ [key]: formatDeltaPoints(points.filter((_, i) => i !== hit)) });
					}}
				>
					{[25, 50, 75].map((g) => (
						<line key={g} x1={g} y1={0} x2={g} y2={100} stroke="rgba(255,255,255,.08)" strokeWidth={0.4} />
					))}
					<line x1={0} y1={50} x2={100} y2={50} stroke="rgba(255,255,255,.18)" strokeWidth={0.4} strokeDasharray="2 2" />
					<path d={path} fill="none" stroke="rgba(255,255,255,.9)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
				</svg>
				{/* the points as dots of their own (the field is stretched; a circle in it would be an ellipse) */}
				{points.map(([x, y], i) => (
					<span
						key={`${x}`}
						data-grade-hue-point={i}
						className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_.5px_rgba(0,0,0,.8)]"
						style={{ left: `${((x * 100 + 2) / 104) * 100}%`, top: `${((100 - y * 100 + 2) / 104) * 100}%` }}
					/>
				))}
				</div>
				<div className="h-1.5 shrink-0 rounded-full" style={{ background: scaleOf(key) }} data-grade-hue-scale aria-hidden />
			</div>
		</div>
	);
}
