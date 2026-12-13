import { afterEach, beforeEach, expect, test } from "bun:test";
import { finger, press, scrubFixture, t } from "./playhead-fixture";

let f: Awaited<ReturnType<typeof scrubFixture>>;
beforeEach(async () => { f = await scrubFixture(); });
afterEach(() => f.restore());

test("Esc cancels a playhead drag, restores its start time and releases scrubbing", () => {
	f.controller.onPlayheadMouseDown(press(50));
	f.fire("mousemove", 150);
	expect(f.seeks).toEqual([t(3)]);
	expect(f.scrubbing).toEqual([true]);
	expect(f.controller.isActive).toBe(true);
	expect(f.controller.canAutoScroll).toBe(true);
	expect(f.cancelInteraction()).toBe(true);
	expect(f.seeks).toEqual([t(3), t(1)]);
	expect(f.scrubbing).toEqual([true, false]);
	expect(f.controller.isActive).toBe(false);
	expect(f.hasListeners()).toBe(false);
});

test("a right-click on the playhead does not seek or start a scrub", () => {
	f.controller.onPlayheadMouseDown(press(250, 2));
	expect(f.seeks).toEqual([]);
	expect(f.scrubbing).toEqual([]);
	expect(f.controller.isActive).toBe(false);
	expect(f.hasListeners()).toBe(false);
});

test("a playhead drag commits the release position when it is past the last move", () => {
	f.controller.onPlayheadMouseDown(press(50));
	f.fire("mousemove", 150);
	f.fire("mouseup", 250);
	expect(f.seeks.at(-1)).toBe(t(5));
	expect(f.views).toEqual([t(5)]);
});

test("pressing the handle two frames before a cut, even off-centre, stays on this frame", () => {
	f.config.isSnappingEnabled = () => true;
	f.config.getSceneBookmarks = () => [{ time: t(32 / 30) }];
	f.controller.onPlayheadMouseDown(press(53));
	f.fire("mousemove", 53); // vertical movement only
	f.fire("mouseup", 53);
	expect(f.seeks).toEqual([]);
	expect(f.views).toEqual([]);
	expect(f.scrubbing).toEqual([true, false]);
});

test("the unrounded frame anchors a handle drag, even after scrolling and at fractional FPS", () => {
	const start = t(3603.6); // frame 108000 at 30000/1001
	f.config.getActiveProjectFps = () => ({ numerator: 30_000, denominator: 1001 });
	f.config.duration = t(7200);
	f.config.getCurrentTime = () => start;
	f.config.zoomLevel = 0.2;
	f.ruler.left = -35_808.75;
	f.controller.onPlayheadMouseDown(press(231));
	f.fire("mousemove", 232); // 1 px = 2.997 frames
	expect(f.seeks).toEqual([start + 3 * 4004]);
	f.ruler.left -= 1;
	f.fire("mousemove", 232);
	expect(f.seeks.at(-1)).toBe(start + 6 * 4004);
	f.fire("mouseup", 233);
	expect(f.views).toEqual([start + 9 * 4004]);
});

test("releasing without a move event uses the grab offset, clamps at both ends, and seeks once", () => {
	for (const x of [104, -50, 1100]) {
		f.controller.onPlayheadMouseDown(press(54));
		f.fire("mouseup", x);
	}
	expect(f.views).toEqual([t(2), t(0), t(20)]);
	expect(f.seeks).toEqual(f.views);
});

test("a ruler click seeks absolutely without snapping to a nearby cut or duplicating the final seek", () => {
	f.config.isSnappingEnabled = () => true;
	f.config.getSceneBookmarks = () => [{ time: t(2) }];
	f.controller.onRulerMouseDown(press(97));
	f.fire("mousemove", 97);
	f.fire("mouseup", 97);
	expect(f.views).toEqual([t(2) - 8000]);
	expect(f.seeks).toEqual([t(2) - 8000, t(2) - 8000]);
});

test("a finger grabbing the larger target owns its scrub until release, without mouse edge scrolling", () => {
	f.controller.onPlayheadPointerDown(finger(67));
	expect(f.controller.canAutoScroll).toBe(false);
	f.fire("pointermove", 68, 7); // tiny contact jitter
	f.fire("pointermove", 150, 8);
	f.fire("pointerup", 150, 8);
	expect(f.seeks).toEqual([]);
	expect(f.controller.isActive).toBe(true);
	f.fire("pointermove", 117, 7);
	expect(f.seeks).toEqual([t(2)]);
	f.fire("pointerup", 167, 7);
	f.fire("lostpointercapture", 167, 7);
	expect(f.views).toEqual([t(3)]);
	expect(f.seeks).toEqual([t(2), t(3)]);
	expect(f.scrubbing).toEqual([true, false]);
	expect(f.hasListeners()).toBe(false);
});

for (const reason of ["pointercancel", "lostpointercapture", "blur"]) {
	test(`${reason} cancels touch and ignores a late release`, () => {
		f.controller.onPlayheadPointerDown(finger(50));
		f.fire("pointermove", 100, 7);
		f.fire(reason, 100, 7);
		f.fire("pointerup", 150, 7);
		expect(f.seeks).toEqual([t(2), t(1)]);
		expect(f.views).toEqual([]);
		expect(f.scrubbing).toEqual([true, false]);
		expect(f.hasListeners()).toBe(false);
	});
}

test("a tap in the extra touch margin still picks a nearby frame on the ruler", () => {
	f.controller.onPlayheadPointerDown(finger(65));
	f.fire("pointerup", 65, 7);
	expect(f.seeks).toEqual([t(1.3)]);
	expect(f.views).toEqual([t(1.3)]);
});

test("a failed pointer capture never starts a session or alters playback", () => {
	const event = finger(50);
	event.currentTarget.setPointerCapture = () => { throw new Error("Pointer already gone"); };
	f.controller.onPlayheadPointerDown(event);
	expect(f.controller.isActive).toBe(false);
	expect(f.seeks).toEqual([]);
	expect(f.scrubbing).toEqual([]);
	expect(f.hasListeners()).toBe(false);
});

test("a timeline without material has no scrub session", () => {
	f.config.duration = t(0);
	f.controller.onPlayheadMouseDown(press(0));
	f.controller.onRulerMouseDown(press(100));
	expect(f.hasListeners()).toBe(false);
	expect(f.scrubbing).toEqual([]);
	expect(f.seeks).toEqual([]);
});
