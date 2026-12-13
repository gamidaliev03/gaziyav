"use client";

import { useRef } from "react";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import type { TProjectMetadata } from "@/project/types";
import { formatDate } from "@/utils/date";
import { formatTimecode, mediaTimeToSeconds } from "opencut-wasm";
import { Button } from "@/components/ui/button";

export interface ProjectFocusReturn {
	projectId: string;
	preferred?: "menu" | "card";
	fallbackIds?: readonly string[];
}

function isFocusableProjectTarget(el: HTMLElement | null): el is HTMLElement {
	if (!el || !el.isConnected) return false;
	if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
	if (el.hidden) return false;
	return true;
}

function findByAttrValue(root: ParentNode, attr: string, value: string): HTMLElement | null {
	const nodes = root.querySelectorAll<HTMLElement>(`[${attr}]`);
	for (const node of nodes) {
		if (node.getAttribute(attr) === value && isFocusableProjectTarget(node)) {
			return node;
		}
	}
	return null;
}

/**
 * Resolves a stable focus target for a project after a dialog closes, even if the transient menu
 * unmounted or projects were re-sorted / removed while the dialog was open.
 */
export function resolveProjectFocusTarget({
	root = typeof document !== "undefined" ? document : null,
	projectId,
	preferred = "menu",
	fallbackIds = [],
}: {
	root?: ParentNode | null;
	projectId: string;
	preferred?: "menu" | "card";
	fallbackIds?: readonly string[];
}): HTMLElement | null {
	if (!root) return null;
	const primaryAttr = preferred === "menu" ? "data-project-menu-trigger" : "data-project-card";
	const secondaryAttr = preferred === "menu" ? "data-project-card" : "data-project-menu-trigger";

	const own =
		findByAttrValue(root, primaryAttr, projectId) ??
		findByAttrValue(root, secondaryAttr, projectId);
	if (own) return own;

	for (const id of fallbackIds) {
		const fallback =
			findByAttrValue(root, "data-project-card", id) ??
			findByAttrValue(root, "data-project-menu-trigger", id);
		if (fallback) return fallback;
	}

	const firstVisibleCard = root.querySelector<HTMLElement>("[data-project-card]");
	return isFocusableProjectTarget(firstVisibleCard) ? firstVisibleCard : null;
}

/**
 * Restores keyboard focus to the originating project control when no other modal overlay remains open.
 */
export function restoreProjectFocus({
	root = typeof document !== "undefined" ? document : null,
	projectId,
	preferred = "menu",
	fallbackIds = [],
}: {
	root?: ParentNode | null;
	projectId: string;
	preferred?: "menu" | "card";
	fallbackIds?: readonly string[];
}): HTMLElement | null {
	if (!root) return null;
	if (root.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) {
		return null;
	}
	const target = resolveProjectFocusTarget({ root, projectId, preferred, fallbackIds });
	target?.focus();
	return target;
}

function InfoRow({
	label,
	value,
}: {
	label: string;
	value: string | React.ReactNode;
}) {
	return (
		<div className="flex justify-between items-center py-0 last:pb-0">
			<span className="text-muted-foreground text-sm">{label}</span>
			<span className="text-sm font-medium">{value}</span>
		</div>
	);
}

export function ProjectInfoDialog({
	isOpen,
	onOpenChange,
	project,
	returnFocus,
	onReturnFocus,
}: {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	project: TProjectMetadata;
	returnFocus?: ProjectFocusReturn | null;
	onReturnFocus?: () => void;
}) {
	const closeButtonRef = useRef<HTMLButtonElement>(null);
	const durationSeconds = mediaTimeToSeconds({ time: project.duration });
	const durationFormatted =
		project.duration > 0
		? (formatTimecode({ time: project.duration, format: durationSeconds >= 3600 ? "HH:MM:SS" : "MM:SS" }) ?? "")
		: "0:00";

	return (
		<Dialog open={isOpen} onOpenChange={onOpenChange}>
			<DialogContent
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					closeButtonRef.current?.focus();
				}}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					event.stopPropagation();
					if (onReturnFocus) {
						onReturnFocus();
					} else {
						restoreProjectFocus({
							projectId: returnFocus?.projectId ?? project.id,
							preferred: returnFocus?.preferred ?? "menu",
							fallbackIds: returnFocus?.fallbackIds ?? [],
						});
					}
				}}
			>
				<DialogHeader>
					<DialogTitle className="truncate max-w-[350px]" title={project.name} translate="no" data-no-translate="">
						{project.name}
					</DialogTitle>
				</DialogHeader>

				<DialogBody className="flex flex-col">
					<InfoRow label="Duration" value={durationFormatted} />
					<InfoRow
						label="Created"
						value={formatDate({ date: project.createdAt })}
					/>
					<InfoRow
						label="Modified"
						value={formatDate({ date: project.updatedAt })}
					/>
					<InfoRow
						label="Project ID"
						value={
							<code className="text-xs bg-muted px-1.5 py-0.5 rounded">
								{project.id.slice(0, 8)}
							</code>
						}
					/>
				</DialogBody>
				<DialogFooter>
					<Button ref={closeButtonRef} variant="outline" onClick={() => onOpenChange(false)}>
						Close
					</Button>
					<Button onClick={() => onOpenChange(false)}>Done</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
