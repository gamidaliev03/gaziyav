"use client";

// The grading window's tools on the player, while the window is open on a node:
// - the picker (qualifier or hue curves): a click or a drag on the picture picks the colours the node gets
//   (sampler.ts); for the qualifier ⇧ adds them to the ranges and ⌥ takes them out; Esc or the picker's button ends it;
// - the selected window's handles while the Windows palette shows — the mask definitions' own handles and drag maths
//   (src/masks), driven by the node's `windows` instead of the clip's masks; a new Pen is drawn click by click and
//   closes on its first point.
// Every change is the node's own edit: live while dragged, one ⌘Z when let go.
import { FeatherIcon, RotateClockwiseIcon } from "@hugeicons/core-free-icons";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { getElementLocalTime } from "@/animation";
import { cropAtTime } from "@/complete/crop-params";
import { t } from "@/i18n";
import { trackClip } from "@/motion/client";
import { isTrackLocked } from "@/timeline/track-lock";
import { resolveTarget, tracksNow } from "@/effects/components/adjustment-view";
import { useEditor } from "@/editor/use-editor";
import { getMaskDefinition } from "@/masks";
import { appendPointToFreeformPathMask } from "@/masks/freeform/definition";
import { maskHandleIdKey, type MaskHandleId } from "@/masks/types";
import { PEN_CURSOR } from "@/preview/components/cursors";
import {
	BoundingBoxOutline,
	CanvasPathOutline,
	CircleHandle,
	CornerHandle,
	EdgeHandle,
	IconHandle,
	LineOverlay,
	ShapeOutline,
} from "@/preview/components/handle-primitives";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { type ElementBounds, getVisibleElementsWithBounds } from "@/preview/element-bounds";
import type { SceneTracks } from "@/timeline";
import { activeGradeRow, findElement, type GradeTarget, nodeEdit, nodeParams } from "../edit";
import { useGrading } from "../store";
import { oklchOf, CHROMA_FULL } from "./hue";
import { formatDeltaPoints, parseDeltaPoints, pointsAroundHue } from "./hue-spline";
import { PERIODIC_CURVES, qualifierFromSamples, qualifierOn, WINDOWS_KEY } from "./params";
import { meanOf, sampleNodeInput } from "./sampler";
import { formatWindows, type GradeWindow, parseWindows } from "./windows";
import { useSecondaries } from "./view";
import { COLOR_MASK_TRACK_KEY, colorMaskJob, trackedRect, type MaskRect } from "./tracked-mask";

/**
 * happens in the workspace (it covers the player), so only the viewer's copy draws (`inWorkspace`).
 */
