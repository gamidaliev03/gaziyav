"use client";

/**
 * «Keyframes ▸» in a clip's right-click menu (extend/clip-menu.tsx): open or close the clip's lanes, and «Show lane» —
 * the clip's parameters (and its effects'), each opening the lanes with a lane for it, so a clip without a key gets its
 * first lane here (then ⌥-click on the lane adds the key). Two levels at most (DESIGN E2): the effects' parameters are
 * listed by «effect · parameter».
 */
import { KeyframeIcon } from "@hugeicons/core-free-icons";
import {
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { useTimelineStore } from "@/timeline/timeline-store";
import type { TimelineElement } from "@/timeline/types";
import { hasAnyKeyframe, openKeyframeLane, toggleKeyframeLanes } from "./disclosure";
import { addableLanes } from "./labels";
import { getExtraLanes } from "./lanes-store";
import { getElementKeyframes } from "@/animation";

export function KeyframeClipMenu({ trackId, element }: { trackId: string; element: TimelineElement }) {
	const t = useT();
	const isExpanded = useTimelineStore((s) => s.expandedElementIds.has(element.id));
	const shown = new Set<string>([
		...(isExpanded ? getElementKeyframes({ animations: element.animations }).map((key) => key.propertyPath) : []),
		...(isExpanded ? getExtraLanes(element.id) : []),
	]);
	const groups = addableLanes(element, shown);
	const hasKeys = hasAnyKeyframe(element);
	if (!hasKeys && !isExpanded && groups.length === 0) return null;
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<HugeiconsIcon icon={KeyframeIcon} />} data-kf-clip-menu="">
				{t("Keyframes")}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent className="w-56">
				{(hasKeys || isExpanded) && (
					<>
						<ContextMenuItem data-kf-clip-toggle="" onSelect={() => toggleKeyframeLanes(element)}>
							{t(isExpanded ? "Hide keyframes" : "Show keyframes")}
						</ContextMenuItem>
						{groups.length > 0 && <ContextMenuSeparator />}
					</>
				)}
				{groups.length > 0 && <ContextMenuLabel className="text-muted-foreground text-xs font-normal">{t("Show lane")}</ContextMenuLabel>}
				{groups.map((group, index) => (
					<div key={group.name ?? `own-${index}`}>
						{index > 0 && <ContextMenuSeparator />}
						{group.items.map((item) => (
							<ContextMenuItem key={item.path} data-kf-show-lane={item.path} onSelect={() => openKeyframeLane(element, trackId, item.path)}>
								{group.name ? `${t(group.name)} · ${t(item.label)}` : t(item.label)}
							</ContextMenuItem>
						))}
					</div>
				))}
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}
