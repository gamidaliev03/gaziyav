import { expect, test } from "bun:test";
import { onOpenCutDirector } from "@/agent/director/open";
import { presentPlan, queuePlan } from "../pending-plan";

test("send the startup brief only once, to its project, and discard it on a fresh start", () => {
	const old = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
	const calls: unknown[] = [];
	const off = onOpenCutDirector((ids, brief) => calls.push({ ids, brief }));
	try {
		queuePlan({ project: "studio", ids: ["take"], brief: "Keep one" });
		presentPlan("different");
		expect(calls).toEqual([]);
		presentPlan("studio");
		presentPlan("studio");
		expect(calls).toEqual([{ ids: ["take"], brief: "Keep one" }]);
		queuePlan({ project: "studio", ids: [], brief: "discard" });
		queuePlan(null);
		presentPlan("studio");
		expect(calls).toHaveLength(1);
	} finally {
		off();
		queuePlan(null);
		if (old) Object.defineProperty(globalThis, "window", old);
		else Reflect.deleteProperty(globalThis, "window");
	}
});
