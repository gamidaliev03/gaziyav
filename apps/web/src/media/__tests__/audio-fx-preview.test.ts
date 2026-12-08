import { describe, expect, test } from "bun:test";
import { AudioFxPreview, type AudioFxRequest } from "@/media/audio-fx-preview";

function delayedEffect(key: string, { elementId = "clip", source = "source", chain = "gate" } = {}) {
	const result = Promise.withResolvers<File>();
	const request: AudioFxRequest = { key, elementId, source, chain, name: "Clip", render: () => result.promise };
	return {
		request,
		finish: () => result.resolve(new File([key], `${key}.wav`)),
		fail: () => result.reject(new Error(key)),
	};
}

function previewFixture() {
	const status = new Map<string, { applying: boolean; error: unknown }>();
	let updates = 0;
	const preview = new AudioFxPreview(
		({ elementId }, applying, error) => status.set(elementId, { applying, error }),
		() => { updates++; },
		0,
	);
	return { preview, status, updates: () => updates };
}

describe("audio effect preview", () => {
	test("late renders cannot change playback, waveform or status after a newer edit", async () => {
		const { preview, status, updates } = previewFixture();
		const initial = delayedEffect("initial");
		const superseded = delayedEffect("superseded");
		const current = delayedEffect("current");
		preview.sync([initial.request]);
		initial.finish();
		await preview.render(initial.request);
		preview.sync([superseded.request]);
		const oldRender = preview.render(superseded.request);
		preview.sync([current.request]);
		expect(preview.playing("clip", "current")?.key).toBe("initial");
		expect(status.get("clip")?.applying).toBe(true);
		superseded.finish();
		await oldRender;
		expect(preview.playing("clip", "current")?.key).toBe("initial");
		expect(status.get("clip")?.applying).toBe(true);
		expect(updates()).toBe(1);
		await new Promise((resolve) => setTimeout(resolve, 0));
		current.finish();
		await preview.render(current.request);
		expect(preview.playing("clip", "current")?.key).toBe("current");
		expect(status.get("clip")?.applying).toBe(false);
		expect(updates()).toBe(2);
	});

	test("disabling all effects clears pending status and ignores a late error", async () => {
		const { preview, status, updates } = previewFixture();
		const removed = delayedEffect("removed");
		preview.sync([removed.request]);
		const render = preview.render(removed.request);
		preview.sync([]);
		expect(preview.playing("clip")).toBeNull();
		expect(status.get("clip")).toEqual({ applying: false, error: undefined });
		removed.fail();
		await expect(render).rejects.toThrow("removed");
		expect(status.get("clip")).toEqual({ applying: false, error: undefined });
		expect(updates()).toBe(0);
	});

	test("a chain or source change drops the previous sound, and undo reuses its exact cached render", async () => {
		const { preview, status } = previewFixture();
		const original = delayedEffect("original");
		const withoutGate = delayedEffect("remaining", { chain: "denoise" });
		const relinked = delayedEffect("relinked", { source: "replacement" });
		preview.sync([original.request]);
		original.finish();
		await preview.render(original.request);

		preview.sync([withoutGate.request]);
		expect(preview.playing("clip", "remaining")).toBeNull();
		preview.sync([original.request]);
		expect(preview.playing("clip")?.key).toBe("original");
		expect(status.get("clip")?.applying).toBe(false);
		preview.sync([relinked.request]);
		expect(preview.playing("clip", "relinked")).toBeNull();
		preview.sync([]);
	});

	test("two live clips and an export share a render while their statuses stay independent", async () => {
		const { preview, status } = previewFixture();
		const effect = delayedEffect("shared");
		const other = { ...effect.request, elementId: "other", render: () => Promise.reject(new Error("unexpected second render")) };
		preview.sync([effect.request, other]);
		expect(status.get("other")?.applying).toBe(true);
		preview.sync([other]);
		const exportRender = preview.render(effect.request);
		effect.finish();
		const result = await exportRender;
		expect(preview.playing("clip")).toBeNull();
		expect(preview.playing("other")).toBe(result);
		expect(status.get("clip")?.applying).toBe(false);
		expect(status.get("other")?.applying).toBe(false);
	});

	test("an export retry of the live settings can refresh playback after a preview error", async () => {
		const { preview, status, updates } = previewFixture();
		const attempt = delayedEffect("live");
		const retry = delayedEffect("live");
		const request = { ...attempt.request, render: () => attempt.request.render() };
		preview.sync([request]);
		const failed = preview.render(request);
		attempt.fail();
		await expect(failed).rejects.toThrow("live");
		expect(status.get("clip")?.error).toBeInstanceOf(Error);
		retry.finish();
		const result = await preview.render(retry.request);
		expect(preview.playing("clip")).toBe(result);
		expect(status.get("clip")?.error).toBeUndefined();
		expect(updates()).toBe(1);
	});
});
