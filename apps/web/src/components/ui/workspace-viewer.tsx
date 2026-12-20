"use client";

// large, inside a workspace window (grading, mixer). The compositor draws into ONE canvas of the page (the player's);
// right after each of its frames (services/renderer/canvas-renderer.ts onCompositorFrame, the scopes' tap) the viewer
// copies it into its own canvas, sized to the viewer in device pixels. Nothing is drawn twice and the export never
// passes here. Frames drawn aside — a still or an «Original» rendered for comparing — are not the player's picture and
// are left out (drawAside). A paused player draws once more when the viewer appears or changes size.
// Under it the transport: frame back, play / pause, frame forward, the timecode, the name of what is under the
// playhead, and the timeline's position as a bar that seeks.
import { ArrowLeft01Icon, ArrowRight01Icon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invokeAction } from "@/actions";
import { WsHint, WsIconButton } from "@/components/ui/workspace-window";
import { useEditor } from "@/editor/use-editor";
import { formatFrameTimecode } from "@/fps/timecode";
import { useT } from "@/i18n";
import { onCompositorFrame, requestCompositorRedraw } from "@/services/renderer/canvas-renderer";
import { PreviewViewportProvider, usePreviewViewportState } from "@/preview/components/preview-viewport";
import { cn } from "@/utils/ui";

/** The viewer's surround: a neutral grey in every look (the picture is judged against it, never against a tint). */
export const VIEWER_SURROUND = "#161617";

let aside = 0;
/** A render that is not the player's picture is running (the second display's picture skips it too: src/displays). */
export const drawingAside = () => aside > 0;
/** Runs a render that is not the player's picture (a still, a reference frame): the viewers do not copy its frames. */
export async function drawAside<T>(run: () => Promise<T>): Promise<T> {
	aside++;
	try {
		return await run();
	} finally {
		aside--;
	}
}

export interface Box {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** The largest box of `aspect` (w / h) centred in w × h. */
export function fitBox(w: number, h: number, aspect: number): Box {
	if (w <= 0 || h <= 0 || !(aspect > 0)) return { left: 0, top: 0, width: 0, height: 0 };
	let width = w;
	let height = w / aspect;
	if (height > h) {
		height = h;
		width = h * aspect;
	}
	return { left: Math.round((w - width) / 2), top: Math.round((h - height) / 2), width: Math.round(width), height: Math.round(height) };
}

/** An element's inner size, followed; the element may come and go (a callback ref). */
function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, (el: T | null) => void, { w: number; h: number }] {
	const ref = useRef<T | null>(null);
	const [el, setEl] = useState<T | null>(null);
	const [size, setSize] = useState({ w: 0, h: 0 });
	useLayoutEffect(() => {
		if (!el) return;
		const read = () => setSize((old) => (old.w === el.clientWidth && old.h === el.clientHeight ? old : { w: el.clientWidth, h: el.clientHeight }));
		read();
		const observer = new ResizeObserver(read);
		observer.observe(el);
		return () => observer.disconnect();
	}, [el]);
	const set = (node: T | null) => {
		ref.current = node;
		setEl(node);
	};
	return [ref, set, size];
}

/** The player's picture copied into a canvas of `box`'s size (device pixels, at most the project's). */
function MirrorCanvas({ box, projectW }: { box: Box; projectW: number }) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const [frames, setFrames] = useState(0);
	const counted = useRef(0);
	const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
	const scale = Math.min(dpr, projectW > 0 && box.width > 0 ? projectW / box.width : dpr);
	const pw = Math.max(1, Math.round(box.width * Math.max(1, scale)));
	const ph = Math.max(1, Math.round(box.height * Math.max(1, scale)));

	useEffect(() => {
		const untap = onCompositorFrame((frame) => {
			if (frame.exporting || aside > 0) return;
			const el = canvas.current;
			const ctx = el?.getContext("2d");
			if (!el || !ctx) return;
			ctx.imageSmoothingQuality = "high";
			ctx.drawImage(frame.canvas, 0, 0, el.width, el.height);
			counted.current++;
		});
		// the counter shown to tests, a few times a second (not a React render per frame)
		const timer = setInterval(() => setFrames(counted.current), 250);
		requestCompositorRedraw();
		return () => {
			untap();
			clearInterval(timer);
		};
	}, []);
	// a canvas given a new size is blank until the next frame: a paused player draws it now
	// biome-ignore lint/correctness/useExhaustiveDependencies: the size is what changes the canvas
	useEffect(() => {
		requestCompositorRedraw();
	}, [pw, ph]);

	return (
		<canvas
			ref={canvas}
			width={pw}
			height={ph}
			data-ws-viewer-canvas=""
			data-ws-viewer-frames={frames}
			className="absolute inset-0 block size-full"
		/>
	);
}

