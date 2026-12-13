import { invokeAction } from "@/actions";
import { GestureRecognizer } from "./recognizer";

// Transform handles and text input already handle pointer events. So does the
// selected picture itself. Route only unclaimed touches to play and scrubbing.
const NATIVE = "input, textarea, button, [contenteditable], [data-source-monitor], [data-mask-mode=on], [data-transform-handle], [aria-hidden=true]";

export function attachPlayerTouch(
	root: HTMLElement,
	opts: { hasSelection: () => boolean; scrub: (frames: number) => void },
): () => void {
	const rec = new GestureRecognizer();
	const owned = new Set<number>();
	let startX: number | null = null;
	let steps = 0;
	let next = 0;
	let frame: number | null = null;
	const flush = () => {
		frame = null;
		if (next !== steps) opts.scrub(next - steps);
		steps = next;
	};
	const update = (x: number) => {
		if (startX === null) return;
		next = Math.trunc((x - startX) / 10);
		if (frame === null) frame = requestAnimationFrame(flush);
	};
	const cancel = () => {
		if (frame !== null) cancelAnimationFrame(frame);
		frame = null;
		startX = null;
		steps = next = 0;
	};
	const sample = (e: PointerEvent) => ({ id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() });
	const handle = (list: ReturnType<GestureRecognizer["down"]>) => {
		for (const g of list) {
			switch (g.kind) {
				case "tap":
					invokeAction("toggle-play");
					break;
				case "multi-tap":
					invokeAction(g.fingers === 2 ? "undo" : "redo");
					break;
				case "drag-start":
					if (Math.abs(g.x - g.x0) >= Math.abs(g.y - g.y0)) startX = g.x0;
					update(g.x);
					break;
				case "drag-move":
					update(g.x);
					break;
				case "drag-end":
					update(g.x);
					if (frame !== null) cancelAnimationFrame(frame);
					flush();
					cancel();
					break;
				case "drag-cancel":
					cancel();
					break;
			}
		}
	};

	const onDown = (e: PointerEvent) => {
		if (e.pointerType === "mouse" || !(e.target instanceof Element)) return;
		if (e.target.closest(NATIVE) || (opts.hasSelection() && e.target.closest('[role="application"]'))) return;
		e.preventDefault();
		e.stopPropagation();
		owned.add(e.pointerId);
		try { root.setPointerCapture(e.pointerId); } catch {}
		handle(rec.down(sample(e)));
	};
	const onMove = (e: PointerEvent) => {
		if (!owned.has(e.pointerId)) return;
		e.preventDefault();
		handle(rec.move(sample(e)));
	};
	const onUp = (e: PointerEvent) => {
		if (owned.delete(e.pointerId)) handle(rec.up(sample(e)));
	};
	const onCancel = (e: PointerEvent) => {
		if (owned.delete(e.pointerId)) handle(rec.cancel(sample(e)));
	};
	root.addEventListener("pointerdown", onDown, { capture: true, passive: false });
	root.addEventListener("pointermove", onMove, { capture: true, passive: false });
	root.addEventListener("pointerup", onUp, true);
	root.addEventListener("pointercancel", onCancel, true);
	root.addEventListener("lostpointercapture", onCancel, true);
	return () => {
		cancel();
		root.removeEventListener("pointerdown", onDown, true);
		root.removeEventListener("pointermove", onMove, true);
		root.removeEventListener("pointerup", onUp, true);
		root.removeEventListener("pointercancel", onCancel, true);
		root.removeEventListener("lostpointercapture", onCancel, true);
	};
}
