"use client";

// AI image, AI video, the Translator, the node canvas, own-card jobs, waiting and failed jobs. The same places always:
//   1. the preview, sized for what it is — a sound is its wave (the sound library's strip: a click listens from there,
//      a drag scrubs), a picture is the picture, a clip is a small player; while it is being made the same box fills
//      with its percent, a failure dims it;
//   2. the name on ONE line («…», the whole name one hover away);
//   3. what made it, one quiet line (model · voice · length · price);
//   4. ONE row of actions under it, never over the preview, never over each other: Play / Pause, «Add to timeline»
//      (the primary one), Show in Media, More (⋯: Another take, Download, Remove). Each target ≥ 28 px, 8 px apart.
// A list of results is a column of full-width cards for sound and video and a grid of equal tiles for pictures
// (GenList); it never squeezes a card. Nothing lands on the timeline from here except by «Add to timeline», a drag or
// a double-click.
import { Add01Icon, Alert02Icon, Cancel01Icon, FolderOpenIcon, MoreHorizontalIcon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { Hint } from "@/components/ui/tooltip";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { barsOf } from "@/library/bars";
import { SoundRowAdd, SoundRowView } from "@/sounds/components/sound-row-view";
import { WaveStrip } from "@/sounds/components/wave-strip";
import { useStageItem } from "./gen-stage";
import { setToolPlayer } from "../space";
import { handAudioToLipsync, handOptions, handOver } from "@/generate/handover";
import { AiWindowKey } from "@/components/editor/panels/assets/ai-windows-store";
import { canvasChoicesFor, openCanvasWith } from "@/nodes/components/open-canvas";
import type { MediaAsset } from "@/media/types";
import { toast } from "sonner";
import type { TimelineDragData } from "@/timeline/drag";
import { cn } from "@/utils/ui";

export type GenKind = "audio" | "image" | "video";
export type GenState = "done" | "queued" | "running" | "failed";

/** Attributes the old cards carried (tests and Claude's tools read them): passed through to the same place. */
type Attrs = Record<string, string | number | boolean | undefined>;

export interface GenCardProps {
	kind: GenKind;
	state: GenState;
	/** The file's name (one line on the card, the whole of it in the tooltip). */
	name: string;
	/** What made it, joined by « · » into one quiet line (a piece may be a node with its own data attribute). */
	meta?: ReactNode[];
	/** The preview's file. */
	url?: string | null;
	/** The sound's wave, if known (48 bars, library/bars.ts); otherwise it is read from the file. */
	peaks?: string | null;
	/** 0–100 while running. */
	progress?: number;
	/** One calm line while it is being made (replaces the meta line then). */
	stage?: ReactNode;
	/** The one line it failed with. */
	error?: ReactNode;
	/** Under the meta line: a line it was made another way, the own card's start ring. */
	extra?: ReactNode;
	/** The primary action; absent = no «Add to timeline» (a piece already on the timeline). */
	onAdd?: () => void;
	addLabel?: string;
	addTitle?: string;
	onReveal?: () => void;
	revealLabel?: string;
	onAnother?: () => void;
	anotherLabel?: string;
	/** The file to save (Download in ⋯). */
	download?: { url: string; name: string };
	onRemove?: () => void;
	removeLabel?: string;
	/** Stops a job that is being made (in More's place). */
	onStop?: () => void;
	/** A failed card's one way on (e.g. «Find it free on the web»), in the primary place. */
	failedAction?: ReactNode;
	/** More rows of ⋯ before Remove (e.g. «Replace the clip»). */
	moreItems?: { label: string; onSelect: () => void; attrs?: Attrs }[];
	/** Into Media (once): a picture or a clip can be handed on to AI video («Animate», «As references»…). */
	hand?: () => Promise<MediaAsset>;
	/** Makes the card a drag source for the timeline (finished only). */
	dragData?: TimelineDragData;
	/** A busy overlay over the preview (taking it into Media). */
	busy?: boolean;
	attrs?: Attrs;
	addAttrs?: Attrs;
	revealAttrs?: Attrs;
	playAttrs?: Attrs;
	removeAttrs?: Attrs;
	stopAttrs?: Attrs;
	metaAttrs?: Attrs;
	/** On the picture / the clip's player itself. */
	mediaAttrs?: Attrs;
	className?: string;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

const bars = new Map<string, Promise<string | null>>();
/** The 48 bars of a sound by its URL (read once per URL). */
function useUrlBars(url: string | null | undefined, known?: string | null): string | null {
	const [peaks, setPeaks] = useState<string | null>(known ?? null);
	useEffect(() => {
		if (known || !url) return;
		let off = false;
		let job = bars.get(url);
		if (!job) {
			job = fetch(url)
				.then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
				.then((buf) => new OfflineAudioContext(1, 1, 44100).decodeAudioData(buf))
				.then((audio) => barsOf(audio.getChannelData(0)))
				.catch(() => null);
			bars.set(url, job);
		}
		void job.then((p) => !off && setPeaks(p));
		return () => {
			off = true;
		};
	}, [url, known]);
	return known ?? peaks;
}

/** A small square button of the action row (28 px, the scale's control height). */
function RowButton({ label, icon, onClick, disabled, attrs, children }: { label: string; icon?: Parameters<typeof HugeiconsIcon>[0]["icon"]; onClick?: () => void; disabled?: boolean; attrs?: Attrs; children?: ReactNode }) {
	return (
		<Hint label={label}>
			<button
				type="button"
				aria-label={label}
				disabled={disabled}
				onClick={(e) => {
					e.stopPropagation();
					onClick?.();
				}}
				onDoubleClick={(e) => e.stopPropagation()}
				className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--background))] text-muted-foreground hover:border-[var(--gz-ai-border)] hover:bg-accent hover:text-foreground focus-visible:ring-ring grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg border transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40"
				{...attrs}
			>
				{icon ? <HugeiconsIcon icon={icon} className="size-4" /> : children}
			</button>
		</Hint>
	);
}