export interface WorkspaceViewerProps {
	/** Laid over the picture, inside its exact rectangle (a wipe line, a reference picture). */
	overlay?: (box: Box) => ReactNode;
	/**
	 * Tools on the picture that speak the player's coordinates (the grading pickers and window handles): drawn over the
	 * viewer's picture area inside the preview's own viewport maths (preview-viewport.tsx), as on the player.
	 */
	interaction?: ReactNode;
	/** Side by side: this picture on the left, the player's on the right — each in a half, each whole. */
	beside?: ReactNode;
	/** What the viewer is called in data attributes (`data-ws-viewer`). */
	name: string;
	className?: string;
}

/** The picture of the frame under the playhead, as large as the room allows at the project's aspect. */
export function WorkspaceViewer({ overlay, interaction, beside, name, className }: WorkspaceViewerProps) {
	const canvasSize = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null, ["project"]);
	const [ref, setRef, size] = useSize<HTMLDivElement>();
	const cw = canvasSize?.width ?? 1920;
	const ch = canvasSize?.height ?? 1080;
	const viewport = usePreviewViewportState({ canvasWidth: cw, canvasHeight: ch, viewportWidth: size.w, viewportHeight: size.h, viewportRef: ref });
	// the picture where the player's maths puts it (fitted with its inset, never zoomed here)
	const frame: Box = { left: Math.round(viewport.sceneLeft), top: Math.round(viewport.sceneTop), width: Math.round(viewport.sceneWidth), height: Math.round(viewport.sceneHeight) };
	const [, setBeside, besideSize] = useSize<HTMLDivElement>();
	const left = fitBox(Math.max(0, besideSize.w - 16), Math.max(0, besideSize.h - 16), cw / ch);
	return (
		<div className={cn("flex min-h-0 min-w-0 flex-1 overflow-hidden", className)} style={{ background: VIEWER_SURROUND }} data-ws-viewer={name} data-ws-viewer-split={beside ? "1" : "0"}>
			{beside && (
				<div ref={setBeside} className="relative min-h-0 min-w-0 flex-1">
					{left.width > 0 && (
						<div className="absolute overflow-hidden" style={{ ...left, left: left.left + 8, top: left.top + 8 }} data-ws-viewer-beside="">
							{beside}
						</div>
					)}
				</div>
			)}
			<div ref={setRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden" data-ws-viewer-area="">
				{frame.width > 0 && (
					<div className="absolute overflow-hidden" style={frame} data-ws-viewer-frame="">
						<MirrorCanvas box={frame} projectW={cw} />
						{overlay?.({ left: 0, top: 0, width: frame.width, height: frame.height })}
					</div>
				)}
				{interaction && size.w > 0 && (
					<PreviewViewportProvider value={viewport}>
						<div className="pointer-events-none absolute inset-0">{interaction}</div>
					</PreviewViewportProvider>
				)}
			</div>
		</div>
	);
}

/** The playhead's time, followed while it plays and when it is moved. */
export function usePlayheadTime(): number {
	const editor = useEditor();
	const [time, setTime] = useState(() => editor.playback.getCurrentTime());
	useEffect(() => {
		const a = editor.playback.onUpdate(setTime);
		const b = editor.playback.onSeek(setTime);
		return () => {
			a();
			b();
		};
	}, [editor.playback]);
	return time;
}

/**
 * The transport under a workspace viewer: ‹ frame, ▶ / ⏸, frame ›, the timecode over the total, the name of what is
 * under the playhead (cut with «…» when long, whole in its tooltip), and the position bar of the whole timeline.
 */
