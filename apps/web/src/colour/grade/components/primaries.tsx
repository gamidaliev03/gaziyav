"use client";

// A node's primaries: the four wheels, then its single numbers in two columns. The wheels scale to the room their slot
// gives (wide and tall enough: up to 168 px; a short one: down to 64 px), so a wheel is never cut; the fields stay
// under each wheel. `reserve` is what the slot holds under the primaries (the keyframe row).
import { useLayoutEffect, useRef, useState } from "react";
import { type ColorEdit, ColorSlider } from "@/effects/components/color-controls";
import { useT } from "@/i18n";
import type { ParamValues } from "@/params";
import { NODE_NUMBERS, WHEEL_IDS } from "../math";
import { GradeWheel } from "./wheel";

const ROWS: Array<{ key: string; label: string }> = [
	{ key: "contrast", label: "Contrast" },
	{ key: "pivot", label: "Pivot" },
	{ key: "saturation", label: "Saturation" },
	{ key: "hue", label: "Hue" },
	{ key: "temperature", label: "Temperature" },
	{ key: "tint", label: "Tint" },
	{ key: "vibrance", label: "Vibrance" },
	{ key: "shadows", label: "Shadows" },
	{ key: "highlights", label: "Highlights" },
	{ key: "mix", label: "Mix" },
];

/** Under a wheel: its name row, the master slider, the R G B fields and the gaps between (px). */
const WHEEL_EXTRAS = 24 + 24 + 24 + 3 * 6;
/**
 * The numbers under the wheels: as many columns as hold a row of ≥ 260 px (name 88 · slider ≥ 88 · value 36 · gaps),
 * one to three — a slider is never squeezed under a draggable length (23 px in a 1024 room, 1.0.75 build 6).
 */
export const numberColumns = (w: number) => (w >= 780 ? 3 : w >= 520 ? 2 : 1);
/** Their height: rows of 28 px, the gap above them and the padding. */
const numbersH = (w: number) => Math.ceil(ROWS.length / numberColumns(w)) * 28 + 12 + 16;

/**
 * A wheel's column is never narrower than its three exact fields need (R G B, each ≥ 44 px, 8 px apart): the rule for
 * lack of room (28.11) — four wheels in a row while four such columns fit (each field ≥ 36 px, 6 px apart), else two
 * rows of two. Fields drawn 4–12 px
 * wide (1.0.75 build 1, 1024 × 640) are unreachable.
 */
export const WHEEL_COLUMN_MIN = 3 * 36 + 2 * 6;
/** How many wheels a row holds in a slot w px wide (12 px apart, 12 px padding each side). */
export const wheelsPerRow = (w: number) => (w - 24 - 3 * 12 >= 4 * WHEEL_COLUMN_MIN ? 4 : 2);

/** The wheel's size for a slot of w × h px. */
export function wheelSize(w: number, h: number, reserve = 0): number {
	const n = wheelsPerRow(w);
	const rows = 4 / n;
	const byWidth = (w - 24 - (n - 1) * 12) / n;
	const byHeight = (h - numbersH(w) - rows * WHEEL_EXTRAS - (rows - 1) * 12 - reserve) / rows;
	return Math.round(Math.min(168, Math.max(64, Math.min(byWidth, byHeight))));
}

export function Primaries({ params, edit, reserve = 0 }: { params: ParamValues; edit: ColorEdit; reserve?: number }) {
	const t = useT();
	const root = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState<number | null>(null);
	const [cols, setCols] = useState(2);
	const [perRow, setPerRow] = useState(4);
	useLayoutEffect(() => {
		const slot = root.current?.parentElement;
		if (!slot) return;
		const fit = () => {
			setSize(wheelSize(slot.clientWidth, slot.clientHeight, reserve));
			setCols(numberColumns(slot.clientWidth));
			setPerRow(wheelsPerRow(slot.clientWidth));
		};
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(slot);
		return () => observer.disconnect();
	}, [reserve]);
	return (
		<div ref={root} className="flex flex-col gap-3 py-2" data-grade-primaries data-grade-wheel-size={size ?? ""} style={size ? ({ "--gz-wheel": `${size}px` } as React.CSSProperties) : undefined}>
			<div className="grid justify-center gap-3 px-3" style={{ gridTemplateColumns: `repeat(${perRow}, minmax(${WHEEL_COLUMN_MIN}px, 1fr))` }} data-grade-wheels-per-row={perRow}>
				{WHEEL_IDS.map((wheel) => (
					<GradeWheel key={wheel} wheel={wheel} params={params} edit={edit} />
				))}
			</div>
			<div className="grid gap-x-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} data-grade-number-cols={cols}>
				{ROWS.map(({ key, label }) => {
					const [neutral, min, max, step] = NODE_NUMBERS[key];
					return <ColorSlider key={key} label={t(label)} paramKey={key} params={params} edit={edit} min={min} max={max} step={step} neutral={neutral} />;
				})}
			</div>
		</div>
	);
}
