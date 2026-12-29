"use client";

/**
 * The keyframe lanes of an open clip (its disclosure ◆ pressed): one lane per animated parameter under the clip's own
 * row, its keys as small ◆ on the clip's time, the value curve between them on a numeric lane (Bezier handles on the
 * selected keys), and a «+» row to add a lane for another parameter. Gestures (timeline/keyframes/drag.ts):
 * press a ◆ selects it (⇧ / ⌘ add or take away), drag moves it in time (frames, the playhead; ⇧ freely) or, on a
 * numeric lane, up and down in value; ⌥-drag copies; double-click puts the playhead on it; ⌥-click on a lane adds a key
 * there with the value the curve has; a drag over an empty lane selects the keys in its box. Every change is one ⌘Z.
 */
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { getElementKeyframes } from "@/animation";
import type { AnimationPath, ElementKeyframe, SelectedKeyframeRef } from "@/animation/types";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { EditorCore } from "@/core";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { useKeyframeSelection } from "@/timeline/hooks/element/use-keyframe-selection";
import { getTimelinePixelsPerSecond } from "@/timeline/pixel-utils";
import type { TimelineElement } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { handleOf } from "./edit";
import { addKeyAt, selectForPress, startHandleDrag, startKeyDrag } from "./drag";
import {
	curvePath,
	DIAMOND_HIT_PX,
	HANDLE_DOT_PX,
	HANDLE_HIT_PX,
	LANE_HEIGHT_PX,
	type LaneScale,
	laneScaleFor,
	scalarChannelOf,
	valueToY,
} from "./geometry";
import { addableLanes } from "./labels";
import { useKeyframeLanesStore } from "./lanes-store";

/** The clip box is inset by the selection ring (timeline-element ELEMENT_RING_WIDTH_PX): time 0 lies this far left of it. */
export const LANE_RING_PX = 1.5;

export interface LaneRow {
	propertyPath: AnimationPath;
	label: string;
}

/** The scales a running drag froze (a fitted lane must not rescale under the pointer while its keys move). */
const frozenScales = new Map<string, LaneScale | null>();

const sameKey = (a: SelectedKeyframeRef, b: SelectedKeyframeRef) =>
	a.elementId === b.elementId && a.propertyPath === b.propertyPath && a.keyframeId === b.keyframeId;

function committed(trackId: string, elementId: string): TimelineElement | null {
	return EditorCore.getInstance().timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] })[0]?.element ?? null;
}

function selectClip(trackId: string, elementId: string): void {
	const ed = EditorCore.getInstance();
	if (!ed.selection.getSelectedElements().some((ref) => ref.elementId === elementId)) {
		ed.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
	}
}

interface Lane extends LaneRow {
	scale: LaneScale | null;
	path: string;
	keys: ElementKeyframe[];
}

