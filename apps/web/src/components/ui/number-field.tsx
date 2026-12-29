"use client";

import { cn } from "@/utils/ui";
import { clamp } from "@/utils/math";
import { crossesDetent, haptic } from "@/haptics";
import { useRef, useState, type ComponentProps } from "react";
import { useFocusLock } from "@/hooks/use-focus-lock";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons";
import { registerCanceller } from "@/editor/cancel-interaction";

const SUFFIX_GAP_PX = 6;

const DRAG_SENSITIVITIES = {
	default: 1,
	slow: 0.5,
} as const;

type DragSensitivity = "default" | "slow";

type ScrubRange = {
	from: number;
	to: number;
	pixelsPerUnit: number;
};

type ScrubClamp = {
	min?: number;
	max?: number;
};

function clampScrubValue({
	value,
	min,
	max,
}: {
	value: number;
	min?: number;
	max?: number;
}): number {
	if (min != null && max != null) return clamp({ value, min, max });
	if (min != null) return Math.max(min, value);
	if (max != null) return Math.min(max, value);
	return value;
}

function getActiveRange({
	value,
	direction,
	ranges,
}: {
	value: number;
	direction: number;
	ranges: readonly ScrubRange[];
}): ScrubRange | undefined {
	return ranges.find((range) =>
		direction > 0
			? value >= range.from && value < range.to
			: value > range.from && value <= range.to,
	);
}

function scrubAcrossRanges({
	startValue,
	pixelDelta,
	ranges,
	min,
	max,
}: {
	startValue: number;
	pixelDelta: number;
	ranges: readonly ScrubRange[];
	min?: number;
	max?: number;
}): number {
	let currentValue = clampScrubValue({ value: startValue, min, max });
	let remainingPixels = pixelDelta;

	while (remainingPixels !== 0) {
		const direction = Math.sign(remainingPixels);

		const range = getActiveRange({ value: currentValue, direction, ranges });
		if (!range) break;

		const boundary = direction > 0 ? range.to : range.from;
		const pixelsToBoundary =
			Math.abs(boundary - currentValue) * range.pixelsPerUnit;

		if (Math.abs(remainingPixels) <= pixelsToBoundary) {
			currentValue += remainingPixels / range.pixelsPerUnit;
			break;
		}

		currentValue = boundary;
		remainingPixels -= direction * pixelsToBoundary;
	}

	return clampScrubValue({ value: currentValue, min, max });
}

interface NumberFieldProps
	extends Omit<ComponentProps<"input">, "size" | "type"> {
	icon?: React.ReactNode;
	suffix?: string;
	suffixClassName?: string;
	dragSensitivity?: DragSensitivity;
	scrubRanges?: readonly ScrubRange[];
	scrubClamp?: ScrubClamp;
	onScrub?: (value: number) => void;
	onScrubEnd?: () => void;
	/** Roll back all previewed values, not just the displayed one. */
	onScrubCancel?: () => void;
	/** Discard the preview when a reversible homogeneous drag returns to its start. */
	cancelOnReturnToStart?: boolean;
	allowExpressions?: boolean;
	onReset?: () => void;
	isDefault?: boolean;
}

/**
 * One drag on a number field's icon handle: the value previews as the pointer moves and is committed on release.
 * Exported for its regression test. Esc — editor/cancel-interaction — lets the drag go: the value it started from
 * comes back (preview only) and nothing is committed; the listeners and the pointer lock are released.
 */
