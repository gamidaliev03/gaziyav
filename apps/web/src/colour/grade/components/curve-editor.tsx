"use client";

// A node's free-point curves: Luma (the master), R, G, B. A click on the curve's field adds a point (and drags it),
// a drag moves a point between its neighbours, a double-click on a point removes it (the two ends stay), up to 16.
// The line drawn is the very curve the picture gets (spline.ts, baked to the strip the shader reads).
import { useRef, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import type { ColorEdit } from "@/effects/components/color-controls";
import { useT } from "@/i18n";
import type { ParamValues } from "@/params";
import { addPoint, type CurvePoint, formatPoints, IDENTITY_CURVE, isIdentityCurve, monotoneCurve, parsePoints } from "../spline";
import { CURVE_KEYS, type CurveKey } from "../textures";
// stage 3: the frame's histogram behind the curve
import { CurveHistogram } from "../secondaries/curve-histogram";

const STROKE: Record<CurveKey, string> = { curveM: "rgba(255,255,255,.9)", curveR: "#f87171", curveG: "#4ade80", curveB: "#60a5fa" };
const TAB: Record<CurveKey, string> = { curveM: "Luma", curveR: "R", curveG: "G", curveB: "B" };
/** A point is hit within this many CSS pixels. */
const HIT = 9;

export function CurveEditor({ params, edit }: { params: ParamValues; edit: ColorEdit }) {
	const t = useT();
	const [key, setKey] = useState<CurveKey>("curveM");
	const svg = useRef<SVGSVGElement>(null);
	const drag = useRef<{ index: number; points: CurvePoint[] } | null>(null);
	const points = parsePoints(params[key]);
	const curve = monotoneCurve(points);
	const path = Array.from({ length: 129 }, (_, k) => {
		const x = k / 128;
		return `${k === 0 ? "M" : "L"}${(x * 100).toFixed(2)},${(100 - curve(x) * 100).toFixed(2)}`;
	}).join(" ");

	const toCurve = (clientX: number, clientY: number): CurvePoint => {
		const r = svg.current?.getBoundingClientRect();
		if (!r) return [0, 0];
		// the field is drawn inside a 2-unit margin of the 104-unit view box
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
			const cx = r.left + ((x * 100 + 2) / 104) * r.width;
			const cy = r.top + ((100 - y * 100 + 2) / 104) * r.height;
			const d = Math.hypot(clientX - cx, clientY - cy);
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
		<div className="flex min-h-0 flex-1 flex-col gap-2 p-2" data-grade-curves>
			<div className="flex items-center gap-2">
				<Segmented<CurveKey>
					aria-label={t("Curves")}
					value={key}
					onValueChange={setKey}
					items={CURVE_KEYS.map((k) => ({ value: k, label: k === "curveM" ? t("Luma") : TAB[k] }))}
					itemProps={(k) => ({ "data-grade-curve-tab": k })}
				/>
				<span className="min-w-0 flex-1" />
				{!isIdentityCurve(params[key]) && (
					<button type="button" data-grade-curve-reset={key} className="text-muted-foreground hover:text-foreground h-6 rounded-[4px] px-1.5 text-[11px]" onClick={() => edit.apply({ [key]: IDENTITY_CURVE })}>
						{t("Reset")}
					</button>
				)}
			</div>
			<div className="flex min-h-0 flex-1 items-center justify-center">
				<svg
					ref={svg}
					viewBox="-2 -2 104 104"
					preserveAspectRatio="none"
					className="aspect-square h-full max-h-full max-w-full cursor-crosshair touch-none rounded-md bg-black/30"
					role="img"
					aria-label={t("Curves")}
					data-grade-curve-field={key}
					data-grade-curve-points={formatPoints(points)}
					onPointerDown={(event) => {
						if (event.button !== 0) return;
						const hit = hitPoint(event.clientX, event.clientY);
						let list = points;
						let index = hit;
						if (hit < 0) {
							const at = toCurve(event.clientX, event.clientY);
							const added = addPoint(points, at);
							if (!added) return;
							list = added;
							index = added.findIndex((p) => Math.abs(p[0] - Math.round(at[0] * 10000) / 10000) < 1e-9);
						}
						event.currentTarget.setPointerCapture(event.pointerId);
						drag.current = { index, points: list };
						edit.start();
						if (hit < 0) edit.preview({ [key]: formatPoints(list) });
					}}
					onPointerMove={(event) => {
						const d = drag.current;
						if (!d) return;
						const next = moved(d.points, d.index, toCurve(event.clientX, event.clientY));
						edit.preview({ [key]: formatPoints(next) });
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
						if (hit <= 0 || hit >= points.length - 1) return;
						edit.apply({ [key]: formatPoints(points.filter((_, i) => i !== hit)) });
					}}
				>
					<CurveHistogram channel={key} />
					{[25, 50, 75].map((g) => (
						<g key={g} stroke="rgba(255,255,255,.08)" strokeWidth={0.4}>
							<line x1={g} y1={0} x2={g} y2={100} />
							<line x1={0} y1={g} x2={100} y2={g} />
						</g>
					))}
					<line x1={0} y1={100} x2={100} y2={0} stroke="rgba(255,255,255,.15)" strokeWidth={0.4} strokeDasharray="2 2" />
					<path d={path} fill="none" stroke={STROKE[key]} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
					{points.map(([x, y], i) => (
						<circle key={`${x}`} cx={x * 100} cy={100 - y * 100} r={1.8} fill={STROKE[key]} stroke="#000" strokeWidth={0.5} data-grade-curve-point={i} />
					))}
				</svg>
			</div>
		</div>
	);
}
