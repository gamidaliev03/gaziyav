import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createGenScope, GenStage, type GenScopeStore, type StageItem } from "../gen-stage";

function makeItem(id: string, kind: StageItem["kind"], overrides: Partial<StageItem> = {}): StageItem {
	return {
		id,
		kind,
		url: `https://local.test/${id}.${kind === "audio" ? "wav" : kind === "video" ? "mp4" : "png"}`,
		name: `Take ${id}`,
		meta: `${kind} meta`,
		...overrides,
	};
}

/**
 * Wraps a real Zustand GenScopeStore so every selector invoked during a React 19 render
 * is verified against the useSyncExternalStore snapshot-stability contract:
 * calling selector(state) twice on unchanged state MUST return Object.is-identical snapshots.
 */
function assertStableRender(real: GenScopeStore): { html: string; selectorCount: number } {
	let selectorCount = 0;
	const wrapped = ((selector?: (s: ReturnType<GenScopeStore["getState"]>) => unknown) => {
		if (selector) {
			selectorCount++;
			const state = real.getState();
			const first = selector(state);
			const second = selector(state);
			expect(Object.is(first, second)).toBe(true);
			return first;
		}
		return real.getState();
	}) as GenScopeStore;
	Object.assign(wrapped, real);
	const html = renderToStaticMarkup(<GenStage scope={wrapped} />);
	return { html, selectorCount };
}

