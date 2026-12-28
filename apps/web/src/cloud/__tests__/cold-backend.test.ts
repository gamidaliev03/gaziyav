import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { PointStatus } from "../client";

let point: typeof import("../client");
let hand: typeof import("@/generate/handover");
let previousStatus: PointStatus | null;
beforeAll(async () => {
	await installOpenCutWasm();
	point = await import("../client");
	hand = await import("@/generate/handover");
	previousStatus = point.usePoint.getState().status;
});
afterEach(() => point.usePoint.setState({ status: previousStatus }));

test("cold Media menus expose the active WaveSpeed operations before status is read", () => {
	point.usePoint.setState({ status: null });
	const menu = (type: string) => hand.handOptions([{ type }]).map(({ action }) => action);
	const coldImage = menu("image"), coldVideo = menu("video");
	point.usePoint.setState({ status: { connected: false, backend: "wavespeed", configured: false } });
	expect(menu("image")).toContain("talk");
	expect(menu("video")).toContain("motion");
	expect(coldImage).toEqual(menu("image"));
	expect(coldVideo).toEqual(menu("video"));
});

test("a cold start and an offline reply without a provider use the current generation backend, not an old job's provider", () => {
	for (const status of [null, { connected: false, problem: "offline" } as PointStatus]) {
		point.usePoint.setState({ status });
		expect(point.activePointBackend()).toBe("wavespeed");
	}
	// Explicit providers and old cards stay pinned; the default is only for a missing status.
	point.usePoint.setState({ status: { connected: true, backend: "modal" } });
	expect(point.activePointBackend()).toBe("modal");
});