export const KeyframeLanes = memo(function KeyframeLanes({
	element,
	trackId,
	zoomLevel,
	rows,
	width,
}: {
	/** The clip as drawn (with a running preview). */
	element: TimelineElement;
	trackId: string;
	zoomLevel: number;
	rows: LaneRow[];
	/** The clip box's width, px. */
	width: number;
}) {
	const pps = getTimelinePixelsPerSecond({ zoomLevel });
	const toX = (ticks: number) => (ticks / TICKS_PER_SECOND) * pps - LANE_RING_PX;
	const { isKeyframeSelected } = useKeyframeSelection();
	const containerRef = useRef<HTMLDivElement>(null);
	const marqueeCleanupRef = useRef<(() => void) | null>(null);
	const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
	const [, setDragging] = useState(0);

	useEffect(
		() => () => {
			marqueeCleanupRef.current?.();
		},
		[],
	);

	const lanes: Lane[] = useMemo(() => {
		const keyframes = getElementKeyframes({ animations: element.animations });
		return rows.map((row) => {
			const channel = scalarChannelOf(element.animations, row.propertyPath);
			const frozen = frozenScales.get(`${element.id}:${row.propertyPath}`);
			const declared = resolveAnimationTarget({ element, path: row.propertyPath })?.numericRanges?.value;
			const scale = frozen !== undefined ? frozen : laneScaleFor({ path: row.propertyPath, channel, declared });
			const keys = keyframes.filter((key) => key.propertyPath === row.propertyPath);
			const path = channel && scale ? curvePath({ channel, scale, duration: element.duration, toX }) : "";
			return { ...row, scale: channel || row.propertyPath === "volume" ? scale : null, path, keys };
		});
		// toX follows pps
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [rows, element, pps]);

	const scaleOf = (path: AnimationPath) => lanes.find((lane) => lane.propertyPath === path)?.scale ?? null;
	const keyY = (lane: Lane, key: ElementKeyframe) =>
		lane.scale && typeof key.value === "number" ? valueToY(lane.scale, key.value) : LANE_HEIGHT_PX / 2;

	const refOf = (path: AnimationPath, keyframeId: string): SelectedKeyframeRef => ({ trackId, elementId: element.id, propertyPath: path, keyframeId });

	const pressDiamond = (event: React.PointerEvent, lane: Lane, key: ElementKeyframe) => {
		const fresh = committed(trackId, element.id);
		if (!fresh) return;
		const ref = refOf(lane.propertyPath, key.id);
		const picked = selectForPress({ ref, additive: event.shiftKey || event.metaKey });
		for (const lane of lanes) frozenScales.set(`${element.id}:${lane.propertyPath}`, lane.scale);
		setDragging((n) => n + 1);
		startKeyDrag({
			trackId,
			element: fresh,
			keys: picked.keys.map((candidate) => ({ propertyPath: candidate.propertyPath, keyframeId: candidate.keyframeId })),
			grabbed: { propertyPath: lane.propertyPath, keyframeId: key.id },
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			scrollContainer: event.currentTarget.closest<HTMLElement>("[data-timeline-tracks-scroll]"),
			initialFine: event.shiftKey,
			pps,
			copy: event.altKey,
			scaleOf,
			onClick: picked.onClick,
			onEnd: () => {
				for (const lane of lanes) frozenScales.delete(`${element.id}:${lane.propertyPath}`);
				setDragging((n) => n + 1);
			},
		});
	};

	const pressHandle = (event: React.PointerEvent, lane: Lane, key: ElementKeyframe, side: "left" | "right") => {
		const fresh = committed(trackId, element.id);
		const laneNode = (event.target as HTMLElement).closest<HTMLElement>("[data-keyframe-lane]");
		if (!fresh || !laneNode || !lane.scale || typeof key.value !== "number") return;
		startHandleDrag({
			trackId,
			element: fresh,
			path: lane.propertyPath,
			keyframeId: key.id,
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			side,
			lane: laneNode,
			scale: lane.scale,
			pps,
			keyTime: key.time - (LANE_RING_PX / pps) * TICKS_PER_SECOND,
			keyValue: key.value,
		});
	};

	const startMarquee = (event: React.PointerEvent) => {
		const box = containerRef.current?.getBoundingClientRect();
		if (!box) return;
		marqueeCleanupRef.current?.();
		const ed = EditorCore.getInstance();
		const pointerId = event.pointerId;
		const x0 = event.clientX - box.left;
		const y0 = event.clientY - box.top;
		let moved = false;
		const at = (e: PointerEvent) => ({ x1: e.clientX - box.left, y1: e.clientY - box.top });
		const move = (e: PointerEvent) => {
			if (e.pointerId !== pointerId) return;
			const { x1, y1 } = at(e);
			if (!moved && Math.hypot(x1 - x0, y1 - y0) < 3) return;
			moved = true;
			setMarquee({ x0, y0, x1, y1 });
		};
		const teardown = () => {
			window.removeEventListener("pointermove", move, true);
			window.removeEventListener("pointerup", up, true);
			window.removeEventListener("pointercancel", cancel, true);
			window.removeEventListener("blur", onBlur);
			if (marqueeCleanupRef.current === teardown) marqueeCleanupRef.current = null;
		};
		const cancel = (e: PointerEvent) => {
			if (e.pointerId !== pointerId) return;
			teardown();
			setMarquee(null);
		};
		const onBlur = () => {
			teardown();
			setMarquee(null);
		};
		const up = (e: PointerEvent) => {
			if (e.pointerId !== pointerId) return;
			teardown();
			setMarquee(null);
			const additive = e.shiftKey || e.metaKey;
			if (!moved) {
				if (!additive) ed.selection.setSelectedKeyframes({ keyframes: [] });
				return;
			}
			const { x1, y1 } = at(e);
			const left = Math.min(x0, x1) - 4;
			const right = Math.max(x0, x1) + 4;
			const top = Math.min(y0, y1) - 4;
			const bottom = Math.max(y0, y1) + 4;
			const hits: SelectedKeyframeRef[] = [];
			lanes.forEach((lane, index) => {
				for (const key of lane.keys) {
					const x = toX(key.time);
					const y = index * LANE_HEIGHT_PX + keyY(lane, key);
					if (x >= left && x <= right && y >= top && y <= bottom) hits.push(refOf(lane.propertyPath, key.id));
				}
			});
			const before = additive ? ed.selection.getSelectedKeyframes() : [];
			ed.selection.setSelectedKeyframes({ keyframes: [...before.filter((key) => !hits.some((hit) => sameKey(hit, key))), ...hits] });
		};
		marqueeCleanupRef.current = teardown;
		window.addEventListener("pointermove", move, true);
		window.addEventListener("pointerup", up, true);
		window.addEventListener("pointercancel", cancel, true);
		window.addEventListener("blur", onBlur);
	};

	const onPointerDown = (event: React.PointerEvent) => {
		if (event.button !== 0) return;
		const target = event.target as HTMLElement;
		// a press in the «+» menu (a portal: its events come here through React) or on «+» itself is theirs
		if (!containerRef.current?.contains(target) || target.closest("[data-kf-add]")) return;
		event.stopPropagation();
		event.preventDefault();
		const laneNode = target.closest<HTMLElement>("[data-keyframe-lane]");
		const lane = lanes.find((candidate) => candidate.propertyPath === laneNode?.dataset.keyframeLane);
		if (!laneNode || !lane) return;
		const handleNode = target.closest<HTMLElement>("[data-kf-handle]");
		const diamondNode = target.closest<HTMLElement>("[data-kf-diamond]");
		const keyId = (handleNode ?? diamondNode)?.dataset.kfKey;
		const key = keyId ? lane.keys.find((candidate) => candidate.id === keyId) : undefined;
		if (handleNode && key) {
			pressHandle(event, lane, key, handleNode.dataset.kfHandle === "left" ? "left" : "right");
			return;
		}
		if (diamondNode && key) {
			pressDiamond(event, lane, key);
			return;
		}
		useKeyframeLanesStore.getState().setFocus({ trackId, elementId: element.id, propertyPath: lane.propertyPath });
		if (event.altKey) {
			const fresh = committed(trackId, element.id);
			if (!fresh) return;
			selectClip(trackId, element.id);
			const local = ((event.clientX - laneNode.getBoundingClientRect().left + LANE_RING_PX) / pps) * TICKS_PER_SECOND;
			addKeyAt({ trackId, element: fresh, path: lane.propertyPath, local, pps, free: event.shiftKey });
			return;
		}
		selectClip(trackId, element.id);
		startMarquee(event);
	};

	const onDoubleClick = (event: React.MouseEvent) => {
		event.stopPropagation();
		const node = (event.target as HTMLElement).closest<HTMLElement>("[data-kf-diamond]");
		const lane = lanes.find((candidate) => candidate.propertyPath === node?.closest<HTMLElement>("[data-keyframe-lane]")?.dataset.keyframeLane);
		const key = lane?.keys.find((candidate) => candidate.id === node?.dataset.kfKey);
		if (!key) return;
		EditorCore.getInstance().playback.seek({ time: mediaTime({ ticks: element.startTime + key.time }) });
	};

	const stop = (event: React.SyntheticEvent) => event.stopPropagation();
	const shown = useMemo(() => new Set(rows.map((row) => row.propertyPath)), [rows]);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a pointer surface (keys, handles, marquee); the keys' keyboard path is the timeline's (⌥K, ⌫, F9…)
		<div
			ref={containerRef}
			data-keyframe-lanes={element.id}
			className="relative"
			onPointerDown={onPointerDown}
			onMouseDown={stop}
			onClick={stop}
			onDoubleClick={onDoubleClick}
		>
			{lanes.map((lane) => (
				<div
					key={lane.propertyPath}
					data-keyframe-lane={lane.propertyPath}
					title="⌥-click to add a keyframe"
					className="border-border/70 relative overflow-hidden border-t"
					style={{ height: LANE_HEIGHT_PX }}
				>
					<span className="text-muted-foreground pointer-events-none absolute top-0.5 left-3 max-w-[45%] truncate text-[11px] leading-3 select-none">
						{lane.label}
					</span>
					{lane.scale && (lane.path || lane.propertyPath === "volume") && (
						<svg aria-hidden className="pointer-events-none absolute top-0 left-0 overflow-visible" width={Math.max(1, width)} height={LANE_HEIGHT_PX}>
							{lane.path ? (
								<path d={lane.path} className="stroke-foreground/45 fill-none" strokeWidth={1.5} data-kf-curve="" />
							) : (
								<line
									x1={0}
									x2={width}
									y1={valueToY(lane.scale, Number(element.params?.volume ?? 0))}
									y2={valueToY(lane.scale, Number(element.params?.volume ?? 0))}
									className="stroke-foreground/30"
									strokeWidth={1}
									strokeDasharray="2 3"
								/>
							)}
							<Handles lane={lane} element={element} toX={toX} isSelected={(id) => isKeyframeSelected({ keyframe: refOf(lane.propertyPath, id) })} />
						</svg>
					)}
					{lane.scale && (
						<HandleDots lane={lane} element={element} toX={toX} isSelected={(id) => isKeyframeSelected({ keyframe: refOf(lane.propertyPath, id) })} />
					)}
					{lane.keys.map((key) => {
						const ref = refOf(lane.propertyPath, key.id);
						const selected = isKeyframeSelected({ keyframe: ref });
						return (
							<span
								key={key.id}
								data-kf-diamond=""
								data-kf-key={key.id}
								data-keyframe-refs={JSON.stringify([ref])}
								data-selected={selected ? "" : undefined}
								className="group/kf absolute z-[2] flex -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center active:cursor-grabbing"
								style={{ left: toX(key.time), top: keyY(lane, key), width: DIAMOND_HIT_PX, height: DIAMOND_HIT_PX }}
							>
								<span
									aria-hidden
									className={cn(
										"block size-1.5 rotate-45 rounded-[1px] ring-1",
										selected ? "bg-primary ring-background" : "bg-foreground/80 ring-background/70 group-hover/kf:bg-foreground",
									)}
								/>
							</span>
						);
					})}
				</div>
			))}
			<div className="border-border/70 relative flex items-center border-t" style={{ height: LANE_HEIGHT_PX }}>
				<AddLane element={element} trackId={trackId} shown={shown} />
			</div>
			{marquee && (
				<div
					aria-hidden
					data-kf-marquee=""
					className="border-primary bg-primary/10 pointer-events-none absolute z-[3] border"
					style={{
						left: Math.min(marquee.x0, marquee.x1),
						top: Math.min(marquee.y0, marquee.y1),
						width: Math.abs(marquee.x1 - marquee.x0),
						height: Math.abs(marquee.y1 - marquee.y0),
					}}
				/>
			)}
		</div>
	);
});