describe("GenStage compare mode & selector stability (UIST-111-01)", () => {
	test("0 -> 1 -> 2 -> 3 -> 2 image selection stays snapshot-stable and toggles compare cleanly", () => {
		const scope = createGenScope();
		scope.getState().put(makeItem("a", "image"));
		scope.getState().put(makeItem("b", "image"));
		scope.getState().put(makeItem("c", "image"));

		// 0 selected: shows first item in ChosenStage
		const zero = assertStableRender(scope);
		expect(zero.selectorCount).toBeGreaterThan(0);
		expect(zero.html).not.toContain('data-gen-stage="compare"');
		expect(zero.html).toContain('data-gen-stage="a"');

		// 1 selected: pick("one") sets chosen & selected=["a"]
		scope.getState().pick({ id: "a", how: "one" });
		const one = assertStableRender(scope);
		expect(one.html).not.toContain('data-gen-stage="compare"');
		expect(one.html).toContain('data-gen-stage="a"');

		// 2 selected: pick("toggle") enters 2-take compare with cached snapshots
		scope.getState().pick({ id: "b", how: "toggle" });
		expect(scope.getState().selected).toEqual(["a", "b"]);
		const two = assertStableRender(scope);
		expect(two.html).toContain('data-gen-stage="compare"');
		expect(two.html).toContain('data-gen-stage="a"');
		expect(two.html).toContain('data-gen-stage="b"');

		// 3 selected: exits compare to ChosenStage cleanly
		scope.getState().pick({ id: "c", how: "toggle" });
		expect(scope.getState().selected).toEqual(["a", "b", "c"]);
		const three = assertStableRender(scope);
		expect(three.html).not.toContain('data-gen-stage="compare"');
		expect(three.html).toContain('data-gen-stage="a"');

		// Back to 2 selected: re-enters compare cleanly
		scope.getState().pick({ id: "c", how: "toggle" });
		expect(scope.getState().selected).toEqual(["a", "b"]);
		const backToTwo = assertStableRender(scope);
		expect(backToTwo.html).toContain('data-gen-stage="compare"');
		expect(backToTwo.html).toContain('data-gen-stage="a"');
		expect(backToTwo.html).toContain('data-gen-stage="b"');
	});

	test("video and mixed image+video 2-take selections enter compare mode stably", () => {
		const scope = createGenScope();
		scope.getState().put(makeItem("v1", "video"));
		scope.getState().put(makeItem("v2", "video"));
		scope.getState().put(makeItem("img1", "image"));

		scope.getState().pick({ id: "v1", how: "one" });
		scope.getState().pick({ id: "v2", how: "toggle" });
		const videos = assertStableRender(scope);
		expect(videos.html).toContain('data-gen-stage="compare"');
		expect(videos.html).toContain('data-gen-stage="v1"');
		expect(videos.html).toContain('data-gen-stage="v2"');

		scope.getState().pick({ id: "v2", how: "toggle" });
		scope.getState().pick({ id: "img1", how: "toggle" });
		const mixed = assertStableRender(scope);
		expect(mixed.html).toContain('data-gen-stage="compare"');
		expect(mixed.html).toContain('data-gen-stage="v1"');
		expect(mixed.html).toContain('data-gen-stage="img1"');
	});

	test("2-take audio or mixed audio+image selection stays snapshot-stable and falls back to ChosenStage", () => {
		const scope = createGenScope();
		scope.getState().put(makeItem("au1", "audio"));
		scope.getState().put(makeItem("au2", "audio"));
		scope.getState().put(makeItem("img1", "image"));

		scope.getState().pick({ id: "au1", how: "one" });
		scope.getState().pick({ id: "au2", how: "toggle" });
		const twoAudio = assertStableRender(scope);
		expect(twoAudio.html).not.toContain('data-gen-stage="compare"');
		expect(twoAudio.html).toContain('data-gen-stage="au1"');

		scope.getState().choose("au2");
		const chosenSecond = assertStableRender(scope);
		expect(chosenSecond.html).not.toContain('data-gen-stage="compare"');
		expect(chosenSecond.html).toContain('data-gen-stage="au2"');

		scope.getState().pick({ id: "au2", how: "toggle" });
		scope.getState().pick({ id: "img1", how: "toggle" });
		const audioPlusImage = assertStableRender(scope);
		expect(audioPlusImage.html).not.toContain('data-gen-stage="compare"');
	});

	test("changing chosen take, updating item metadata, and deleting a selected take keep state coherent", () => {
		const scope = createGenScope();
		scope.getState().put(makeItem("a", "image", { meta: "1024x1024" }));
		scope.getState().put(makeItem("b", "image", { meta: "1024x1024" }));
		scope.getState().put(makeItem("c", "image", { meta: "1024x1024" }));

		// Select a + b and switch chosen while comparing
		scope.getState().pick({ id: "a", how: "one" });
		scope.getState().pick({ id: "b", how: "toggle" });
		scope.getState().choose("b");
		expect(scope.getState().chosen).toBe("b");
		expect(scope.getState().selected).toEqual(["a", "b"]);

		// Metadata update via put() keeps compare active and reflects fresh metadata
		scope.getState().put(makeItem("b", "image", { name: "Take b refined", meta: "2048x2048 · 0:04" }));
		expect(scope.getState().chosen).toBe("b");
		expect(scope.getState().selected).toEqual(["a", "b"]);
		const updated = assertStableRender(scope);
		expect(updated.html).toContain('data-gen-stage="compare"');
		expect(updated.html).toContain("Take b refined");
		expect(updated.html).toContain("2048x2048 · 0:04");

		// Deleting one of the selected takes exits compare cleanly to the surviving chosen take
		scope.getState().drop("a");
		expect(scope.getState().selected).toEqual(["b"]);
		expect(scope.getState().chosen).toBe("b");
		const afterDropA = assertStableRender(scope);
		expect(afterDropA.html).not.toContain('data-gen-stage="compare"');
		expect(afterDropA.html).toContain('data-gen-stage="b"');

		// Re-compare b + c, then drop chosen b -> chosen resets to null and ChosenStage falls back to c
		scope.getState().pick({ id: "c", how: "toggle" });
		expect(assertStableRender(scope).html).toContain('data-gen-stage="compare"');
		scope.getState().drop("b");
		expect(scope.getState().chosen).toBeNull();
		expect(scope.getState().selected).toEqual(["c"]);
		const afterDropB = assertStableRender(scope);
		expect(afterDropB.html).not.toContain('data-gen-stage="compare"');
		expect(afterDropB.html).toContain('data-gen-stage="c"');
	});

	test("empty stage renders cleanly without throwing", () => {
		const scope = createGenScope();
		const empty = assertStableRender(scope);
		expect(empty.html).toContain('data-gen-stage=""');
	});
});
