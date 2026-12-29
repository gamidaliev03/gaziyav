"use client";

import * as React from "react";

import { cn } from "@/utils/ui";
import { registerCanceller } from "@/editor/cancel-interaction";
import { crossesDetent, haptic, nearSliderDefault, sliderDetents } from "@/haptics";

// One-thumb horizontal slider without Radix. Radix's thumb measured itself (useSize: a new ResizeObserver and an
// offsetWidth read in a layout effect) every time its effects ran, and the inspector is kept mounted in <Activity>,
// whose effects run again each time it shows: a forced layout per slider on every ⌫/⌘Z that hides and shows the clip
// panel (~1.4 ms per timeline edit at 264 clips). The thumb's size is known from its class, so nothing is measured.
type SliderProps = Omit<React.HTMLAttributes<HTMLSpanElement>, "defaultValue" | "dir"> & {
	value?: number[];
	defaultValue?: number[];
	onValueChange?: (value: number[]) => void;
	/** After a drag or a key step that changed the value, including a drag back to its start. */
	onValueCommit?: (value: number[]) => void;
	/** Opt in when a caller owns a reversible preview transaction (Inspector). */
	onValueCancel?: () => void;
	/** Returning exactly to the initial thumb cancels a homogeneous Inspector edit. */
	cancelOnReturnToStart?: boolean;
	min?: number;
	max?: number;
	step?: number;
	disabled?: boolean;
	trackClassName?: string;
	rangeClassName?: string;
	thumbClassName?: string;
	/** Thumb width in px (its class sets it): keeps the thumb inside the track at both ends. */
	thumbSize?: number;
	thumbTabIndex?: number;
	/** A centred slider: the fill runs from this value (e.g. 0 on −100…100) to the thumb, not from the left end. */
	origin?: number;
	/** Values a drag taps the trackpad at (besides the ends, the origin and 0), e.g. 1 for a speed of 1×. */
	detents?: number[];
	/** The authored default. Dragging near it snaps and a double-click restores it. */
	resetValue?: number;
	/** What the value is in words, when the slider's own number is not it (a log-scale speed: «50 %», not 34.9). */
	valueText?: string;
};

const DOUBLE_CLICK_WAIT_MS = 500;
const DRAG_THRESHOLD_PX = 3;

const decimals = (step: number) => (String(step).split(".")[1] ?? "").length;

