import { isTextEntryElement } from "@/keyboard/navigation";

/** Keep the touch editor above the keyboard and reveal the active field after the tray resizes. */
export function attachPhoneViewport(container: HTMLElement) {
	const view = container.ownerDocument.defaultView;
	const viewport = view?.visualViewport;
	if (!view || !viewport) return;
	let frame = 0;
	const reveal = () => {
		const field = view.document.activeElement;
		if (!field?.closest(".gz-sheet") || !container.contains(field) || !isTextEntryElement(field)) return;
		view.cancelAnimationFrame(frame);
		frame = view.requestAnimationFrame(() => {
			if (viewport.scale === 1 && view.document.activeElement === field) {
				field.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
			}
		});
	};
	const resize = () => {
		if (viewport.scale !== 1) {
			// Drop the previous orientation's dimensions and let 100dvh follow the layout while zoomed.
			container.style.removeProperty("--phone-height");
			container.style.removeProperty("--phone-top");
			container.removeAttribute("data-keyboard");
			return;
		}
		container.style.setProperty("--phone-height", viewport.height + "px");
		container.style.setProperty("--phone-top", viewport.offsetTop + "px");
		// Some browsers resize both viewports. Keep these short layouts
		// stable through blur so tapping Close or Preview still lands.
		const compact = viewport.height < 300 || (viewport.height <= 520 && viewport.width <= 520);
		container.toggleAttribute("data-keyboard", compact || view.innerHeight - viewport.height > 100);
		reveal();
	};
	resize();
	container.addEventListener("focusin", reveal);
	// Rotation can update the visual viewport before innerHeight catches up.
	view.addEventListener("resize", resize);
	viewport.addEventListener("resize", resize);
	viewport.addEventListener("scroll", resize);
	return () => {
		view.cancelAnimationFrame(frame);
		container.removeEventListener("focusin", reveal);
		view.removeEventListener("resize", resize);
		viewport.removeEventListener("resize", resize);
		viewport.removeEventListener("scroll", resize);
	};
}
