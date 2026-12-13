"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { isKeyboardOverlayOpen, isTextEntryElement } from "@/keyboard/navigation";

/** A non-modal tool tray. Native scrolling, text entry and sliders inside it
 * must never enter the timeline gesture recognizer. */
export function Sheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
	const t = useT();
	const panel = useRef<HTMLElement>(null);
	const start = useRef<{ y: number; time: number; id: number } | null>(null);
	const reset = () => {
		start.current = null;
		panel.current?.removeAttribute("data-dragging");
		panel.current?.style.removeProperty("--drag");
	};
	useEffect(() => {
		// The editor handles Escape on document capture. Give the tray the
		// first turn, except when a field or a nested popup owns that key.
		const escape = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;
			const target = event.target;
			if (!(target instanceof Element)) return;
			const inDock = target.matches(".gz-dock .gz-tool") && panel.current?.closest(".gz-mobile")?.contains(target);
			if (target !== document.body && !panel.current?.contains(target) && !inDock) return;
			if (isKeyboardOverlayOpen() || isTextEntryElement(target) || target.tagName === "SELECT") return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		};
		window.addEventListener("keydown", escape, true);
		return () => window.removeEventListener("keydown", escape, true);
	}, [onClose]);
	return (
		<section
			className="gz-sheet"
			aria-label={title}
			ref={panel}
			data-tool-layout=""
		>
			<div className="gz-sheet-grip">
				<div
					className="gz-sheet-drag"
					onPointerDown={(event) => {
						if (!event.isPrimary) return;
						start.current = { y: event.clientY, time: performance.now(), id: event.pointerId };
						event.currentTarget.setPointerCapture(event.pointerId);
					}}
					onPointerMove={(event) => {
						if (!start.current || start.current.id !== event.pointerId) return;
						const dy = Math.max(0, event.clientY - start.current.y);
						panel.current?.setAttribute("data-dragging", "");
						panel.current?.style.setProperty("--drag", dy + "px");
					}}
					onPointerUp={(event) => {
						if (!start.current || start.current.id !== event.pointerId) return;
						const dy = event.clientY - start.current.y;
						const speed = dy / Math.max(1, performance.now() - start.current.time);
						reset();
						if (dy > 74 || (dy > 14 && speed > 0.55)) onClose();
					}}
					onLostPointerCapture={reset}
					onPointerCancel={reset}
				>
					<h2>{title}</h2>
				</div>
				<button type="button" aria-label={t("Close")} className="gz-hit" data-phone-close="" onClick={onClose}>
					<HugeiconsIcon icon={Cancel01Icon} className="size-5" aria-hidden="true" />
				</button>
			</div>
			<div className="gz-sheet-body">{children}</div>
		</section>
	);
}
