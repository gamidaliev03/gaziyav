"use client";

// THE drawing of a sound in a list (the owner, 28.11: «готовая аудиодорожка в ТТСе … может выглядеть вот так, и списком,
// а не кубиками»): the music / sound-effect library's row, and every sound a generator made in the left panel (a
// Voice-over take, the speech of Lipsync or the Translator, a voice node) — one component, never a look-alike.
//   ▶ · the name on one line, its second line in the quiet small type · the wave on the right (a click listens from
//   there, a drag scrubs) · the row's own actions at its end. The whole row drags to the timeline; a double-click adds.
import type { DragEvent, ReactNode } from "react";
import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { stopTileDoubleClick, tileActivation } from "@/components/editor/panels/assets/tile-activation";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { cn } from "@/utils/ui";
import { WaveStrip } from "./wave-strip";

export interface SoundRowViewProps {
	name: ReactNode;
	/** The second line («2:09 · Kevin MacLeod», «0:04 · Ryan · Qwen3 TTS»). */
	sub?: ReactNode;
	subTitle?: string;
	playing: boolean;
	onPlay: () => void;
	playLabel: string;
	/** Drawn over ▶ (a download's ring). */
	playExtra?: ReactNode;
	/** The wave (library/bars.ts), null while unknown; `wave` replaces the strip (a take still being made: its progress). */
	peaks: string | null;
	progress?: number;
	onSeek?: (fraction: number) => void;
	wave?: ReactNode;
	onAdd?: () => void;
	/** The row's actions at its end (the library's «+» and ★; a take's «+» and ⋯). */
	actions?: ReactNode;
	draggable?: boolean;
	onDragStart?: (event: DragEvent<HTMLDivElement>) => void;
	onDragEnd?: () => void;
	onMouseEnter?: () => void;
	onMouseLeave?: () => void;
	title?: string;
	attrs?: Record<string, string | number | boolean | undefined>;
	playAttrs?: Record<string, string | number | boolean | undefined>;
	className?: string;
}

export function SoundRowView(props: SoundRowViewProps) {
	const { name, sub, subTitle, playing, onPlay, playLabel, playExtra, peaks, progress = 0, onSeek, wave, onAdd, actions, draggable = true } = props;
	return (
		<div
			className={cn(
				"group relative flex cursor-grab items-center gap-2 rounded-md px-1.5 py-1 outline-none transition-colors active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
				playing
					? "bg-[var(--gz-accent-soft)] ring-1 ring-inset ring-[var(--gz-accent-border)]"
					: "hover:bg-[var(--gz-hover)] focus:bg-[var(--gz-hover)]",
				props.className,
			)}
			draggable={draggable}
			onMouseEnter={props.onMouseEnter}
			onMouseLeave={props.onMouseLeave}
			onDragStart={props.onDragStart}
			onDragEnd={props.onDragEnd}
			{...(onAdd ? tileActivation(onAdd) : {})}
			title={props.title}
			data-sound-row=""
			data-playing={playing ? "true" : undefined}
			{...props.attrs}
		>
			{playing && (
				<span
					aria-hidden="true"
					data-applied-badge=""
					className="bg-primary pointer-events-none absolute top-1.5 bottom-1.5 left-0.5 w-[2px] rounded-full"
				/>
			)}
			<Button
				variant="ghost"
				size="icon"
				className={cn(
					"focus-visible:ring-[var(--ring)] relative size-7 shrink-0 focus-visible:ring-2",
					playing && "bg-[var(--gz-accent-soft)] text-primary ring-1 ring-inset ring-[var(--gz-accent-border)] hover:bg-[var(--gz-accent-soft)]",
				)}
				onDoubleClick={stopTileDoubleClick}
				onClick={onPlay}
				aria-label={playLabel}
				aria-pressed={playing}
				data-sound-row-play=""
				{...props.playAttrs}
			>
				{playing ? <HugeiconsIcon icon={PauseIcon} className="size-3.5" /> : <HugeiconsIcon icon={PlayIcon} className="size-3.5" />}
				{playExtra}
			</Button>
			{/* the name gets the larger share of the row and never less than 6 rem (at 1024×640 it shrank to 2 px, final-A A2); the wave the rest */}
			<div className="min-w-[6rem] flex-[1.6] basis-0">
				<div className={cn("truncate text-xs", playing ? "text-foreground font-medium" : "text-foreground/90")} data-sound-row-name data-no-translate>
					{name}
				</div>
				{sub && (
					<div className="text-muted-foreground flex items-center gap-1.5 truncate text-[10px] tabular-nums" title={subTitle} data-sound-row-sub>
						{sub}
					</div>
				)}
			</div>
			{wave ?? <WaveStrip peaks={peaks} progress={progress} playing={playing} onSeek={onSeek} onAdd={onAdd} />}
			{actions}
		</div>
	);
}

/** The row's «+» (adds at the playhead, as the double-click and the drag do): shown on hover, as CapCut's. */
export function SoundRowAdd({ label, onAdd, attrs, icon }: { label: string; onAdd: () => void; attrs?: Record<string, string | number | boolean | undefined>; icon: ReactNode }) {
	return (
		<button
			type="button"
			data-tile-add
			aria-label={label}
			title={label}
			className="bg-primary text-primary-foreground focus-visible:ring-[var(--ring)] grid size-6 shrink-0 place-items-center rounded-md opacity-0 shadow outline-none transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 group-data-[playing=true]:opacity-100 focus-visible:opacity-100 focus-visible:ring-2"
			onClick={(event) => {
				event.stopPropagation();
				onAdd();
			}}
			onDoubleClick={stopTileDoubleClick}
			{...attrs}
		>
			{icon}
		</button>
	);
}
