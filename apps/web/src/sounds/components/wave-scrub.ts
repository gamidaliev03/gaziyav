// The pointer on a row's wave strip, without the page around it (so it can be tested as it is): a press plays from
// that point at once, the pointer held and moved scrubs — one jump per frame, to the latest point —, the release
// leaves the sound playing from the last point. A finger waits: a tap listens (through its click), a swipe up or
// down scrolls the list, only a move along the strip scrubs.
import { waveFraction } from "./wave-seek";

/** A finger must travel this far along the strip before it scrubs. */
export const TOUCH_SLOP_PX = 6;

/** What the strip's handlers read of a pointer event. */
export interface ScrubPointer {
	type: string;
	pointerId: number;
	pointerType: string;
	button: number;
	buttons: number;
	clientX: number;
}

/** What the strip gives the scrub: its place on screen now, the jump, and the page's clock. */
export interface ScrubHost {
	rect(): { left: number; width: number };
	seek(fraction: number): void;
	/** Keeps the pointer's moves coming to the strip when it leaves it. */
	capture(pointerId: number): void;
	frame(run: () => void): number;
	cancelFrame(id: number): void;
	/** Runs after the events of this moment (the click of a press comes right after its release). */
	later(run: () => void): void;
}

export function createScrub(host: ScrubHost) {
	// The pointer held on the strip: the point to jump to on the next frame, and whether it scrubs yet (a finger waits).
	let held: { pointer: number; x: number; live: boolean; frame: number; next: number | null } | null = null;
	// A click that came from a mouse press was answered on the press; any other click (a tap, a key, a script) seeks itself.
	let answered = false;
	const at = (clientX: number) => {
		const { left, width } = host.rect();
		return waveFraction(clientX, left, width);
	};
	return {
		down(event: ScrubPointer) {
			if (event.button !== 0) return;
			const touch = event.pointerType === "touch";
			if (held) host.cancelFrame(held.frame);
			held = { pointer: event.pointerId, x: event.clientX, live: !touch, frame: 0, next: null };
			if (touch) return;
			host.capture(event.pointerId);
			answered = true;
			host.seek(at(event.clientX));
		},
		move(event: ScrubPointer) {
			const h = held;
			if (!h || h.pointer !== event.pointerId) return;
			if (!h.live) {
				if (Math.abs(event.clientX - h.x) < TOUCH_SLOP_PX) return;
				h.live = true;
				answered = true;
				host.capture(event.pointerId);
			} else if (event.pointerType === "mouse" && !(event.buttons & 1)) return;
			// one jump per frame, to the latest point
			const waiting = h.next !== null;
			h.next = at(event.clientX);
			if (waiting) return;
			h.frame = host.frame(() => {
				if (held !== h || h.next === null) return;
				const to = h.next;
				h.next = null;
				host.seek(to);
			});
		},
		/** pointerup, pointercancel and a lost capture. */
		up(event: ScrubPointer) {
			const h = held;
			if (!h || h.pointer !== event.pointerId) return;
			host.cancelFrame(h.frame);
			held = null;
			// the last point under the pointer, if its frame had not come yet (a cancelled touch is the list scrolling)
			if (h.next !== null && event.type !== "pointercancel") host.seek(h.next);
			// the click of this press comes right after the release; nothing later is taken for it
			host.later(() => {
				if (!held) answered = false;
			});
		},
		click(event: { clientX: number }) {
			if (answered) {
				answered = false;
				return;
			}
			host.seek(at(event.clientX));
		},
		/** Whether the pointer is held on the strip now. */
		holding: () => held !== null,
	};
}