export function beginNumberScrub({
	event,
	startValue,
	target,
	scrubRanges,
	scrubClamp,
	dragSensitivity,
	onScrub,
	onScrubEnd,
	onScrubCancel,
	cancelOnReturnToStart = false,
}: {
	event: { clientX: number };
	/** The value shown when the drag starts (0 on a «Mixed» field: its onScrub then reads pixels). */
	startValue: number;
	target: HTMLElement | null;
	scrubRanges?: readonly ScrubRange[];
	scrubClamp?: ScrubClamp;
	dragSensitivity: DragSensitivity;
	onScrub: (value: number) => void;
	onScrubEnd?: () => void;
	/** Roll back all previewed values, not just the displayed one. */
	onScrubCancel?: () => void;
	/** Discard the preview when a reversible homogeneous drag returns to its start. */
	cancelOnReturnToStart?: boolean;
}): void {
	let cumulativeDelta = 0;
	let hasReceivedFirstMove = false;
	let previewed = false;
	let lastX = event.clientX;
	let lastValue = startValue;
	let released = false;
	let cancelled = false;
	let stopCanceller: () => void = () => {};
	const stop = () => {
		document.removeEventListener("pointermove", handlePointerMove);
		document.removeEventListener("pointerup", handlePointerUp);
		document.removeEventListener("pointercancel", cancel);
		document.exitPointerLock?.();
		stopCanceller();
	};
	// The lock can be refused (window not focused, or right after the user left a lock with Esc), and
	// that rejection went unhandled. Scrubbing doesn't need it: movementX keeps coming without the lock,
	// the cursor just stays visible.
	// The lock can also arrive after the button is already up (a quick click): it is let go at once then, or the
	// cursor stayed hidden and every click went to this handle until Esc.
	target
		?.requestPointerLock?.()
		?.then?.(() => {
			if (released) document.exitPointerLock();
		})
		?.catch?.(() => {});

	const handlePointerMove = (moveEvent: PointerEvent) => {
		if (cancelled) return;
		// Locked: the cursor stays put and movementX carries the motion (its first value after the lock is often a
		// bogus warp). Without movementX (lock refused, or a synthetic pointer) the cursor moves: read where it is.
		const fromCursor = moveEvent.clientX - lastX;
		lastX = moveEvent.clientX;
		if (moveEvent.movementX !== 0 && document.pointerLockElement === target && !hasReceivedFirstMove) {
			hasReceivedFirstMove = true;
			return;
		}
		cumulativeDelta += moveEvent.movementX !== 0 ? moveEvent.movementX : fromCursor;
		const newValue = scrubRanges
			? scrubAcrossRanges({
					startValue,
					pixelDelta: cumulativeDelta,
					ranges: scrubRanges,
					min: scrubClamp?.min,
					max: scrubClamp?.max,
				})
			: startValue + cumulativeDelta * DRAG_SENSITIVITIES[dragSensitivity];
		// Crossing 0 or reaching an end of the range taps the trackpad once (haptics).
		if (crossesDetent(lastValue, newValue, [0, ...(scrubClamp?.min != null ? [scrubClamp.min] : []), ...(scrubClamp?.max != null ? [scrubClamp.max] : [])])) haptic("limit");
		lastValue = newValue;
		previewed = true;
		onScrub(newValue);
	};

	const handlePointerUp = () => {
		if (released || cancelled) return;
		released = true;
		stop();
		if (cancelOnReturnToStart && onScrubCancel && previewed && cumulativeDelta === 0) onScrubCancel();
		else onScrubEnd?.();
	};

	const cancel = () => {
		if (released || cancelled) return;
		cancelled = true;
		released = true;
		stop();
		// The number the drag started from, previewed only: no undo step for a drag the user let go of with Esc.
		if (onScrubCancel) onScrubCancel();
		else onScrub(startValue);
	};

	stopCanceller = registerCanceller({ fn: cancel });
	document.addEventListener("pointermove", handlePointerMove);
	document.addEventListener("pointerup", handlePointerUp);
	document.addEventListener("pointercancel", cancel);
}