export function WorkspaceTransport({ name, extra }: { name?: string | null; extra?: ReactNode }) {
	const t = useT();
	const editor = useEditor();
	const playing = useEditor((e) => e.playback.getIsPlaying(), ["playback"]);
	const total = useEditor((e) => e.timeline.getTotalDuration(), ["timeline", "scenes"]);
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps ?? null, ["project"]);
	const time = usePlayheadTime();
	const bar = useRef<HTMLDivElement>(null);
	const resumeAfterScrub = useRef(false);
	const seekAt = (clientX: number) => {
		const r = bar.current?.getBoundingClientRect();
		if (!r || r.width <= 0 || total <= 0) return;
		const at = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
		editor.playback.seek({ time: Math.round(at * total) as never });
	};
	const endScrub = () => {
		editor.playback.setScrubbing({ isScrubbing: false });
		if (resumeAfterScrub.current) {
			resumeAfterScrub.current = false;
			editor.playback.play();
		}
	};
	const share = total > 0 ? Math.min(1, Math.max(0, Number(time) / Number(total))) : 0;
	return (
		<div className="flex shrink-0 flex-col border-t" data-ws-transport="">
			{/* the timeline's position: 24 px to take, a 3 px line drawn */}
			{/* biome-ignore lint/a11y/useSemanticElements: a scrubber of the whole timeline, moved by the pointer */}
			<div
				ref={bar}
				role="slider"
				tabIndex={-1}
				aria-label={t("Timeline position")}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(share * 100)}
				data-ws-position=""
				data-ws-position-at={share.toFixed(4)}
				className="group relative mx-3 h-6 shrink-0 cursor-pointer touch-none"
				onPointerDown={(event) => {
					if (event.button !== 0) return;
					event.currentTarget.setPointerCapture(event.pointerId);
					resumeAfterScrub.current = editor.playback.getIsPlaying();
					if (resumeAfterScrub.current) editor.playback.pause();
					editor.playback.setScrubbing({ isScrubbing: true });
					seekAt(event.clientX);
				}}
				onPointerMove={(event) => {
					if (event.currentTarget.hasPointerCapture(event.pointerId)) seekAt(event.clientX);
				}}
				onPointerUp={endScrub}
				onPointerCancel={endScrub}
				onLostPointerCapture={endScrub}
			>
				<div className="bg-foreground/15 absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full" />
				<div className="bg-primary absolute top-1/2 left-0 h-[3px] -translate-y-1/2 rounded-full" style={{ width: `${share * 100}%` }} />
				<div className="bg-foreground absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full shadow" style={{ left: `${share * 100}%` }} />
			</div>
			{/* (a narrow viewer drops «/ total» first: the timecode, the keys and the modes stay whole) */}
			<div className="@container/wst flex h-10 shrink-0 items-center gap-2 px-2">
				<WsIconButton icon={ArrowLeft01Icon} label={t("Previous frame")} shortcut="←" onClick={() => invokeAction("frame-step-backward", undefined, "mouseclick")} data-ws-step="back" />
				<WsIconButton icon={playing ? PauseIcon : PlayIcon} label={playing ? t("Pause") : t("Play")} shortcut="Space" onClick={() => invokeAction("toggle-play", undefined, "mouseclick")} data-ws-play={playing ? "playing" : "paused"} />
				<WsIconButton icon={ArrowRight01Icon} label={t("Next frame")} shortcut="→" onClick={() => invokeAction("frame-step-forward", undefined, "mouseclick")} data-ws-step="forward" />
				<span className="shrink-0 pl-1 font-mono text-[12px] tabular-nums" data-ws-timecode="">
					{fps ? formatFrameTimecode({ time: time as never, fps }) : "--:--:--:--"}
				</span>
				<span className="text-muted-foreground shrink-0 font-mono text-[12px] tabular-nums @max-[44rem]/wst:hidden">/ {fps ? formatFrameTimecode({ time: total as never, fps }) : "--"}</span>
				{name ? (
					<WsHint label={name}>
						<span className="text-muted-foreground min-w-0 flex-1 truncate pl-2 text-[12px]" data-ws-clip-name="" data-ws-truncate="" data-no-translate>
							{name}
						</span>
					</WsHint>
				) : (
					<span className="min-w-0 flex-1" />
				)}
				{extra}
			</div>
		</div>
	);
}
