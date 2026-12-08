"use client";

// The Mixer window's small controls: a rotary knob (value on it, drag up / down, ⇧ finer, double-click or ⌥-click
// resets, arrows nudge, Tab reaches it), a toggle key and a choice. Every knob reports `onLive` while it moves (heard
// at once) and `onCommit` once on release (one undo step).
import { useEffect, useRef, useState } from "react";
import { haptic, nearSliderDefault } from "@/haptics";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { formatParam } from "./format";
import { type ParamSpec, paramAt, paramPosition } from "./registry";

export { formatHz, formatParam } from "./format";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Pixels of drag from the bottom of a knob's travel to its top. */
const TRAVEL_PX = 160;

export interface KnobProps {
	value: number;
	/** 0 … 1 for a value, and back. */
	toPosition: (value: number) => number;
	fromPosition: (position: number) => number;
	resetTo: number;
	step: number;
	min: number;
	max: number;
	label: string;
	formatValue: (value: number) => string;
	onLive: (value: number) => void;
	onCommit: (value: number) => void;
	onCancel: (original: number) => void;
	/** The arc starts from the middle (balance, gains that cut and boost). */
	bipolar?: boolean;
	disabled?: boolean;
	size?: number;
	dataId?: string;
	className?: string;
}

/** A rotary control. */
export function Knob({ value, toPosition, fromPosition, resetTo, step, min, max, label, formatValue, onLive, onCommit, onCancel, bipolar, disabled, size = 26, dataId, className }: KnobProps) {
	const t = useT();
	const [live, setLive] = useState<number | null>(null);
	const drag = useRef<{ pointer: number; y: number; position: number; start: number; last: number; moved: boolean; atDefault: boolean } | null>(null);
	const cancelRef = useRef(onCancel);
	cancelRef.current = onCancel;
	useEffect(() => () => {
		const active = drag.current;
		drag.current = null;
		if (active?.moved) cancelRef.current(active.start);
	}, []);
	const shown = live ?? value;
	const text = t(formatValue(shown));
	const position = clamp(toPosition(shown), 0, 1);
	const set = (next: number) => {
		const v = clamp(next, min, max);
		if (v === value) return;
		onLive(v);
		onCommit(v);
	};
	const finish = (pointer: number, save: boolean) => {
		const active = drag.current;
		if (!active || active.pointer !== pointer) return;
		drag.current = null;
		setLive(null);
		if (!active.moved) return;
		if (save && active.last !== active.start) onCommit(active.last);
		else onCancel(active.start);
	};
	// the arc: 270° from bottom-left to bottom-right
	const r = size / 2 - 2.5;
	const c = size / 2;
	const angle = (p: number) => ((-135 + p * 270) * Math.PI) / 180;
	const point = (p: number) => [c + r * Math.sin(angle(p)), c - r * Math.cos(angle(p))] as const;
	const arc = (from: number, to: number) => {
		const [x0, y0] = point(from);
		const [x1, y1] = point(to);
		return `M ${x0} ${y0} A ${r} ${r} 0 ${Math.abs(to - from) * 270 > 180 ? 1 : 0} ${to > from ? 1 : 0} ${x1} ${y1}`;
	};
	const origin = bipolar ? 0.5 : 0;
	const [nx, ny] = point(position);
	return (
		<div className={cn("flex min-w-0 flex-col items-center", className)}>
			<div
				role="slider"
				tabIndex={disabled ? -1 : 0}
				aria-label={label}
				aria-valuemin={min}
				aria-valuemax={max}
				aria-valuenow={Math.round(shown * 1000) / 1000}
				aria-valuetext={text}
				aria-disabled={disabled || undefined}
				data-console-knob={dataId}
				title={label}
				className={cn("focus-visible:ring-ring relative touch-none rounded-full outline-hidden focus-visible:ring-1", disabled ? "opacity-40" : "cursor-ns-resize")}
				style={{ width: size, height: size }}
				onPointerDown={(event) => {
					if (disabled || event.button !== 0 || drag.current) return;
					event.preventDefault();
					event.stopPropagation();
					event.currentTarget.focus({ preventScroll: true });
					if (event.altKey) {
						set(resetTo);
						return;
					}
					event.currentTarget.setPointerCapture(event.pointerId);
					drag.current = { pointer: event.pointerId, y: event.clientY, position, start: value, last: value, moved: false, atDefault: value === resetTo };
				}}
				onPointerMove={(event) => {
					const d = drag.current;
					if (!d || d.pointer !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
					d.position = clamp(d.position - ((event.clientY - d.y) * (event.shiftKey ? 0.2 : 1)) / TRAVEL_PX, 0, 1);
					d.y = event.clientY;
					const wasAtDefault = d.atDefault;
					d.atDefault = nearSliderDefault({ raw: d.position, target: toPosition(resetTo), min: 0, max: 1, width: TRAVEL_PX, engaged: wasAtDefault });
					const next = d.atDefault ? resetTo : fromPosition(d.position);
					if (next === d.last) return;
					if (d.atDefault && !wasAtDefault) haptic("limit");
					d.last = next;
					d.moved = true;
					setLive(next);
					onLive(next);
				}}
				onPointerUp={(event) => {
					finish(event.pointerId, true);
					if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
				}}
				onPointerCancel={(event) => finish(event.pointerId, false)}
				onLostPointerCapture={(event) => finish(event.pointerId, false)}
				onDoubleClick={() => {
					if (!disabled) set(resetTo);
				}}
				onKeyDown={(event) => {
					if (disabled) return;
					const by = event.shiftKey ? step : step * 5;
					const delta: Record<string, number> = { ArrowUp: by, ArrowRight: by, ArrowDown: -by, ArrowLeft: -by };
					if (event.key in delta) set(Math.round((value + delta[event.key]) / step) * step);
					else if (event.key === "Home" || event.key === "Delete" || event.key === "Backspace") set(resetTo);
					else return;
					event.preventDefault();
					event.stopPropagation();
				}}
			>
				<svg width={size} height={size} aria-hidden className="block">
					<path d={arc(0, 1)} className="stroke-foreground/15" strokeWidth={2.5} fill="none" strokeLinecap="round" />
					{Math.abs(position - origin) > 0.002 && <path d={arc(Math.min(origin, position), Math.max(origin, position))} className="stroke-primary" strokeWidth={2.5} fill="none" strokeLinecap="round" />}
					<line x1={c} y1={c} x2={nx} y2={ny} className="stroke-foreground/80" strokeWidth={1.5} strokeLinecap="round" />
				</svg>
			</div>
			<span className="text-foreground/85 mt-px max-w-full truncate text-[9px] leading-[11px] tabular-nums" data-console-knob-value={dataId}>
				{text}
			</span>
		</div>
	);
}

/** A knob for one setting of a processor (registry.ts): its scale, its reset, its text. */
export function ParamKnob({ spec, value, onLive, onCommit, dataId, size, showLabel = true, disabled }: { spec: ParamSpec; value: number; onLive: (v: number) => void; onCommit: (v: number) => void; dataId?: string; size?: number; showLabel?: boolean; disabled?: boolean }) {
	const t = useT();
	const bipolar = spec.min < 0 && spec.max > 0;
	return (
		<div className="flex w-[46px] shrink-0 flex-col items-center gap-px">
			{showLabel && <span className="text-muted-foreground w-full truncate text-center text-[9px] leading-[11px]">{t(spec.label)}</span>}
			<Knob
				value={value}
				toPosition={(v) => paramPosition(spec, v)}
				fromPosition={(p) => paramAt(spec, p)}
				resetTo={spec.default}
				step={spec.step}
				min={spec.min}
				max={spec.max}
				label={t(spec.label)}
				formatValue={(v) => formatParam(spec, v)}
				onLive={onLive}
				onCommit={onCommit}
				onCancel={onLive}
				bipolar={bipolar}
				dataId={dataId}
				size={size}
				disabled={disabled}
			/>
		</div>
	);
}

/** A small key that is on or off (M, S, Pre, a processor's switch). */
export function Key({ on, label, children, onClick, tone = "neutral", className, ...rest }: { on: boolean; label: string; children: React.ReactNode; onClick: (event: React.MouseEvent) => void; tone?: "neutral" | "mute" | "solo" | "accent"; className?: string } & Record<`data-${string}`, string | undefined>) {
	const onTone = tone === "mute" ? "bg-destructive/20 text-destructive" : tone === "solo" ? "bg-caution/25 text-caution" : tone === "accent" ? "bg-primary/20 text-primary" : "bg-foreground text-background";
	return (
		<button
			type="button"
			aria-label={label}
			aria-pressed={on}
			title={label}
			onClick={onClick}
			className={cn("focus-visible:ring-ring flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-[6px] px-1.5 text-[11px] font-semibold outline-hidden transition-colors focus-visible:ring-1", on ? onTone : "text-muted-foreground hover:bg-accent hover:text-foreground", className)}
			{...rest}
		>
			{children}
		</button>
	);
}

/** A processor's choice (a band's type, the detector …) as a row of keys. */
export function ChoiceKeys({ spec, value, onChange, dataId }: { spec: ParamSpec; value: number; onChange: (index: number) => void; dataId?: string }) {
	const t = useT();
	return (
		<div className="flex flex-col items-start gap-px">
			<span className="text-muted-foreground text-[9px] leading-[11px]">{t(spec.label)}</span>
			<div className="bg-foreground/[0.06] flex rounded-md p-0.5" role="radiogroup" aria-label={t(spec.label)} data-console-choice={dataId}>
				{(spec.options ?? []).map((option, index) => (
					<button
						key={option.value}
						type="button"
						role="radio"
						aria-checked={Math.round(value) === index}
						onClick={() => onChange(index)}
						className={cn("focus-visible:ring-ring h-6 cursor-pointer rounded-[5px] px-2 text-[11px] outline-hidden focus-visible:ring-1", Math.round(value) === index ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
					>
						{t(option.label)}
					</button>
				))}
			</div>
		</div>
	);
}
