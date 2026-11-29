"use client";

// The retime bar: a clip (video or sound) that does not play at 100 % wears a strip of diagonal stripes along its top —
// over its name bar, not its whole height (Final Cut's retimed clip) — with the speed written on it («50 %», «200 %»;
// a clip with a speed ramp says «Curve»). The strip is amber for slower, blue for faster, violet for a ramp.
//   · a click on the speed opens it in place: a number, Enter applies (one ⌘Z), Esc leaves;
//   · the bar's end, at the clip's right edge, is a handle: dragged, it changes the speed (stretch-controller.ts).
// It is the inspector's Speed in another place: both read the clip's retime and set it by the same step
// (speed/commit.ts), so a change in either shows in the other at once.
import { useRef, useState } from "react";
import { EditorCore } from "@/core";
import { commitConstantSpeed } from "@/speed/commit";
import { averageSpeed, formatSpeedPercent, hasSpeedCurve, isRetimed, parseSpeedPercent, speedPercent } from "@/speed/percent";
import type { RetimeConfig } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { RATE_STRETCH_CURSOR } from "./cursor";
import { startBarStretch } from "./stretch-controller";

/** The clip's name bar (components/timeline-element.tsx CLIP_NAME_BAR_PX): the stripes lie on it. */
export const RETIME_BAR_PX = 14;

type Kind = "slow" | "fast" | "curve";
const COLOR: Record<Kind, string> = { slow: "#f5a524", fast: "#38bdf8", curve: "#a78bfa" };

const kindOf = (retime: RetimeConfig | undefined): Kind => (hasSpeedCurve(retime) ? "curve" : averageSpeed(retime) < 1 ? "slow" : "fast");

/** The stripes, inside the clip under its name: nothing to press (a press here is a press on the clip). */
export function RetimeStripes({ retime }: { retime: RetimeConfig | undefined }) {
	if (!isRetimed(retime)) return null;
	const kind = kindOf(retime);
	return (
		<span
			aria-hidden
			data-retime-stripes={kind}
			className="pointer-events-none absolute inset-x-0 top-0 group-data-[narrow]/clip:hidden"
			style={{
				height: RETIME_BAR_PX,
				backgroundColor: "rgb(0 0 0 / 0.32)",
				backgroundImage: `repeating-linear-gradient(-45deg, ${COLOR[kind]} 0 3px, transparent 3px 7px)`,
				boxShadow: "inset 0 -1px 0 rgb(0 0 0 / 0.35)",
				opacity: 0.72,
			}}
		/>
	);
}

const stop = (event: React.SyntheticEvent) => event.stopPropagation();

interface RetimeBarProps {
	retime: RetimeConfig | undefined;
	trackId: string;
	elementId: string;
	/** The clip carries the group mark at its top right: the speed keeps clear of it. */
	grouped?: boolean;
}

/** The speed on the bar and the handle at its end: over the clip, at its top. Nothing on a clip at 100 %. */
export function RetimeBar(props: RetimeBarProps) {
	// (the bar's own state — the open field — goes with the bar when the clip is back at 100 %)
	return isRetimed(props.retime) ? <ShownRetimeBar {...props} /> : null;
}

function ShownRetimeBar({ retime, trackId, elementId, grouped = false }: RetimeBarProps) {
	const [editing, setEditing] = useState(false);
	/** One answer per opening: Enter and the blur that follows it are one. */
	const answered = useRef(false);
	const kind = kindOf(retime);
	const rate = averageSpeed(retime);
	const shown = String(speedPercent(rate));

	const open = (event: React.MouseEvent) => {
		event.stopPropagation();
		// the inspector shows this clip: its Speed and the bar are one value
		const selection = EditorCore.getInstance().selection;
		if (!selection.getSelectedElements().some((ref) => ref.elementId === elementId)) selection.setSelectedElements({ elements: [{ trackId, elementId }] });
		answered.current = false;
		setEditing(true);
	};
	const answer = (text: string | null) => {
		if (answered.current) return;
		answered.current = true;
		setEditing(false);
		// left as it was shown, or not a number: nothing changes and no undo step is made
		const typed = text?.trim().replace(",", ".") ?? "";
		const next = typed && typed !== shown ? parseSpeedPercent(typed) : null;
		if (next !== null) commitConstantSpeed({ editor: EditorCore.getInstance(), trackId, elementId, rate: next });
	};

	return (
		<div
			data-retime-bar={kind}
			data-retime-percent={shown}
			className={cn("pointer-events-none absolute inset-x-0 top-0 z-[4] flex items-center justify-end group-data-[narrow]/clip:hidden", !editing && "overflow-hidden")}
			// clear of the handle at the bar's end, and of the group mark beside it
			style={{ height: RETIME_BAR_PX, paddingRight: grouped ? 24 : 11 }}
		>
			{kind === "curve" ? (
				// a ramp has no one number: it is drawn and set in the inspector (Speed → Curve)
				<span data-retime-label="" className="rounded-[3px] bg-black/70 px-1 text-[0.6rem] leading-[12px] text-white">
					Curve
				</span>
			) : editing ? (
				// data-handles-escape: Esc reaches this field before the editor's key listener blurs it
				<span data-handles-escape="" className="pointer-events-auto flex">
					<input
						data-retime-input=""
						data-retime-control=""
						// biome-ignore lint/a11y/noAutofocus: the field opens under the click that asked for it
						autoFocus
						type="text"
						defaultValue={shown}
						inputMode="decimal"
						aria-label="Speed"
						className="outline-primary h-[14px] w-11 rounded-[3px] border-0 bg-black/90 px-1 text-right text-[0.6rem] leading-[12px] tabular-nums text-white outline outline-1"
						onFocus={(event) => event.currentTarget.select()}
						onMouseDown={stop}
						onClick={stop}
						onDoubleClick={stop}
						onKeyDown={(event) => {
							event.stopPropagation();
							if (event.key === "Enter") answer(event.currentTarget.value);
							else if (event.key === "Escape") answer(null);
						}}
						onBlur={(event) => answer(event.currentTarget.value)}
					/>
				</span>
			) : (
				<button
					type="button"
					tabIndex={-1}
					data-retime-label=""
					data-retime-control=""
					title="Speed"
					className="pointer-events-auto cursor-text rounded-[3px] bg-black/70 px-1 text-[0.6rem] leading-[12px] tabular-nums text-white hover:bg-black/90"
					onMouseDown={stop}
					onDoubleClick={stop}
					onClick={open}
				>
					{formatSpeedPercent(rate)}
				</button>
			)}
			<button
				type="button"
				tabIndex={-1}
				data-retime-handle=""
				data-retime-control=""
				aria-label="Drag to change the speed"
				title="Drag to change the speed"
				className="pointer-events-auto absolute inset-y-0 right-0 w-[9px]"
				style={{ cursor: RATE_STRETCH_CURSOR }}
				onMouseDown={(event) => {
					if (event.button !== 0) return;
					if (!startBarStretch(event, { trackId, elementId })) event.stopPropagation();
				}}
				onClick={stop}
				onDoubleClick={stop}
			>
				<span aria-hidden className="absolute inset-y-[2px] right-[2px] w-[3px] rounded-[1px] bg-white/90" style={{ boxShadow: "0 0 0 1px rgb(0 0 0 / 0.5)" }} />
			</button>
		</div>
	);
}