export function GradePlayerOverlay({ inWorkspace = false }: { inWorkspace?: boolean }) {
	const open = useGrading((s) => s.open);
	const row = useGrading((s) => s.row);
	const pick = useSecondaries((s) => s.pick);
	const windowsShown = useSecondaries((s) => s.windowsShown);
	const target = useEditor(() => (open ? resolveTarget() : null), ["selection", "timeline", "scenes"]);
	const nodeId = target ? activeGradeRow(target, row) : "colour";
	useEffect(() => {
		if (!pick) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") useSecondaries.getState().setPick(null);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [pick]);
	if (!inWorkspace || !open || !target || nodeId === "colour") return null;
	return (
		<div className="pointer-events-none absolute inset-0 overflow-hidden" data-grade-player-overlay>
			{windowsShown && !pick && <WindowHandles target={target} nodeId={nodeId} />}
			{pick && <Picker key={`${target.element.id}:${nodeId}:${pick}`} target={target} nodeId={nodeId} mode={pick} />}
		</div>
	);
}

/** A full cover of the picture that turns a click or a drag into picked colours. */
function Picker({ target, nodeId, mode }: { target: GradeTarget; nodeId: string; mode: "qualifier" | "hue" | "track" }) {
	const viewport = usePreviewViewport();
	const editor = useEditor();
	const bounds = useTargetBounds(target);
	const canvasSize = useEditor((e) => e.project.getActive().settings.canvasSize);
	const start = useRef<{ x: number; y: number } | null>(null);
	const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
	const busy = useRef(false);
	const at = (event: React.PointerEvent) => {
		const pos = viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY });
		return pos ? { x: Math.min(1, Math.max(0, pos.x / canvasSize.width)), y: Math.min(1, Math.max(0, pos.y / canvasSize.height)) } : null;
	};
	const finish = async (end: { x: number; y: number }, shift: boolean, alt: boolean) => {
		const s = start.current;
		start.current = null;
		setBox(null);
		if (!s || busy.current) return;
		if (mode === "track") {
			const clip = findElement(tracksNow(), target);
			if (!clip || clip.type !== "video" || !bounds) {
				toast.info(t("Move the playhead over the clip"));
				return;
			}
			const asset = editor.media.getAssets().find((media) => media.id === clip.mediaId);
			const localTime = getElementLocalTime({ timelineTime: editor.playback.getCurrentTime(), elementStartTime: clip.startTime, elementDuration: clip.duration });
			const crop = cropAtTime({ params: clip.params, animations: clip.animations, localTime });
			const point = (p: { x: number; y: number }) => ({ x: p.x * canvasSize.width, y: p.y * canvasSize.height });
			const rect = trackedRect(point(s), point(end), bounds, crop, { width: asset?.width ?? canvasSize.width, height: asset?.height ?? canvasSize.height });
			if (!rect) {
				toast.info(t("Drag a larger box around the subject."));
				return;
			}
			useSecondaries.getState().setPick(null);
			void trackColorMask(editor, target, nodeId, rect);
			return;
		}
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		busy.current = true;
		try {
			const samples = await sampleNodeInput(target, nodeId, { x0: s.x, y0: s.y, x1: end.x, y1: end.y });
			if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId || !findElement(tracksNow(), target)) return;
			const params = nodeParams(target, nodeId);
			if (!samples || samples.length === 0 || !params) return;
			const edit = nodeEdit(target, nodeId, { current: null });
			if (mode === "qualifier") {
				edit.apply(qualifierFromSamples(samples, params, alt ? "remove" : shift ? "add" : "set"));
				return;
			}
			const key = useSecondaries.getState().hueKey;
			const { L, C, h } = oklchOf(meanOf(samples));
			const x = PERIODIC_CURVES.has(key) ? h : key === "lumSat" ? Math.min(1, Math.max(0, L)) : Math.min(1, C / CHROMA_FULL);
			edit.apply({ [key]: formatDeltaPoints(pointsAroundHue(parseDeltaPoints(params[key]), key, x, PERIODIC_CURVES.has(key) ? 0.07 : 0.1)) });
			useSecondaries.getState().setPick(null);
		} finally {
			busy.current = false;
		}
	};
	const toOverlay = (x: number, y: number) => viewport.canvasToOverlay({ canvasX: x * canvasSize.width, canvasY: y * canvasSize.height });
	const a = box ? toOverlay(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1)) : null;
	const b = box ? toOverlay(Math.max(box.x0, box.x1), Math.max(box.y0, box.y1)) : null;
	return (
		<div
			className="pointer-events-auto absolute inset-0 cursor-crosshair"
			data-grade-picker={mode}
			onPointerDown={(event) => {
				if (event.button !== 0) return;
				const p = at(event);
				if (!p) return;
				event.stopPropagation();
				if (editor.playback.getIsPlaying()) editor.playback.pause();
				event.currentTarget.setPointerCapture(event.pointerId);
				start.current = p;
			}}
			onPointerMove={(event) => {
				const s = start.current;
				const p = s && at(event);
				if (s && p) setBox({ x0: s.x, y0: s.y, x1: p.x, y1: p.y });
			}}
			onPointerUp={(event) => {
				const p = at(event) ?? start.current;
				if (p) void finish(p, event.shiftKey, event.altKey);
			}}
			onPointerCancel={() => {
				start.current = null;
				setBox(null);
			}}
		>
			{a && b && <div className="absolute border border-white/90 shadow-[0_0_0_.5px_rgba(0,0,0,.6)]" style={{ left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y }} />}
		</div>
	);
}

