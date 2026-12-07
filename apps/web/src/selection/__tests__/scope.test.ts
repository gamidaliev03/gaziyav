import { describe, expect, test } from "bun:test";
import { activateScope, clearActiveScope } from "@/selection/scope";

const scopeOf = (state: { n: number }) => ({
	hasSelection: () => state.n > 0,
	clear: () => {
		state.n = 0;
	},
});

describe("the scope Esc empties", () => {
	test("the newest scope first, the one below in its turn", () => {
		const media = { n: 1 };
		const timeline = { n: 1 };
		const stopMedia = activateScope({ entry: scopeOf(media) });
		const stopTimeline = activateScope({ entry: scopeOf(timeline) });
		expect(clearActiveScope()).toBe(true);
		expect(timeline.n).toBe(0);
		expect(media.n).toBe(1);
		stopTimeline();
		// the timeline's scope is gone: Esc reaches the Media's again
		expect(clearActiveScope()).toBe(true);
		expect(media.n).toBe(0);
		stopMedia();
		expect(clearActiveScope()).toBe(false);
	});

	test("a scope with nothing selected does not stop Esc from reaching the one below", () => {
		const media = { n: 0 };
		const timeline = { n: 1 };
		const stopMedia = activateScope({ entry: scopeOf(media) });
		const stopTimeline = activateScope({ entry: scopeOf(timeline) });
		expect(clearActiveScope()).toBe(true);
		expect(timeline.n).toBe(0);
		stopMedia();
		stopTimeline();
	});

	test("a scope that leaves keeps the one below untouched", () => {
		const media = { n: 1 };
		const timeline = { n: 1 };
		const stopMedia = activateScope({ entry: scopeOf(media) });
		const stopTimeline = activateScope({ entry: scopeOf(timeline) });
		stopTimeline();
		expect(clearActiveScope()).toBe(true);
		expect(media.n).toBe(0);
		expect(timeline.n).toBe(1);
		stopMedia();
	});
});