export function GenCard(props: GenCardProps) {
	const { kind, state, name, meta = [], url, progress = 0, stage, error, extra, onAdd, onReveal, onAnother, download, onRemove, onStop, failedAction, moreItems = [], dragData, busy, attrs, className } = props;
	const t = useT();
	const revealLabel = t(props.revealLabel ?? "Show in Media");
	const anotherLabel = t(props.anotherLabel ?? "Another take");
	const removeLabel = t(props.removeLabel ?? "Remove");
	const editor = useEditor();
	const aiWindow = useContext(AiWindowKey);
	const done = state === "done";
	const media = useRef<HTMLAudioElement & HTMLVideoElement>(null);
	const [playing, setPlaying] = useState(false);
	const [at, setAt] = useState(0);
	const [length, setLength] = useState(0);
	const peaks = useUrlBars(kind === "audio" && done ? url : null, props.peaks);
	const playable = done && !!url && kind !== "image";
	const toggle = () => {
		const m = media.current;
		if (!m) return;
		setToolPlayer(toggle);
		if (m.paused) void m.play().catch(() => {});
		else m.pause();
	};
	const seek = (fraction: number) => {
		const m = media.current;
		if (!m) return;
		const go = () => {
			m.currentTime = Math.max(0, Math.min(1, fraction)) * (m.duration || 0);
			void m.play().catch(() => {});
		};
		if (m.readyState >= 1) go();
		else {
			m.preload = "auto";
			m.addEventListener("loadedmetadata", go, { once: true });
			m.load();
		}
	};
	const mediaEvents = {
		onPlay: () => setPlaying(true),
		onPause: () => setPlaying(false),
		onEnded: () => setPlaying(false),
		onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => setLength(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0),
		onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => setAt(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0),
	};
	const metaLine = [...meta.filter((m) => m !== "" && m != null && m !== false), ...(length > 0 && kind !== "image" ? [clock(length)] : [])];
	// known to the tool's large preview (its window at its widest): a press on the card shows it there
	const onStage = useStageItem(done && url ? { id: url, kind, url, name, meta: metaLine.filter((m) => typeof m === "string" || typeof m === "number").join(" · "), peaks, take: props.hand, onAdd: props.onAdd, addLabel: props.addLabel, onReveal: props.onReveal, download: props.download } : null);
	// a press chooses the take (the large preview); ⌘-press adds it to the selection, Shift-press selects up to it (the Finder's way)
	const choose = (e: React.MouseEvent) => {
		// a press on the card gives Space to this take while the press stays in its tool (generate/space.ts)
		if (playable) setToolPlayer(toggle);
		if ((e.target as HTMLElement).closest("button, a, input, [role=menuitem], [data-library-wave-seek]")) return;
		if (e.metaKey || e.ctrlKey) onStage.pick("toggle");
		else if (e.shiftKey) onStage.pick("range");
		else {
			onStage.pick("one");
			onStage.choose();
		}
	};
	// what the selection can be handed on as (one picture: Animate…; several: As references)
	const handTo = () => {
		const items = onStage.together().filter((x) => x.kind !== "audio" && x.take);
		return { items, options: props.hand && kind !== "audio" ? handOptions(items.map((x) => ({ type: x.kind }))) : [] };
	};
	// «В канве»: the node canvas's ready chain for this take (or the takes selected with it)
	const canvasRows = () => {
		const items = onStage.together().filter((x) => x.take);
		if (!props.hand || !items.length) return null;
		const picks = (ids: string[]) => items.map((x, i) => ({ mediaId: ids[i], type: x.kind, name: x.name }));
		return canvasChoicesFor(picks(items.map((item) => item.id))).map((c) => (
			<DropdownMenuItem
				key={c.id}
				data-hand={`canvas-${c.id}`}
				onSelect={() =>
					void Promise.all(items.map((x) => (x.take as () => Promise<MediaAsset>)()))
						.then((assets) => openCanvasWith(picks(assets.map((a) => a.id)), c.id))
						.catch((e) => toast.error((e as Error).message))
				}
			>
				{t("In the canvas")}: {t(c.title)}
			</DropdownMenuItem>
		));
	};
	const handItems = (Item: typeof DropdownMenuItem) => {
		const { items, options } = handTo();
		const handAudio = aiWindow && kind === "audio" ? props.hand : undefined;
		if (!options.length && !handAudio) return null;
		return (
			<>
				{aiWindow && handAudio && (
					<Item data-hand="lipsync-audio" onSelect={() => void handAudio()
						.then((asset) => handAudioToLipsync(asset, aiWindow))
						.catch((error) => toast.error((error as Error).message))}
					>
						{t("Use this sound in Lipsync")}
					</Item>
				)}
				{options.map((o) => (
					<Item
						key={o.action}
						data-hand={o.action}
						onSelect={() =>
							void Promise.all(items.map((x) => (x.take as () => Promise<MediaAsset>)()))
								.then((assets) => handOver(o.action, assets, [], undefined, aiWindow ?? undefined))
								.catch((e) => toast.error((e as Error).message))
						}
					>
						{t(o.label)}
					</Item>
				))}
			</>
		);
	};

	// ── 1. the preview: a sound's wave is a strip; a picture and a clip a box of one shape per kind
	const hasRealProgress = Number.isFinite(progress) && progress > 0;
	const clampedProgress = hasRealProgress ? Math.max(0, Math.min(100, progress)) : 0;
	const box = kind === "audio" ? "h-8" : kind === "video" ? "aspect-video" : "aspect-[4/3]";
	const preview = (
		<div
			className={cn(
				"relative w-full shrink-0 overflow-hidden rounded-lg border",
				state === "queued"
					? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)]"
					: state === "running"
						? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]"
						: state === "failed"
							? "border-[var(--gz-err-border)] bg-[var(--gz-err-soft)]"
							: "border-[var(--gz-divider,var(--border))] bg-[var(--gz-well,var(--muted))]",
				box,
			)}
			data-gen-preview
		>
			{done && url && kind === "audio" && <WaveStrip peaks={peaks} progress={at} playing={playing} onSeek={seek} onAdd={onAdd} className="absolute inset-0 h-full max-w-none px-1" />}
			{done && url && kind === "image" && (
				// biome-ignore lint/performance/noImgElement: a local preview served by the app
				<img src={url} alt={name} className="size-full object-contain" draggable={false} {...props.mediaAttrs} />
			)}
			{done && url && kind === "video" && (
				// biome-ignore lint/a11y/useMediaCaption: a generated clip's preview
				// biome-ignore lint/a11y/useKeyWithClickEvents: the row's Play button is the keyboard way
				<video ref={media} src={url} playsInline preload="metadata" className="size-full cursor-pointer object-contain" onClick={toggle} {...mediaEvents} {...props.mediaAttrs} />
			)}
			{done && kind === "video" && (
				<div className="bg-foreground/10 pointer-events-none absolute inset-x-0 bottom-0 h-0.5">
					<div className="bg-[var(--gz-ai)] h-full" style={{ width: `${Math.round(at * 100)}%` }} />
				</div>
			)}
			{state === "queued" && (
				<>
					<div className="bg-[var(--gz-warn-soft)] absolute inset-0 animate-[gz-breathe_1.8s_ease-in-out_infinite] motion-reduce:animate-none" data-point-wait />
					<div className="absolute inset-0 grid place-items-center">
						<span className="border-[var(--gz-warn-border)] bg-background/90 text-caution inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold shadow-xs" data-gen-status="queued">
							<span className="bg-caution size-1.5 rounded-full" aria-hidden />
							{t("Queued")}
						</span>
					</div>
				</>
			)}
			{state === "running" && (
				<>
					{hasRealProgress ? (
						<>
							<div className="bg-[var(--gz-ai-fill)]/22 absolute inset-y-0 left-0" style={{ width: `${clampedProgress}%`, transition: "width var(--gz-t3) var(--gz-ease)" }} data-point-fill />
							<div className="bg-foreground/10 pointer-events-none absolute inset-x-0 bottom-0 h-1">
								<div className="bg-[var(--gz-ai-fill)] h-full" style={{ width: `${clampedProgress}%`, transition: "width var(--gz-t3) var(--gz-ease)" }} />
							</div>
						</>
					) : (
						<>
							<div className="absolute inset-y-0 left-0 w-0" data-point-fill />
							<div className="bg-foreground/10 pointer-events-none absolute inset-x-0 bottom-0 h-1 overflow-hidden">
								<div className="gaziyav-progress-wait h-full w-1/3 rounded-full bg-[var(--gz-ai-fill)]" data-indeterminate-progress />
							</div>
						</>
					)}
					<div className="absolute inset-0 grid place-items-center">
						<span
							className="border-[var(--gz-ai-border)] bg-background/90 text-foreground inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums shadow-xs"
							data-point-percent
							data-gen-status="running"
						>
							{!hasRealProgress && <Spinner className="size-3 text-[var(--gz-ai)]" />}
							{hasRealProgress ? (clampedProgress >= 99 ? t("Finishing") : `${Math.round(clampedProgress)}%`) : t("Generating")}
						</span>
					</div>
				</>
			)}
			{state === "failed" && (
				<div className="text-destructive absolute inset-0 grid place-items-center" data-gen-status="failed">
					<span className="border-[var(--gz-err-border)] bg-background/85 grid size-9 place-items-center rounded-full border shadow-xs">
						<HugeiconsIcon icon={Alert02Icon} className="size-4.5" aria-hidden />
					</span>
				</div>
			)}
			{busy && (
				<div className="bg-muted/90 absolute inset-0 grid place-items-center backdrop-blur-[1px]">
					<Spinner className="size-4" />
				</div>
			)}
			{kind === "audio" && url && done && (
				// biome-ignore lint/a11y/useMediaCaption: a voice or a sound preview
				<audio ref={media} src={url} preload="metadata" {...mediaEvents} />
			)}
		</div>
	);

	// ── 4. the actions
	const more = (
		<DropdownMenu modal={false}>
			<Hint label={t("More")}>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						aria-label={t("More")}
						data-gen-action="more"
						onDoubleClick={(e) => e.stopPropagation()}
						className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--background))] text-muted-foreground hover:border-[var(--gz-ai-border)] hover:bg-accent hover:text-foreground focus-visible:ring-ring grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg border transition-colors outline-none focus-visible:ring-2"
					>
						<HugeiconsIcon icon={MoreHorizontalIcon} className="size-4" />
					</button>
				</DropdownMenuTrigger>
			</Hint>
			<DropdownMenuContent align="end" collisionPadding={8} className="min-w-40">
				{handItems(DropdownMenuItem)}
				{canvasRows()}
				{handTo().options.length > 0 && <DropdownMenuSeparator />}
				{onAnother && <DropdownMenuItem onSelect={onAnother} data-gen-more="another">{anotherLabel}</DropdownMenuItem>}
				{moreItems.map((m) => (
					<DropdownMenuItem key={m.label} onSelect={m.onSelect} {...m.attrs}>
						{t(m.label)}
					</DropdownMenuItem>
				))}
				{download && (
					<DropdownMenuItem asChild data-gen-more="download">
						<a href={download.url} download={download.name}>
							{t("Download")}
						</a>
					</DropdownMenuItem>
				)}
				{onRemove && (onAnother || download || moreItems.length > 0) && <DropdownMenuSeparator />}
				{onRemove && (
					<DropdownMenuItem onSelect={onRemove} data-gen-more="remove" {...props.removeAttrs}>
						{removeLabel}
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
	const addLabel = t(props.addLabel ?? "Add to timeline");
	const rowMore = (
		<DropdownMenu modal={false}>
			<Hint label={t("More")}>
				<DropdownMenuTrigger asChild>
					<button type="button" aria-label={t("More")} data-gen-action="more" onDoubleClick={(e) => e.stopPropagation()} className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring grid size-6 shrink-0 place-items-center rounded-md outline-none transition-colors focus-visible:ring-2">
						<HugeiconsIcon icon={MoreHorizontalIcon} className="size-4" />
					</button>
				</DropdownMenuTrigger>
			</Hint>
			<DropdownMenuContent align="end" collisionPadding={8} className="min-w-40">
				{handItems(DropdownMenuItem)}
				{canvasRows()}
				{onReveal && <DropdownMenuItem onSelect={onReveal} data-gen-more="reveal" {...props.revealAttrs}>{revealLabel}</DropdownMenuItem>}
				{onAnother && <DropdownMenuItem onSelect={onAnother} data-gen-more="another">{anotherLabel}</DropdownMenuItem>}
				{moreItems.map((m) => (
					<DropdownMenuItem key={m.label} onSelect={m.onSelect} {...m.attrs}>
						{t(m.label)}
					</DropdownMenuItem>
				))}
				{download && (
					<DropdownMenuItem asChild data-gen-more="download">
						<a href={download.url} download={download.name}>
							{t("Download")}
						</a>
					</DropdownMenuItem>
				)}
				{onRemove && <DropdownMenuSeparator />}
				{onRemove && (
					<DropdownMenuItem onSelect={onRemove} data-gen-more="remove" {...props.removeAttrs}>
						{removeLabel}
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
	const actions = (
		<div className="flex min-w-0 items-center gap-2" data-gen-actions>
			{kind !== "image" && (
				<RowButton label={playing ? t("Pause") : t("Play")} icon={playing ? PauseIcon : PlayIcon} onClick={toggle} disabled={!playable} attrs={{ "data-gen-action": "play", ...props.playAttrs }} />
			)}
			{state === "failed" ? (
				<div className="flex min-w-0 flex-1 items-center">{failedAction}</div>
			) : onAdd ? (
				<Hint label={t(props.addTitle ?? props.addLabel ?? "Add to timeline")}>
					<Button
						size="sm"
						className="h-7 min-w-0 flex-1 gap-1 rounded-lg px-2 text-xs font-medium"
						disabled={!done || busy}
						onClick={(e) => {
							e.stopPropagation();
							onAdd();
						}}
						onDoubleClick={(e) => e.stopPropagation()}
						data-gen-action="add"
						{...props.addAttrs}
					>
						<HugeiconsIcon icon={Add01Icon} className="size-4 shrink-0" />
						{/* the words fold away in a narrow tile (two or three tiles a row in the panel): the icon and its tooltip stay */}
						<span className="hidden truncate @[12rem]/card:inline" data-gen-label>
							{addLabel}
						</span>
					</Button>
				</Hint>
			) : (
				<span className="min-w-0 flex-1" />
			)}
			{onReveal && state !== "failed" && <RowButton label={revealLabel} icon={FolderOpenIcon} onClick={onReveal} disabled={!done || busy} attrs={{ "data-gen-action": "reveal", ...props.revealAttrs }} />}
			{onStop && (state === "queued" || state === "running") ? (
				<RowButton label={t("Stop")} icon={Cancel01Icon} onClick={onStop} attrs={{ "data-gen-action": "stop", ...props.stopAttrs }} />
			) : state === "failed" && onRemove ? (
				<RowButton label={removeLabel} icon={Cancel01Icon} onClick={onRemove} attrs={{ "data-gen-action": "remove", ...props.removeAttrs }} />
			) : (
				(onAnother || download || onRemove || moreItems.length > 0 || !!props.hand) && done && more
			)}
		</div>
	);

	// A sound is THE row of the sound library (sounds/components/sound-row-view.tsx: ▶ · name / its line · wave · + ⋯), in a
	if (kind === "audio") {
		const making = state === "queued" || state === "running";
		const sub = state === "failed" && error ? <span className="text-destructive truncate" data-point-error data-gen-error>{error}</span> : making && stage ? <span className="truncate" data-point-stage>{stage}</span> : metaLine.length ? <span className="truncate tabular-nums" data-gen-meta {...props.metaAttrs}>{metaLine.map((m, i) => (
			// biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one line, in order
			<span key={i}>{i > 0 && " · "}{m}</span>
		))}</span> : null;
		return (
			// biome-ignore lint/a11y/useKeyWithClickEvents: choosing a take for the large preview is a pointer shortcut; its ▶ plays it in place
			<div
				className={cn(
					"min-w-0 rounded-md",
					done && "gz-card-enter",
					onStage.chosen && "ring-[var(--gz-ai)] ring-2",
					className,
				)}
				data-gen-card={state}
				data-gen-kind="audio"
				data-gen-layout="row"
				aria-current={onStage.chosen ? "true" : undefined}
				data-gen-take={done && url ? url : undefined}
				onClick={choose}
				{...attrs}
			>
				<SoundRowView
					name={<span data-gen-name>{name}</span>}
					sub={sub}
					playing={playing}
					onPlay={toggle}
					playLabel={playing ? t("Pause") : t("Play")}
					playAttrs={{ "data-gen-action": "play", disabled: !playable, ...props.playAttrs }}
					peaks={peaks}
					progress={at}
					onSeek={done ? seek : undefined}
					wave={
						making ? (
							<div
								className={cn(
									"relative h-6 max-w-[45%] min-w-10 flex-1 basis-0 overflow-hidden rounded-md border",
									state === "queued"
										? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)]"
										: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]",
								)}
								data-gen-preview
							>
								{state === "queued" ? (
									<div className="bg-[var(--gz-warn-soft)] absolute inset-0 animate-[gz-breathe_1.8s_ease-in-out_infinite] motion-reduce:animate-none" data-point-wait />
								) : hasRealProgress ? (
									<div className="bg-[var(--gz-ai-fill)]/35 absolute inset-y-0 left-0" style={{ width: `${clampedProgress}%` }} data-point-fill />
								) : (
									<div className="gaziyav-progress-wait absolute inset-y-0 w-1/3 bg-[var(--gz-ai-fill)]/40" data-point-fill data-indeterminate-progress />
								)}
							</div>
						) : undefined
					}
					onAdd={done ? onAdd : undefined}
					draggable={done && !!dragData}
					onDragStart={(e) => {
						if (!done || !dragData) return;
						editor.timeline.dragSource.begin({ dataTransfer: e.dataTransfer, dragData });
					}}
					onDragEnd={() => dragData && editor.timeline.dragSource.end()}
					title={name}
					actions={
						<div className="flex shrink-0 items-center gap-1" data-gen-actions>
							{done && onAdd && <SoundRowAdd label={addLabel} onAdd={onAdd} attrs={{ "data-gen-action": "add", ...props.addAttrs }} icon={<HugeiconsIcon icon={Add01Icon} className="size-3" strokeWidth={3} />} />}
							{making && onStop ? (
								<RowButton label={t("Stop")} icon={Cancel01Icon} onClick={onStop} attrs={{ "data-gen-action": "stop", ...props.stopAttrs }} />
							) : state === "failed" && onRemove ? (
								<RowButton label={removeLabel} icon={Cancel01Icon} onClick={onRemove} attrs={{ "data-gen-action": "remove", ...props.removeAttrs }} />
							) : (
								done && rowMore
							)}
						</div>
					}
				/>
				{kind === "audio" && url && done && (
					// biome-ignore lint/a11y/useMediaCaption: a voice or a sound preview
					<audio ref={media} src={url} preload="metadata" {...mediaEvents} />
				)}
				{extra}
			</div>
		);
	}

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a drag to the timeline and a double-click are pointer shortcuts of «Add to timeline»
		<div
			className={cn(
				"@container/card bg-card/95 flex min-w-0 flex-col gap-2 rounded-xl border p-2 @[14rem]/card:p-2.5 shadow-2xs transition-[border-color,box-shadow,background-color] motion-reduce:transition-none",
				done && "gz-card-enter",
				state === "failed"
					? "border-[var(--gz-err-border)]"
					: state === "running"
						? "border-[var(--gz-ai-border)]"
						: state === "queued"
							? "border-[var(--gz-warn-border)]"
							: "border-[var(--gz-panel-edge,var(--border))] hover:border-[var(--gz-ai-border)]",
				done && dragData && "cursor-grab active:cursor-grabbing",
				(onStage.chosen || onStage.selected) && "border-[var(--gz-ai)] ring-[var(--gz-ai-border)] ring-2 shadow-xs",
				className,
			)}
			data-gen-selected={onStage.selected ? "" : undefined}
			aria-current={onStage.chosen ? "true" : undefined}
			data-gen-take={done && url ? url : undefined}
			onClick={choose}
			data-gen-card={state}
			data-gen-kind={kind}
			draggable={done && !!dragData}
			onDragStart={(e) => {
				if (!done || !dragData) return;
				editor.timeline.dragSource.begin({ dataTransfer: e.dataTransfer, dragData });
			}}
			onDragEnd={() => dragData && editor.timeline.dragSource.end()}
			onDoubleClick={() => done && onAdd?.()}
			{...attrs}
		>
			{preview}
			<div className="flex min-w-0 flex-col gap-0.5">
				<Hint label={name}>
					<span className="block truncate text-xs leading-4 font-medium" data-gen-name data-no-translate>
						{name}
					</span>
				</Hint>
				{state === "failed" && error ? (
					<span className="text-destructive line-clamp-2 text-[11px] leading-4" data-point-error data-gen-error>
						{error}
					</span>
				) : (state === "queued" || state === "running") && stage ? (
					<span className="text-muted-foreground block truncate text-[11px] leading-4" data-point-stage data-gen-meta>
						{stage}
					</span>
				) : metaLine.length ? (
					<span className="text-muted-foreground block truncate text-[11px] leading-4 tabular-nums" data-gen-meta {...props.metaAttrs}>
						{metaLine.map((m, i) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one line, in order
							<span key={i}>
								{i > 0 && " · "}
								{m}
							</span>
						))}
					</span>
				) : null}
				{extra}
			</div>
			{actions}
		</div>
	);
}

/**
 * A list of results, by the room it has (the owner, 28.11): in the left panel pictures and clips are equal tiles two or
 * three a row (one only where two no longer fit), sounds a full-width list; in a tool's large window every kind is a
 * grid of larger tiles, columns from a minimum tile width — never a squeezed tile.
 */
export function GenList({ kind, children, className, attrs }: { kind: GenKind; children: ReactNode; className?: string; attrs?: Attrs }) {
	const grid =
		kind === "audio"
			? "grid-cols-1 @[40rem]/genlist:grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))]"
			: kind === "video"
				? // a clip's tile carries ▶ too: its smallest width keeps «Add to timeline» ≥ 40 px
					"grid-cols-[repeat(auto-fill,minmax(min(100%,10.5rem),1fr))] @[40rem]/genlist:grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))]"
				: "grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] @[40rem]/genlist:grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))]";
	return (
		<div className="@container/genlist">
			<div className={cn("grid gap-2", grid, className)} data-gen-list={kind} {...attrs}>
				{children}
			</div>
		</div>
	);
}
