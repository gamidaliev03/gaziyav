import { expect, test } from "bun:test";
import { deviceClass, subscribeDeviceClass, type DeviceClass } from "../device-class";

function withPhone(check: (device: ReturnType<typeof viewport>) => void) {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
	const device = viewport();
	Object.defineProperty(globalThis, "window", { configurable: true, value: device.view });
	try {
		check(device);
	} finally {
		if (previous) Object.defineProperty(globalThis, "window", previous);
		else Reflect.deleteProperty(globalThis, "window");
	}
}

function viewport() {
	const pointer = Object.assign(new EventTarget(), { matches: true });
	const frames = new Map<number, FrameRequestCallback>();
	let id = 0;
	const view = Object.assign(new EventTarget(), {
		screen: { width: 390, height: 844 },
		innerWidth: 390,
		innerHeight: 844,
		matchMedia: (query: string) => query === "(pointer: coarse)" ? pointer : { matches: false },
		requestAnimationFrame(fn: FrameRequestCallback) {
			frames.set(id, fn);
			return id++;
		},
		cancelAnimationFrame: (ticket: number) => frames.delete(ticket),
	});
	return {
		view, frames,
		change(coarse: boolean) {
			pointer.matches = coarse;
			pointer.dispatchEvent(new Event("change"));
		},
		paint() {
			const pending = [...frames.values()];
			frames.clear();
			for (const run of pending) run(0);
		},
	};
}

test("rotation skips a transient desktop layout that would cancel a phone export", () => {
	withPhone(({ view, change, paint, frames }) => {
		const layouts: DeviceClass[] = [];
		const off = subscribeDeviceClass(() => { layouts.push(deviceClass()); });
		try {
			expect(deviceClass()).toBe("phone");
			change(false);
			view.screen = { width: 844, height: 390 };
			view.innerWidth = 844;
			view.innerHeight = 390;
			view.dispatchEvent(new Event("resize"));
			change(true);
			expect(frames.size).toBe(1);
			paint();
			// A single desktop snapshot would unmount MovieExport and cancel the render.
			expect(layouts).not.toContain("desktop");
			expect(deviceClass()).toBe("phone");
			change(false);
			paint();
			expect(deviceClass()).toBe("desktop");
		} finally {
			off();
		}
	});
});

test("a pending resize from the old view cannot notify the next one", () => {
	withPhone(({ view, frames, paint }) => {
		const leave = subscribeDeviceClass(() => {});
		view.dispatchEvent(new Event("resize"));
		const stale = [...frames.values()][0];
		leave();
		expect(stale).toBeFunction();
		expect(frames.size).toBe(0);
		let calls = 0;
		const off = subscribeDeviceClass(() => { calls++; });
		try {
			const initial = calls;
			view.dispatchEvent(new Event("resize"));
			stale(0);
			expect(calls).toBe(initial);
			expect(frames.size).toBe(1);
			paint();
			expect(calls).toBe(initial + 1);
		} finally {
			off();
		}
	});
});
