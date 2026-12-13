"use client";

// The node canvas over the whole editor page (wish 108, decision 1): mounted once in the editor page, it keeps the
// boards saved with the project at all times and draws the canvas — its own lazy chunk, in its own error boundary —
// only while it is open. The editor stays mounted underneath, exactly as it was; its keys sleep while the canvas is up
// (the root is an open dialog to keyboard/navigation.ts), Esc and «Back to the editor» bring it back.
import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";
import { captureFocusTarget, isRestorableFocusTarget } from "@/components/ui/dialog";
import { tabStaysInPanelControls } from "@/keyboard/navigation";
import { createPortal } from "react-dom";
import { useDisplayHost } from "@/displays/host";
import { useT } from "@/i18n";
import { DEMO } from "@/demo/flag";
import { useEditor } from "@/editor/use-editor";
import { PanelErrorBoundary } from "@/reliability/panel-error-boundary";
import { useNodesStore } from "../store";

function OpeningCanvas() {
	const t = useT();
	return (
		<div className="flex size-full flex-col items-center justify-center gap-4" data-canvas-loading="">
			<div role="status" className="flex flex-col items-center gap-2 text-sm font-medium">
				{t("Node canvas")} · {t("Loading…")}
				<div className="bg-muted relative h-1 w-48 overflow-hidden rounded-full" aria-hidden="true">
					<span className="gaziyav-progress-wait absolute inset-y-0 w-1/3 rounded-full bg-[var(--gz-ai)]" />
				</div>
			</div>
			<button type="button" onClick={() => useNodesStore.getState().close()} className="text-muted-foreground hover:text-foreground hover:bg-accent h-9 rounded-lg px-3 text-xs">
				{t("Back to the editor")}
			</button>
		</div>
	);
}

const loadWindow = () => import("./canvas-window");
const CanvasWindow = dynamic(() => loadWindow().then((m) => m.CanvasWindow), { ssr: false, loading: OpeningCanvas });

/** A menu, a list or another dialog is open over the canvas: Esc is theirs. */
function overlayAbove(root: Element | null): boolean {
	for (const el of document.querySelectorAll('[role="menu"][data-state="open"], [role="listbox"][data-state="open"], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [data-canvas-popup]')) {
		if (el !== root) return true;
	}
	return false;
}

export function CanvasHost() {
	const editor = useEditor();
	const rootRef = useRef<HTMLDivElement>(null);
	const t = useT();
	const open = useNodesStore((s) => s.open);
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null, ["project"]);
	// «Канвас» on a second display (src/displays): the canvas lives in that screen's window, beside the editor — the
	// editor keeps its keys, and a result dragged from a node lands on the timeline or in Media here
	const host = useDisplayHost("canvas");

	// where the boards are written: the project itself (TProject.boards), then the editor's own save.
	// The project that is not the active one any more cannot be written into (the editor's save knows the active
	// one only): the store keeps those boards and writes them when that project is opened again — never lost.
	useEffect(
		() =>
			useNodesStore.getState().setSaver((pid, doc) => {
				const p = editor.project.getActiveOrNull();
				if (p?.metadata.id !== pid) return false;
				editor.project.setActiveProject({ project: { ...p, boards: doc } });
				editor.save.markDirty();
				return true;
			}),
		[editor],
	);

	// another project (or none): the boards of the one left are saved and forgotten
	useEffect(() => {
		const s = useNodesStore.getState();
		if (s.projectId && s.projectId !== projectId) s.unload();
	}, [projectId]);

	// a Media item removed by hand: the nodes that showed it are emptied (only ids that were there and went away —
	// never while Media is still loading)
	useEffect(() => {
		let knownProject = editor.project.getActiveOrNull()?.metadata.id;
		let known = new Set(editor.media.getAssets().map((a) => a.id));
		return editor.media.subscribe(() => {
			const project = editor.project.getActiveOrNull()?.metadata.id;
			const now = new Set(editor.media.getAssets().map((a) => a.id));
			const gone = new Set(project && project === knownProject ? [...known].filter((id) => !now.has(id)) : []);
			knownProject = project;
			known = now;
			if (!gone.size) return;
			// Opening another project clears Media and then the scenes before loading anything from disk.
			queueMicrotask(() => {
				const state = useNodesStore.getState();
				if (state.projectId !== project || editor.project.getActiveOrNull()?.metadata.id !== project || !editor.scenes.getActiveSceneOrNull()) return;
				state.pruneMedia((id) => !gone.has(id) || known.has(id));
			});
		});
	}, [editor]);

	// the chunk comes while the editor is idle, so the first «Canvas» opens at once
	useEffect(() => {
		// Prefetch is optional. A temporary network failure must not be
		// reported as a crash while the user edits elsewhere.
		if (DEMO) return;
		const timer = window.setTimeout(() => void loadWindow().catch(() => {}), 5000);
		return () => window.clearTimeout(timer);
	}, []);

	// Esc: back to the editor (unless something above the canvas takes it)
	useEffect(() => {
		const root = rootRef.current;
		if (!open || host || !root) return;
		// Focus the persistent dialog while its lazy content loads. The editor behind it stays mounted.
		const previous = captureFocusTarget();
		root.focus({ preventScroll: true });
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) {
				if (overlayAbove(root)) return;
				if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
				tabStaysInPanelControls(event);
				return;
			}
			if (event.key !== "Escape" || overlayAbove(root)) return;
			const active = document.activeElement;
			if (active?.closest("[data-node-canvas-root] [data-handles-escape]")) return;
			// Esc in a field leaves the field first
			if (active instanceof HTMLElement && active.closest("[data-node-canvas-root]") && (active.tagName === "TEXTAREA" || active.tagName === "INPUT" || active.isContentEditable)) {
				active.blur();
				event.preventDefault();
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			useNodesStore.getState().close();
		};
		window.addEventListener("keydown", onKey, true);
		return () => {
			window.removeEventListener("keydown", onKey, true);
			if (isRestorableFocusTarget(previous) && (document.activeElement === document.body || root.contains(document.activeElement))) {
				previous.focus({ preventScroll: true });
			}
		};
	}, [open, host, projectId]);

	if (!open || !projectId) return null;
	if (host)
		return createPortal(
			<div data-node-canvas-root data-canvas-display={host.key} className="bg-background absolute inset-0 flex flex-col">
				<PanelErrorBoundary name="Canvas">
					<CanvasWindow />
				</PanelErrorBoundary>
			</div>,
			host.root,
		);
	return (
		// an open dialog to the editor's key handling (isModalOverlayOpen): Space, Delete, ⌘Z, J K L stay off the timeline
		<div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("Node canvas")} data-state="open" data-node-canvas-root className="bg-background fixed inset-0 z-40 flex flex-col">
			<PanelErrorBoundary name="Canvas">
				<CanvasWindow />
			</PanelErrorBoundary>
		</div>
	);
}