/** The Bezier handles of the selected keys: where each handle is on the lane (for its line and its dot). */
function handlePoints(lane: Lane, element: TimelineElement, toX: (t: number) => number, isSelected: (id: string) => boolean) {
	const channel = scalarChannelOf(element.animations, lane.propertyPath);
	if (!channel || !lane.scale) return [];
	const points: Array<{ key: ElementKeyframe; side: "left" | "right"; x: number; y: number; kx: number; ky: number }> = [];
	channel.keys.forEach((raw, index) => {
		if (!isSelected(raw.id)) return;
		const key = lane.keys.find((candidate) => candidate.id === raw.id);
		if (!key || !lane.scale) return;
		for (const side of ["left", "right"] as const) {
			const handle = handleOf(channel, index, side);
			if (!handle) continue;
			points.push({
				key,
				side,
				kx: toX(raw.time),
				ky: valueToY(lane.scale, raw.value),
				x: toX(raw.time + handle.dt),
				y: valueToY(lane.scale, raw.value + handle.dv),
			});
		}
	});
	return points;
}

function Handles(props: { lane: Lane; element: TimelineElement; toX: (t: number) => number; isSelected: (id: string) => boolean }) {
	return (
		<>
			{handlePoints(props.lane, props.element, props.toX, props.isSelected).map((point) => (
				<line key={`${point.key.id}:${point.side}`} x1={point.kx} y1={point.ky} x2={point.x} y2={point.y} className="stroke-primary/70" strokeWidth={1} />
			))}
		</>
	);
}

