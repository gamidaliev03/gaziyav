import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EffectElement } from "@/timeline";

beforeAll(async () => { await installOpenCutWasm(); });

test("set_effect edits the FX layer itself, resolves individual instances and undoes removal", async () => {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildEffectElement } = await import("@/timeline/element-utils");
	const { registerDefaultEffects } = await import("@/effects");
	const { mediaTimeFromSeconds } = await import("@/wasm");
	const { runTool } = await import("../tools");
	registerDefaultEffects();
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Synthetic FX", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "synthetic-fx", name: "Synthetic FX", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 1,
	} as unknown as import("@/project/types").TProject });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.timeline.insertElement({ element: buildEffectElement({ effectType: "studio.sharpen", startTime: mediaTimeFromSeconds({ seconds: 0 }) }), placement: { mode: "auto", trackType: "effect", newTrack: true } });
	const trackId = editor.scenes.getActiveScene().tracks.overlay.find((track) => track.type === "effect")!.id;
	const read = () => editor.scenes.getActiveScene().tracks.overlay.find((track) => track.id === trackId)?.elements[0] as EffectElement;
	const id = read().id;
	const fx = (effect: string, args: Record<string, unknown>) => runTool("set_effect", JSON.stringify({ id, effect, ...args }), new AbortController().signal);
	const edited = await fx("studio.sharpen", { params: { amount: 0.2 } });
	expect(edited.ok).toBe(true);
	expect(read().effects ?? []).toHaveLength(0);
	expect(read().params.amount).toBe(0.2);
	const stackedId = editor.timeline.addClipEffect({ trackId, elementId: id, effectType: "studio.sharpen" })!;
	expect((await fx("studio.sharpen", { remove: true })).ok).toBe(false); // the type alone is ambiguous now
	expect((await fx("", { remove: true })).ok).toBe(false);
	expect((await fx(stackedId, { params: { amount: 0.7 } })).ok).toBe(true);
	expect(read().params.amount).toBe(0.2);
	expect(read().effects?.[0].params.amount).toBe(0.7);
	expect((await fx(id.slice(0, 8), { remove: true })).ok).toBe(true);
	expect(read().effectType).toBeNull();
	expect(read().effects?.[0].id).toBe(stackedId);
	editor.command.undo();
	expect(read().effectType).toBe("studio.sharpen");
	expect(read().params.amount).toBe(0.2);
	expect(read().effects?.[0].params.amount).toBe(0.7);
});
