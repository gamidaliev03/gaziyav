// Radix Select exposes role=listbox AND data-state=open. The permanent Media/asset
// selection surfaces expose role=listbox alone; they are not popups.
const OPEN_DROPDOWN = '[role="listbox"][data-state="open"]';

/** Same dismissal contract for the three little tools anchored to a timeline clip. */
export function installClipPopoverDismiss({
	root,
	close,
	view = window,
}: {
	root: () => HTMLElement | null;
	close: () => void;
	view?: Window;
}): () => void {
	const down = (e: PointerEvent) => {
		const el = e.target as HTMLElement | null;
		if (!el || root()?.contains(el) || el.closest(`[data-radix-popper-content-wrapper], ${OPEN_DROPDOWN}`)) return;
		close();
	};
	const key = (e: KeyboardEvent) => {
		if (e.key === "Escape" && !view.document.querySelector(OPEN_DROPDOWN)) {
			e.preventDefault();
			e.stopPropagation();
			close();
		}
	};
	view.addEventListener("pointerdown", down, true);
	view.addEventListener("keydown", key, true);
	return () => {
		view.removeEventListener("pointerdown", down, true);
		view.removeEventListener("keydown", key, true);
	};
}