function HandleDots(props: { lane: Lane; element: TimelineElement; toX: (t: number) => number; isSelected: (id: string) => boolean }) {
	return (
		<>
			{handlePoints(props.lane, props.element, props.toX, props.isSelected).map((point) => (
		<span
			key={`${point.key.id}:${point.side}`}
			data-kf-handle={point.side}
			data-kf-key={point.key.id}
			className="absolute z-[3] flex -translate-x-1/2 -translate-y-1/2 cursor-move items-center justify-center"
			style={{ left: point.x, top: point.y, width: HANDLE_HIT_PX, height: HANDLE_HIT_PX }}
		>
			<span aria-hidden className="border-primary bg-background block rounded-full border" style={{ width: HANDLE_DOT_PX, height: HANDLE_DOT_PX }} />
		</span>
			))}
		</>
	);
}

/** «+»: a lane for another parameter of the clip (or of one of its effects); ⌥-click on it then adds the keys. */
function AddLane({ element, trackId, shown }: { element: TimelineElement; trackId: string; shown: ReadonlySet<AnimationPath> }) {
	const [open, setOpen] = useState(false);
	const groups = open ? addableLanes(element, shown) : [];
	const add = (path: AnimationPath) => {
		useKeyframeLanesStore.getState().addLane(element.id, path);
		useKeyframeLanesStore.getState().setFocus({ trackId, elementId: element.id, propertyPath: path });
	};
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					data-kf-add=""
					title="Add a parameter"
					aria-label="Add a parameter"
					onPointerDown={(event) => event.stopPropagation()}
					onMouseDown={(event) => event.stopPropagation()}
					onClick={(event) => event.stopPropagation()}
					className="text-muted-foreground hover:text-foreground hover:bg-accent absolute left-2 flex size-6 cursor-pointer items-center justify-center rounded-[6px]"
				>
					<HugeiconsIcon icon={PlusSignIcon} className="size-4" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-56" onClick={(event) => event.stopPropagation()}>
				{groups.length === 0 && <DropdownMenuItem disabled>Every parameter has its lane</DropdownMenuItem>}
				{groups.map((group, index) => (
					<div key={group.name ?? `own-${index}`}>
						{index > 0 && <DropdownMenuSeparator />}
						{group.name ? (
							<DropdownMenuSub>
								<DropdownMenuSubTrigger>{group.name}</DropdownMenuSubTrigger>
								<DropdownMenuSubContent className="w-52">
									{group.items.map((item) => (
										<DropdownMenuItem key={item.path} data-kf-add-item={item.path} onSelect={() => add(item.path)}>
											{item.label}
										</DropdownMenuItem>
									))}
								</DropdownMenuSubContent>
							</DropdownMenuSub>
						) : (
							group.items.map((item) => (
								<DropdownMenuItem key={item.path} data-kf-add-item={item.path} onSelect={() => add(item.path)}>
									{item.label}
								</DropdownMenuItem>
							))
						)}
					</div>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
