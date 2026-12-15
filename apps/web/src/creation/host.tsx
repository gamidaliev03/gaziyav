"use client";

import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { PanelErrorBoundary } from "@/reliability/panel-error-boundary";
import { resultScope } from "@/web/result-scope";
import { closeCreation, openCreation, useCreation } from "./intent";
import { Mark } from "./icon";
import "./host.css";

const Studio = lazy(() => import("./studio"));

export function CreateButton() {
	const editor = useEditor();
	const t = useT();
	return <button type="button" data-generate-open="" aria-haspopup="dialog" className="gz-generate-open" onClick={() => {
		const id = editor.project.getActiveOrNull()?.metadata.id;
		if (id) openCreation(id);
	}}><Mark name="video" size={16}/>{t("Studio")}</button>;
}

export function CreationHost({ projectId }: { projectId: string }) {
	const opening = useCreation(s => s.opening);
	const scope = useEditor(resultScope,["project","scenes","media"]);
	const editor = useEditor();
	const dialog = useRef<HTMLDialogElement>(null);
	const t = useT();
	const active = opening?.projectId === projectId && scope ? opening : undefined;
	const owner = useRef(0);
	useLayoutEffect(() => {
		const el = dialog.current;
		if (!el || !active || !scope) return;
		const token = ++owner.current;
		editor.playback.pause();
		el.showModal();
		return () => {
			el.close();
			// Strict mode replays mount effects. Only release the outgoing editor's handoff.
			queueMicrotask(() => {
				if (token === owner.current || resultScope(editor) !== scope) closeCreation(active);
			});
		};
	},[editor,active,scope]);
	useEffect(() => {
		if (!active) return;
		const prevent = (e: BeforeUnloadEvent) => {
			if (!dialog.current?.querySelector("[data-creating]")) return;
			e.preventDefault();
			e.returnValue = "";
		};
		window.addEventListener("beforeunload",prevent);
		return () => window.removeEventListener("beforeunload",prevent);
	},[active]);
	if (!active || !scope) return null;
	const close = () => closeCreation(active);
	return createPortal(<dialog role="dialog" data-creation="" ref={dialog} className="gz-creation"
		aria-modal="true" aria-label={t("Generation studio")} data-canvas-popup=""
		onKeyDown={e => e.stopPropagation()} onPaste={e => e.stopPropagation()}
		onCancel={e => { e.preventDefault(); dialog.current?.querySelector<HTMLButtonElement>("[data-leave-studio]")?.click(); }}>
		<PanelErrorBoundary name="Generation studio">
			<Suspense fallback={<div className="gz-creation-start">
				<span role="status">{t("Opening studio…")}</span>
				<button data-leave-studio="" type="button" onClick={close}>{t("Cancel")}</button>
			</div>}>
				<Studio key={scope} scope={scope} intent={active.intent} close={close} />
			</Suspense>
		</PanelErrorBoundary>
	</dialog>,document.body);
}