const Slider = React.forwardRef<HTMLSpanElement, SliderProps>(
	(
		{
			className,
			value: valueProp,
			defaultValue,
			onValueChange,
			onValueCommit,
			onValueCancel,
			cancelOnReturnToStart = false,
			min = 0,
			max = 100,
			step = 1,
			disabled = false,
			trackClassName,
			rangeClassName,
			thumbClassName,
			thumbSize = 16,
			thumbTabIndex = 0,
			origin,
			detents,
			resetValue,
			valueText,
			"aria-label": ariaLabel,
			onDoubleClick,
			onPointerDown,
			onPointerMove,
			onPointerUp,
			onPointerCancel,
			...props
		},
		ref,
	) => {
		const [uncontrolled, setUncontrolled] = React.useState(defaultValue?.[0] ?? min);
		const value = valueProp?.[0] ?? uncontrolled;
		const thumb = React.useRef<HTMLSpanElement>(null);
		type Drag = { pointerId: number; startValue: number; thumbPressX: number | null; changed: boolean;
			cancel?: () => void; unregister?: () => void; cancelOnReturnToStart: boolean };
		const drag = React.useRef<Drag | null>(null);
		React.useEffect(() => () => drag.current?.cancel?.(), []);
		// A press on the handle grabs it where it was pressed (the value doesn't jump to the pointer); a press on the track
		// moves the handle there.
		const grab = React.useRef(0);
		const atDefault = React.useRef(false);
		const trackPress = React.useRef<number | null>(null);
		const pendingTrackClick = React.useRef<ReturnType<typeof setTimeout> | null>(null);
		const pendingTrackCanceller = React.useRef<(() => void) | null>(null);
		const cancelTrackClick = () => {
			if (pendingTrackClick.current !== null) clearTimeout(pendingTrackClick.current);
			pendingTrackClick.current = null;
			pendingTrackCanceller.current?.();
			pendingTrackCanceller.current = null;
		};
		React.useEffect(() => cancelTrackClick, [disabled]);
		const latest = React.useRef(value);
		latest.current = value;
		// A controlled caller may reject late pointer events after Escape. The ref keeps the last
		// tentative value for the current gesture, but the displayed prop is authoritative when a
		// new gesture starts. Otherwise the next grab adds the rejected preview's hidden offset.
		const syncControlledValue = () => {
			if (valueProp !== undefined) latest.current = value;
		};

		const snap = (raw: number) => {
			const stepped = Math.round((raw - min) / step) * step + min;
			return Math.min(max, Math.max(min, Number(stepped.toFixed(decimals(step)))));
		};
		const set = (next: number, commit: boolean, useExactValue = false) => {
			const v = useExactValue ? next : snap(next);
			if (v === latest.current) return false;
			latest.current = v;
			if (valueProp === undefined) setUncontrolled(v);
			onValueChange?.([v]);
			if (commit) onValueCommit?.([v]);
			return true;
		};
		// A drag that reaches an end or crosses a natural value (0, the origin, a detent) taps the trackpad once (haptics).
		const slide = (next: number, width: number) => {
			const prev = latest.current;
			const target = resetValue !== undefined && nearSliderDefault({
				raw: next, target: resetValue, min, max, width, engaged: atDefault.current,
			}) ? resetValue : undefined;
			const stuck = target !== undefined;
			atDefault.current = stuck;
			if (!set(target ?? next, false, stuck)) return;
			if (drag.current) drag.current.changed = true;
			const at = sliderDetents(min, max, origin).filter((value) => value !== resetValue);
			const otherDetents = detents?.filter((value) => value !== resetValue) ?? [];
			if (stuck || crossesDetent(prev, latest.current, at.concat(otherDetents))) haptic("limit");
		};
		const fromPointer = (event: React.PointerEvent<HTMLSpanElement>) => {
			const rect = event.currentTarget.getBoundingClientRect();
			return { value: min + ((event.clientX - rect.left) / Math.max(1, rect.width)) * (max - min), width: rect.width };
		};
		const updateDrag = (event: React.PointerEvent<HTMLSpanElement>) => {
			const active = drag.current;
			if (!active || active.pointerId !== event.pointerId) return;
			if (trackPress.current !== null) {
				if (Math.abs(event.clientX - trackPress.current) < DRAG_THRESHOLD_PX) return;
				cancelTrackClick();
				trackPress.current = null;
			}
			if (event.clientX === active.thumbPressX) {
				set(active.startValue, false, true);
				return;
			}
			const pointer = fromPointer(event);
			slide(pointer.value - grab.current, pointer.width);
		};
		const finishDrag = (pointerId: number) => {
			const active = drag.current;
			if (!active || active.pointerId !== pointerId) return;
			// A homogeneous value dragged away and back has no final edit. In particular,
			// writing its current interpolated value would create a redundant animation key,
			// and rounding a Speed ramp's average would replace the whole curve.
			if (active.changed && active.cancelOnReturnToStart && active.cancel && latest.current === active.startValue) {
				active.cancel();
				return;
			}
			drag.current = null;
			trackPress.current = null;
			active.unregister?.();
			if (active.changed) onValueCommit?.([latest.current]);
		};

		const toPercent = (v: number) => (max > min ? ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100 : 0);
		const percent = toPercent(value);
		const from = origin === undefined ? 0 : toPercent(origin);
		// Radix's in-bounds offset: half a thumb in at 0 %, none at 50 %, half a thumb back at 100 %.
		const inBounds = (thumbSize / 2) * (1 - percent / 50);
		const state = disabled ? "" : undefined;

		return (
			<span
				ref={ref}
				data-orientation="horizontal"
				data-disabled={state}
				aria-disabled={disabled || undefined}
				className={cn("relative flex w-full touch-none items-center select-none", className)}
				{...props}
				onDoubleClick={(event) => {
					if (disabled) return;
					cancelTrackClick();
					if (!drag.current) syncControlledValue();
					onDoubleClick?.(event);
					if (!onDoubleClick && resetValue !== undefined && resetValue >= min && resetValue <= max) set(resetValue, true, true);
				}}
				onPointerDown={(event) => {
					onPointerDown?.(event);
					if (disabled || drag.current || event.button !== 0 || event.defaultPrevented) return;
					syncControlledValue();
					event.currentTarget.setPointerCapture(event.pointerId);
					// keep the focus where it is until the thumb takes it (no focus ring on a mouse press)
					event.preventDefault();
					thumb.current?.focus({ preventScroll: true });
					const onHandle = Boolean(thumb.current?.contains(event.target as Node));
					const active: Drag = { pointerId: event.pointerId, startValue: latest.current, thumbPressX: onHandle ? event.clientX : null, changed: false, cancelOnReturnToStart };
					drag.current = active;
					if (onValueCancel) {
						const target = event.currentTarget;
						active.cancel = () => {
							if (drag.current !== active) return;
							// Disown the drag before releasing capture: late pointerup/lostcapture
							// cannot save the cancelled preview or revive a controlled value.
							drag.current = null;
							trackPress.current = null;
							active.unregister?.();
							cancelTrackClick();
							latest.current = active.startValue;
							if (valueProp === undefined) setUncontrolled(active.startValue);
							if (target.hasPointerCapture(active.pointerId)) target.releasePointerCapture(active.pointerId);
							if (active.changed) onValueCancel();
						};
						active.unregister = registerCanceller({ fn: active.cancel });
					}
					const pointer = fromPointer(event);
					const canReset = resetValue !== undefined || Boolean(onDoubleClick);
					trackPress.current = canReset && !onHandle ? event.clientX : null;
					atDefault.current = onHandle && latest.current === resetValue;
					grab.current = onHandle ? pointer.value - latest.current : 0;
					if (!onHandle && trackPress.current === null) slide(pointer.value, pointer.width);
				}}
				onPointerMove={(event) => {
					onPointerMove?.(event);
					updateDrag(event);
				}}
				onPointerUp={(event) => {
					onPointerUp?.(event);
					if (drag.current?.pointerId !== event.pointerId) return;
					updateDrag(event);
					const clickedTrack = trackPress.current !== null;
					finishDrag(event.pointerId);
					if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
					if (clickedTrack) {
						cancelTrackClick();
						const { value, width } = fromPointer(event);
						// A stationary rail click waits for a possible double-click. It never writes an intermediate key.
						pendingTrackClick.current = setTimeout(() => {
							cancelTrackClick();
							if (disabled) return;
							atDefault.current = false;
							const before = latest.current;
							slide(value, width);
							if (latest.current !== before) onValueCommit?.([latest.current]);
						}, DOUBLE_CLICK_WAIT_MS);
						if (onValueCancel) pendingTrackCanceller.current = registerCanceller({ fn: cancelTrackClick });
					}
				}}
				onPointerCancel={(event) => {
					onPointerCancel?.(event);
					const active = drag.current;
					if (active?.pointerId === event.pointerId) active.cancel?.();
				}}
				onLostPointerCapture={(event) => {
					const active = drag.current;
					if (active?.pointerId !== event.pointerId) return;
					if (active.cancel) active.cancel();
					else finishDrag(event.pointerId);
				}}
			>
				<span
					data-orientation="horizontal"
					data-disabled={state}
					className={cn("bg-[var(--track,rgba(128,128,128,0.22))] relative h-1.5 w-full grow overflow-hidden rounded-full", trackClassName)}
				>
					<span
						data-orientation="horizontal"
						data-disabled={state}
						className={cn("bg-primary absolute h-full", rangeClassName)}
						style={{ left: `${Math.min(from, percent)}%`, right: `${100 - Math.max(from, percent)}%` }}
					/>
				</span>
				<span
					style={{ position: "absolute", left: `calc(${percent}% + ${inBounds}px)`, transform: "translateX(-50%)" }}
				>
					<span
						ref={thumb}
						role="slider"
						aria-label={ariaLabel}
						aria-valuemin={min}
						aria-valuemax={max}
						aria-valuenow={value}
						aria-valuetext={valueText}
						aria-orientation="horizontal"
						aria-disabled={disabled || undefined}
						data-orientation="horizontal"
						data-disabled={state}
						tabIndex={disabled ? undefined : thumbTabIndex}
						onKeyDown={(event) => {
							if (disabled) return;
							cancelTrackClick();
							if (!drag.current) syncControlledValue();
							const big = step * 10;
							const delta: Record<string, number> = {
								ArrowRight: event.shiftKey ? big : step,
								ArrowUp: event.shiftKey ? big : step,
								ArrowLeft: event.shiftKey ? -big : -step,
								ArrowDown: event.shiftKey ? -big : -step,
								PageUp: big,
								PageDown: -big,
							};
							if (event.key === "Home") set(min, true);
							else if (event.key === "End") set(max, true);
							else if (event.key in delta) set(latest.current + delta[event.key], true);
							else return;
							event.preventDefault();
						}}
						className={cn(
							"border-primary/50 bg-background focus-visible:ring-ring block size-4 cursor-grab rounded-full border shadow-sm focus-visible:ring-1 focus-visible:outline-hidden active:cursor-grabbing data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
							thumbClassName,
						)}
					/>
				</span>
			</span>
		);
	},
);
Slider.displayName = "Slider";

export { Slider };
