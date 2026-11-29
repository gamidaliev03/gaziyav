// The pointer on a row's wave strip: a press plays from that point, the pointer held and moved scrubs (one jump per
// frame, to the latest point), the release keeps the last point; a finger taps to listen and only scrubs once it has
// moved along the strip; the click that follows a press is not a second jump.
import { beforeEach, describe, expect, test } from "bun:test";
import { createScrub, type ScrubPointer, TOUCH_SLOP_PX } from "@/sounds/components/wave-scrub";

let seeks: number[] = [];
let captured: number[] = [];
let frames: Array<(() => void) | null> = [];
let laters: Array<() => void> = [];
const host = {
	// the strip: 100 px wide from x = 200
	rect: () => ({ left: 200, width: 100 }),
	seek: (fraction: number) => void seeks.push(Math.round(fraction * 1000) / 1000),
	capture: (pointer: number) => void captured.push(pointer),
	frame: (run: () => void) => frames.push(run),
	cancelFrame: (id: number) => {
		if (id > 0) frames[id - 1] = null;
	},
	later: (run: () => void) => void laters.push(run),
};
/** The page's next frame, then the events queued behind this moment. */
const frame = () => {
	const run = frames;
	frames = [];
	for (const fn of run) fn?.();
};
const settle = () => {
	for (const fn of laters.splice(0)) fn();
};
const ev = (type: string, clientX: number, over: Partial<ScrubPointer> = {}): ScrubPointer => ({ type, clientX, pointerId: 1, pointerType: "mouse", button: 0, buttons: type === "pointerup" ? 0 : 1, ...over });
let scrub = createScrub(host);

beforeEach(() => {
	seeks = [];
	captured = [];
	frames = [];
	laters = [];
	scrub = createScrub(host);
});

describe("a mouse on the wave", () => {
	test("a click at 60 %: one jump, on the press — the click after it is not a second one", () => {
		scrub.down(ev("pointerdown", 260));
		expect(seeks).toEqual([0.6]);
		expect(captured).toEqual([1]);
		scrub.up(ev("pointerup", 260));
		scrub.click({ clientX: 260 });
		settle();
		expect(seeks).toEqual([0.6]);
		expect(scrub.holding()).toBe(false);
	});

	test("held and moved: one jump per frame, to where the pointer is now", () => {
		scrub.down(ev("pointerdown", 220));
		scrub.move(ev("pointermove", 230));
		scrub.move(ev("pointermove", 240));
		scrub.move(ev("pointermove", 250));
		expect(seeks).toEqual([0.2]);
		frame();
		expect(seeks).toEqual([0.2, 0.5]);
		scrub.move(ev("pointermove", 285));
		frame();
		expect(seeks).toEqual([0.2, 0.5, 0.85]);
		// nothing moved: the next frame asks for nothing
		frame();
		expect(seeks.length).toBe(3);
	});

	test("released before the frame came: the last point is still taken, once", () => {
		scrub.down(ev("pointerdown", 220));
		scrub.move(ev("pointermove", 290));
		scrub.up(ev("pointerup", 290));
		frame();
		scrub.click({ clientX: 290 });
		settle();
		expect(seeks).toEqual([0.2, 0.9]);
	});

	test("dragged past the ends of the strip: the start and the end of the sound", () => {
		scrub.down(ev("pointerdown", 250));
		scrub.move(ev("pointermove", 900));
		frame();
		scrub.move(ev("pointermove", -40));
		frame();
		expect(seeks).toEqual([0.5, 1, 0]);
	});

	test("the pointer passing over the strip without a button does nothing; neither does the right button", () => {
		scrub.move(ev("pointermove", 250, { buttons: 0 }));
		scrub.down(ev("pointerdown", 250, { button: 2, buttons: 2 }));
		frame();
		expect(seeks).toEqual([]);
		expect(scrub.holding()).toBe(false);
		// a press whose release was lost outside the window: later passes without the button are not a scrub
		scrub.down(ev("pointerdown", 210));
		scrub.move(ev("pointermove", 280, { buttons: 0 }));
		frame();
		expect(seeks).toEqual([0.1]);
	});

	test("the release is reported three ways (up, lost capture): the last point is taken once", () => {
		scrub.down(ev("pointerdown", 220));
		scrub.move(ev("pointermove", 270));
		scrub.up(ev("pointerup", 270));
		scrub.up(ev("lostpointercapture", 270));
		frame();
		expect(seeks).toEqual([0.2, 0.7]);
	});

	test("a click that no press came before (a script, a key) seeks by itself — also after an earlier press", () => {
		scrub.click({ clientX: 275 });
		expect(seeks).toEqual([0.75]);
		scrub.down(ev("pointerdown", 220));
		scrub.up(ev("pointerup", 220));
		// that press's own click never came (released elsewhere)
		settle();
		scrub.click({ clientX: 240 });
		expect(seeks).toEqual([0.75, 0.2, 0.4]);
	});

	test("a double-click: two presses, two jumps to the same point, no third from the clicks", () => {
		for (let i = 0; i < 2; i++) {
			scrub.down(ev("pointerdown", 250));
			scrub.up(ev("pointerup", 250));
			scrub.click({ clientX: 250 });
		}
		settle();
		expect(seeks).toEqual([0.5, 0.5]);
	});
});

describe("a finger on the wave", () => {
	const touch = { pointerType: "touch", pointerId: 7 };

	test("a tap listens from that point (through its click), not on the touch itself", () => {
		scrub.down(ev("pointerdown", 260, touch));
		expect(seeks).toEqual([]);
		expect(captured).toEqual([]);
		scrub.up(ev("pointerup", 260, touch));
		scrub.click({ clientX: 260 });
		expect(seeks).toEqual([0.6]);
	});

	test("a swipe up or down (the list scrolls): the touch is cancelled, nothing plays", () => {
		scrub.down(ev("pointerdown", 260, touch));
		scrub.move(ev("pointermove", 260 + TOUCH_SLOP_PX - 2, touch));
		scrub.up(ev("pointercancel", 262, touch));
		frame();
		settle();
		expect(seeks).toEqual([]);
	});

	test("moved along the strip: it scrubs from there on, and the strip keeps the finger", () => {
		scrub.down(ev("pointerdown", 220, touch));
		scrub.move(ev("pointermove", 223, touch));
		expect(captured).toEqual([]);
		scrub.move(ev("pointermove", 250, touch));
		expect(captured).toEqual([7]);
		frame();
		scrub.move(ev("pointermove", 280, touch));
		frame();
		scrub.up(ev("pointerup", 280, touch));
		expect(seeks).toEqual([0.5, 0.8]);
	});

	test("another finger does not move the first one's scrub", () => {
		scrub.down(ev("pointerdown", 220, touch));
		scrub.move(ev("pointermove", 260, touch));
		scrub.move(ev("pointermove", 290, { pointerType: "touch", pointerId: 9 }));
		frame();
		expect(seeks).toEqual([0.6]);
	});
});