async function trackColorMask(editor: EditorCore, target: GradeTarget, nodeId: string, rect: MaskRect) {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	const clip = findElement(tracksNow(), target);
	const params = nodeParams(target, nodeId);
	if (!projectId || !sceneId || !clip || clip.type !== "video" || !params || !qualifierOn(params)) return;
	const mediaId = clip.mediaId;
	try {
		const tracker = await trackClip({ elementId: clip.id, kind: "object", rect, add: false, quiet: true, jobKey: colorMaskJob(clip.id, nodeId), title: t("Track Color Mask") });
		if (!tracker) return;
		if (tracker.samples.length < 2) throw new Error(t("The subject could not be tracked. Draw the box around a clear detail."));
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return;
		const now = nodeParams(target, nodeId);
		if (!now || !qualifierOn(now) || now[COLOR_MASK_TRACK_KEY] !== params[COLOR_MASK_TRACK_KEY] || isTrackLocked(editor.timeline.getTrackById({ trackId: target.trackId }))) return;
		nodeEdit(target, nodeId, { current: null }).apply({ [COLOR_MASK_TRACK_KEY]: JSON.stringify({ mediaId, tracker }) });
	} catch (error) {
		toast.error(t((error as Error).message));
	}
}

/** Where the target sits on the canvas (a clip's box; an adjustment layer is the whole canvas). */
function useTargetBounds(target: GradeTarget): ElementBounds | null {
	const tracks = useEditor((e) => e.timeline.getPreviewTracks() ?? e.scenes.getActiveScene().tracks);
	const currentTime = useEditor((e) => e.playback.getCurrentTime());
	const mediaAssets = useEditor((e) => e.media.getAssets());
	const canvasSize = useEditor((e) => e.project.getActive().settings.canvasSize);
	if (target.kind === "layer") return { cx: canvasSize.width / 2, cy: canvasSize.height / 2, width: canvasSize.width, height: canvasSize.height, rotation: 0 };
	const entry = getVisibleElementsWithBounds({ tracks: tracks as SceneTracks, currentTime, canvasSize, mediaAssets }).find((x) => x.elementId === target.element.id);
	return entry?.bounds ?? null;
}