function NumberField({
	className,
	icon,
	suffix,
	suffixClassName,
	disabled,
	dragSensitivity = "default",
	scrubRanges,
	scrubClamp,
	onScrub,
	onScrubEnd,
	onScrubCancel,
	cancelOnReturnToStart,
	value,
	allowExpressions = true,
	onKeyDown,
	onFocus,
	onBlur,
	onMouseDown,
	onReset,
	isDefault = false,
	ref,
	...props
}: NumberFieldProps & { ref?: React.Ref<HTMLInputElement> }) {
	const iconRef = useRef<HTMLButtonElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const [isInputFocused, setIsInputFocused] = useState(false);
	const ghostValue = Array.isArray(value) ? value.join(", ") : String(value ?? "");

	// CapCut: a click outside the field while typing keeps what was typed and does what it was for (the first click used
	// to only leave the field — Flip, a slider or a tab right after typing seemed dead).
	const { containerRef: wrapperRef } = useFocusLock<HTMLDivElement>({
		isActive: isInputFocused,
		onDismiss: () => inputRef.current?.blur(),
		cursor: "text",
		allowSelector: "input, textarea, [contenteditable]",
		blockOutside: false,
	});

	const handleIconPointerDown = (event: React.PointerEvent) => {
		if (!onScrub || disabled || event.button !== 0) return;
		const parsed = parseFloat(String(value ?? "0"));
		beginNumberScrub({
			event,
			startValue: Number.isNaN(parsed) ? 0 : parsed,
			target: iconRef.current,
			scrubRanges,
			scrubClamp,
			dragSensitivity,
			onScrub,
			onScrubEnd,
			onScrubCancel,
			cancelOnReturnToStart,
		});
	};

	const canScrub = Boolean(icon && onScrub);

	const inputNode = (
		<input
			type={allowExpressions ? "text" : "number"}
			inputMode={allowExpressions ? "decimal" : undefined}
			ref={inputRef}
			disabled={disabled}
			value={value}
			className="text-sm leading-none tabular-nums bg-transparent outline-none min-w-0 flex-1 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
			onMouseDown={(event) => {
				const inputElement = event.currentTarget;
				const shouldPreventNativeCaretPlacement =
					event.button === 0 && document.activeElement !== inputElement;
				if (shouldPreventNativeCaretPlacement) {
					event.preventDefault();
					inputElement.focus();
					inputElement.select();
				}
				onMouseDown?.(event);
			}}
			onFocus={(event) => {
				setIsInputFocused(true);
				event.currentTarget.select();
				onFocus?.(event);
			}}
			onKeyDown={(event) => {
				// The caller sees the key first (Esc marks the edit as cancelled before the blur commits it).
				onKeyDown?.(event);
				const shouldBlurInput = event.key === "Enter" || event.key === "Escape";
				if (shouldBlurInput) {
					event.stopPropagation();
					event.currentTarget.blur();
				}
			}}
			onBlur={(event) => {
				setIsInputFocused(false);
				onBlur?.(event);
			}}
			{...props}
		/>
	);

	return (
		<div
			ref={wrapperRef}
			className={cn(
				"border-border bg-accent flex h-7 w-full min-w-0 items-center rounded-md border text-sm outline-none cursor-text disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 focus-within:border-primary focus-within:ring-0 focus-within:ring-primary/10 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
				disabled && "pointer-events-none cursor-not-allowed opacity-50",
				className,
			)}
		>
			{icon &&
				(canScrub ? (
					<button
						ref={iconRef}
						type="button"
						tabIndex={-1}
						title="Drag to change"
						aria-label="Drag to adjust value"
						disabled={disabled}
						// A drag handle is a finger's target too: 24 px inside the 28 px field (it was 12 px wide for «X»/«Y»).
						className="text-muted-foreground [&_svg]:size-3.5! -ml-1 grid size-6 shrink-0 cursor-ew-resize place-items-center rounded text-sm leading-none select-none"
						onMouseDown={(event) => event.preventDefault()}
						onPointerDown={handleIconPointerDown}
					>
						{icon}
					</button>
				) : (
					<span className="text-muted-foreground [&_svg]:size-3.5! shrink-0 select-none pl-2.5 text-sm leading-none">
						{icon}
					</span>
				))}
			<span
				className={cn(
					"relative flex flex-1 min-w-0 items-center",
					icon ? "px-1.5" : "pl-2.5",
					onReset ? "pr-0" : "pr-2.5",
				)}
			>
				{inputNode}
				{suffix && (
					// The suffix follows the value text: an invisible copy of the value (same font as the
					// input) pushes it along in normal flow. Measuring the copy in a layout effect forced a
					// layout per field (~a dozen per selected clip, each of the whole editor).
					// Starts where the input's text starts (the wrapper's left padding): at left 0 the suffix sat
					// 10 px early without an icon and covered the last digits (inspector9, spec I1).
					<span
						className={cn(
							"absolute top-1/2 flex -translate-y-1/2 items-center select-none pointer-events-none",
							icon ? "left-1.5" : "left-2.5",
						)}
					>
						<span
							className="invisible text-sm leading-none whitespace-pre"
							aria-hidden="true"
						>
							{ghostValue}
						</span>
						<span
							className={cn("text-sm leading-none", suffixClassName)}
							style={{ marginLeft: SUFFIX_GAP_PX }}
						>
							{suffix}
						</span>
					</span>
				)}
			</span>
			{onReset && !isDefault && (
				<div className="shrink-0 pr-2 flex items-center">
					<Button
						variant="text"
						size="text"
						tabIndex={-1}
						aria-label="Reset to default"
						onClick={onReset}
					>
						<HugeiconsIcon icon={ArrowTurnBackwardIcon} className="size-3.5!" />
					</Button>
				</div>
			)}
		</div>
	);
}

export { NumberField };
