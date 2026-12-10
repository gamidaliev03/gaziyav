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
			className={cn("hover:bg-accent focus:bg-accent group flex cursor-grab items-center gap-2 rounded-md px-1.5 py-1 outline-none active:cursor-grabbing", props.className)}
			draggable={draggable}
			onMouseEnter={props.onMouseEnter}
			onMouseLeave={props.onMouseLeave}
			onDragStart={props.onDragStart}
			onDragEnd={props.onDragEnd}
			{...(onAdd ? tileActivation(onAdd) : {})}
			title={props.title}
			data-sound-row=""
			{...props.attrs}
		>
			<Button variant="ghost" size="icon" className="relative size-7 shrink-0" onDoubleClick={stopTileDoubleClick} onClick={onPlay} aria-label={playLabel} data-sound-row-play="" {...props.playAttrs}>
				{playing ? <HugeiconsIcon icon={PauseIcon} className="size-3.5" /> : <HugeiconsIcon icon={PlayIcon} className="size-3.5" />}
				{playExtra}
			</Button>
			{/* the name gets the larger share of the row and never less than 6 rem (at 1024×640 it shrank to 2 px, final-A A2); the wave the rest */}
			<div className="min-w-[6rem] flex-[1.6] basis-0">
				<div className="truncate text-xs" data-sound-row-name data-no-translate>
					{name}
				</div>
				{sub && (
					<div className="text-muted-foreground flex items-center gap-1.5 truncate text-[10px]" title={subTitle} data-sound-row-sub>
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
			className="bg-primary text-primary-foreground grid size-6 shrink-0 place-items-center rounded-md opacity-0 shadow transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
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