function WindowHandles({ target, nodeId }: { target: GradeTarget; nodeId: string }) {
	const viewport = usePreviewViewport();
	const windowId = useSecondaries((s) => s.windowId);
	const canvasSize = useEditor((e) => e.project.getActive().settings.canvasSize);
	const params = useEditor(() => nodeParams(target, nodeId), ["timeline", "scenes"]);
	const bounds = useTargetBounds(target);
	const before = useRef<SceneTracks | null>(null);
	const drag = useRef<{ handleId: MaskHandleId; x: number; y: number; startParams: GradeWindow["params"]; list: GradeWindow[] } | null>(null);
	const list = params ? parseWindows(params) : [];
	const win = list.find((w) => w.id === windowId) ?? null;
	if (!params || !bounds || !win) return null;
	const edit = nodeEdit(target, nodeId, before);
	const def = getMaskDefinition(win.type);
	const { x: scaleX, y: scaleY } = viewport.getDisplayScale();
	const { handles, overlays } = def.interaction.getInteraction({ params: win.params as never, bounds, displayScale: (scaleX + scaleY) / 2, scaleX, scaleY });
	const toOverlay = (x: number, y: number) => viewport.canvasToOverlay({ canvasX: x, canvasY: y });
	const origin = toOverlay(0, 0);
	const withParams = (base: GradeWindow[], next: GradeWindow["params"]) => formatWindows(base.map((w) => (w.id === win.id ? ({ ...w, params: next } as GradeWindow) : w)));
	const creatingPen = win.type === "freeform" && (!win.params.closed || win.params.path.length === 0);

	const down = (event: React.PointerEvent, handleId: MaskHandleId) => {
		if (event.button !== 0) return;
		event.stopPropagation();
		if (creatingPen) {
			// the first point closes the pen (three points at least)
			if (win.type === "freeform" && handleId.kind === "anchor" && win.params.path.length >= 3 && handleId.pointId === win.params.path[0]?.id) {
				edit.apply({ [WINDOWS_KEY]: withParams(list, { ...win.params, closed: true }) });
			}
			return;
		}
		const pos = viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY });
		if (!pos) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		drag.current = { handleId, x: pos.x, y: pos.y, startParams: { ...win.params } as GradeWindow["params"], list };
		edit.start();
	};
	const move = (event: React.PointerEvent) => {
		const d = drag.current;
		if (!d) return;
		const pos = viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY });
		if (!pos) return;
		const patch = def.computeParamUpdate({
			handleId: d.handleId,
			startParams: d.startParams as never,
			deltaX: pos.x - d.x,
			deltaY: pos.y - d.y,
			startCanvasX: d.x,
			startCanvasY: d.y,
			bounds,
			canvasSize,
		});
		edit.preview({ [WINDOWS_KEY]: withParams(d.list, { ...d.startParams, ...patch } as GradeWindow["params"]) });
	};
	const up = () => {
		if (!drag.current) return;
		drag.current = null;
		edit.end();
	};
	const on = (handleId: MaskHandleId) => ({ onPointerDown: (event: React.PointerEvent) => down(event, handleId), onPointerMove: move, onPointerUp: up });

	return (
		<>
			{creatingPen && (
				<div
					className="pointer-events-auto absolute inset-0"
					style={{ cursor: PEN_CURSOR }}
					data-grade-pen
					onPointerDown={(event) => {
						if (event.button !== 0 || win.type !== "freeform") return;
						const pos = viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY });
						if (!pos) return;
						event.stopPropagation();
						const current = parseWindows(nodeParams(target, nodeId) ?? {});
						const fresh = current.find((w) => w.id === win.id);
						if (!fresh || fresh.type !== "freeform") return;
						edit.apply({ [WINDOWS_KEY]: withParams(current, appendPointToFreeformPathMask({ params: fresh.params, canvasPoint: pos, bounds })) });
					}}
				/>
			)}
			{overlays.map((overlay) => {
				const handlers = overlay.handleId ? on(overlay.handleId) : {};
				if (overlay.type === "line") {
					return <LineOverlay key={overlay.id} cursor={overlay.cursor} start={toOverlay(overlay.start.x, overlay.start.y)} end={toOverlay(overlay.end.x, overlay.end.y)} {...handlers} />;
				}
				if (overlay.type === "rect") {
					return (
						<BoundingBoxOutline
							key={overlay.id}
							center={toOverlay(overlay.center.x, overlay.center.y)}
							outlineWidth={overlay.width * scaleX}
							outlineHeight={overlay.height * scaleY}
							rotation={overlay.rotation}
							cursor={overlay.cursor}
							dashed={overlay.dashed}
							{...handlers}
						/>
					);
				}
				if (overlay.type === "shape") {
					return (
						<ShapeOutline
							key={overlay.id}
							center={toOverlay(overlay.center.x, overlay.center.y)}
							outlineWidth={overlay.width * scaleX}
							outlineHeight={overlay.height * scaleY}
							rotation={overlay.rotation}
							pathData={overlay.pathData}
							cursor={overlay.cursor}
							{...handlers}
						/>
					);
				}
				const canvasSpace = overlay.coordinateSpace === "canvas";
				return (
					<CanvasPathOutline
						key={overlay.id}
						pathData={overlay.pathData}
						translateX={canvasSpace ? origin.x : 0}
						translateY={canvasSpace ? origin.y : 0}
						scaleX={canvasSpace ? scaleX : 1}
						scaleY={canvasSpace ? scaleY : 1}
						cursor={overlay.cursor}
						strokeWidth={overlay.strokeWidth}
						strokeOpacity={overlay.strokeOpacity}
						{...handlers}
					/>
				);
			})}
			{handles.map((handle) => {
				const screen = toOverlay(handle.x, handle.y);
				const key = maskHandleIdKey({ id: handle.id });
				const handlers = { onPointerDown: (event: React.PointerEvent) => down(event, handle.id), onPointerMove: move, onPointerUp: up };
				if (handle.kind === "icon") return <IconHandle key={key} icon={handle.icon === "feather" ? FeatherIcon : RotateClockwiseIcon} screen={screen} {...handlers} />;
				if (handle.kind === "edge") return <EdgeHandle key={key} edge={handle.edgeAxis === "vertical" ? "bottom" : "right"} screen={screen} rotation={handle.rotation ?? 0} {...handlers} />;
				if (handle.kind === "point") return <CircleHandle key={key} screen={screen} size={7} {...handlers} />;
				return <CornerHandle key={key} cursor={handle.kind === "corner" ? undefined : handle.cursor} screen={screen} {...handlers} />;
			})}
		</>
	);
}

