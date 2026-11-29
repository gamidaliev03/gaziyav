"use client";

/**
 * The clip's keyframe disclosure: a small tag in the clip's header strip, right after its name (◆ and a chevron, the
 * height of the name's own tag). It exists ONLY on a clip with at least one keyframe (or whose lanes are open): a clip
 * without keys shows nothing extra, not even on hover (the owner, 28.11). The first key comes from ⌥-click on the volume
 * line, the add-keyframe key at the playhead, the inspector's ◆, or the clip's menu «Keyframes ▸ Show lane»
 * (keyframes/clip-menu.tsx). Pressed, the clip's row grows by its lanes; pressed again they close. Remembered per clip.
 * In the name strip it never meets the trim edges (the clip's sides), the fade dots (16 px down) or the retime bar.
 */
import { ArrowDown01Icon, ArrowUp01Icon, KeyframeIcon } from "@hugeicons/core-free-icons";
import { getActionShortcutLabel, useKeybindingsStore } from "@/actions/keybindings-store";
import { getElementKeyframes, hasKeyframesForPath } from "@/animation";
import { HugeiconsIcon } from "@/components/ui/icon";
import { t } from "@/i18n";
import { useTimelineStore } from "@/timeline/timeline-store";
import type { TimelineElement } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { getExtraLanes, useKeyframeLanesStore } from "./lanes-store";

let shortcutFor: { map: unknown; label: string } | null = null;
/** «toggle-keyframe-panel»'s keys for the tooltip (the keybindings are read once per change, not per clip). */
function panelShortcut(): string {
	const map = useKeybindingsStore.getState().keybindings;
	if (shortcutFor?.map !== map) shortcutFor = { map, label: getActionShortcutLabel({ action: "toggle-keyframe-panel" }) };
	return shortcutFor.label;
}

export function hasAnyKeyframe(element: TimelineElement): boolean {
	return !!element.animations && getElementKeyframes({ animations: element.animations }).length > 0;
}

/** Opens or closes a clip's lanes; closing drops the «+» lanes that never got a key. */
export function toggleKeyframeLanes(element: TimelineElement): void {
	const store = useTimelineStore.getState();
	if (store.expandedElementIds.has(element.id)) {
		for (const path of getExtraLanes(element.id)) {
			if (!hasKeyframesForPath({ animations: element.animations, propertyPath: path })) {
				useKeyframeLanesStore.getState().removeLane(element.id, path);
			}
		}
	}
	store.toggleElementExpanded(element.id);
}

/** Opens a clip's lanes (if closed) with a lane for `path` (the clip's menu, «+»). */
export function openKeyframeLane(element: TimelineElement, trackId: string, path: string): void {
	useKeyframeLanesStore.getState().addLane(element.id, path);
	useKeyframeLanesStore.getState().setFocus({ trackId, elementId: element.id, propertyPath: path });
	if (!useTimelineStore.getState().expandedElementIds.has(element.id)) useTimelineStore.getState().toggleElementExpanded(element.id);
}

export function KeyframeDisclosure({ element, isExpanded }: { element: TimelineElement; isExpanded: boolean }) {
	const label = isExpanded ? t("Hide keyframes") : t("Show keyframes");
	const shortcut = panelShortcut();
	const stop = (event: React.SyntheticEvent) => event.stopPropagation();
	return (
		// a span, not a button: it lies inside the clip's own button (as the transition chip of an adjustment layer)
		// biome-ignore lint/a11y/useSemanticElements: a button may not be nested in the clip's button
		<span
			role="button"
			tabIndex={-1}
			data-kf-control=""
			data-keyframe-disclosure={isExpanded ? "open" : "closed"}
			aria-expanded={isExpanded}
			aria-label={label}
			title={shortcut ? `${label} (${shortcut})` : label}
			onPointerDown={(event) => {
				// the left button only: a right-click still reaches the clip and opens its menu
				if (event.button === 0) event.stopPropagation();
			}}
			onMouseDown={(event) => {
				if (event.button === 0) event.stopPropagation();
			}}
			onDoubleClick={stop}
			onClick={(event) => {
				event.stopPropagation();
				toggleKeyframeLanes(element);
			}}
			className={cn(
				"relative ml-1 flex h-3 shrink-0 cursor-pointer items-center gap-px rounded-[3px] px-0.5",
				// a clip too narrow for its name and the tag beside its trim edges carries none (the lanes stay a menu away)
				"@max-[56px]/clipname:hidden",
				// the press target: 4 px round the tag (20 px high in the 14 px strip)
				"before:absolute before:-inset-1 before:content-['']",
				isExpanded ? "bg-primary text-primary-foreground" : "bg-white/12 text-white/90 hover:bg-white/25",
			)}
		>
			<HugeiconsIcon icon={KeyframeIcon} className="size-2.5 fill-current" strokeWidth={1.5} />
			<HugeiconsIcon icon={isExpanded ? ArrowUp01Icon : ArrowDown01Icon} className="size-2" strokeWidth={2} />
		</span>
	);
}
