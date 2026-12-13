import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { setLanguage } from "@/i18n";
import { handleTileKey, setCurrentTile } from "@/keyboard/navigation";
import { neuralEffect } from "../catalog";
import {
	applyAiEffectTile,
	checkAiEffectEligibility,
	inspectAiEffect,
} from "../components/ai-tiles";
import { useNeuralSettings } from "../settings-store";

let core: typeof import("@/core");
let elementUtils: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	elementUtils = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
});

function setupEditorWithClip(kind: "video" | "image" | "none") {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p-ai", name: "AI Tile Test", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: {
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1080, height: 1920 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });

	if (kind !== "none") {
		const mediaId = `m-${kind}`;
		const file = new File([new Uint8Array([1, 2, 3])], kind === "video" ? "clip.mp4" : "photo.png", {
			type: kind === "video" ? "video/mp4" : "image/png",
		});
		editor.media.setAssets({
			assets: [{ id: mediaId, name: file.name, type: kind, file, duration: 5 }],
		});
		const built = elementUtils.buildElementFromMedia({
			mediaId,
			mediaType: kind,
			name: file.name,
			duration: wasm.mediaTimeFromSeconds({ seconds: 4 }),
			startTime: wasm.mediaTimeFromSeconds({ seconds: 0 }),
		});
		if (built.type !== "video" && built.type !== "image") {
			throw new Error(`Expected visual element, got ${built.type}`);
		}
		const element = { ...built, id: `el-${kind}` };
		const updatedScene = {
			...scene,
			tracks: {
				...scene.tracks,
				main: { ...scene.tracks.main, elements: [element] },
			},
		};
		editor.scenes.setScenes({ scenes: [updatedScene], activeSceneId: updatedScene.id });
		editor.selection.setSelectedElements({
			elements: [{ trackId: updatedScene.tracks.main.id, elementId: element.id }],
		});
	}

	return editor;
}

afterEach(() => {
	setLanguage("en");
	useNeuralSettings.setState({ picked: undefined, values: {} });
});

describe("UX-06: separate AI tile inspection from applying by keyboard", () => {
	test("Inspect reveals ai.upscale with scale 2 and zero apply calls; deliberate Apply calls stub once with scale 2", () => {
		const editor = setupEditorWithClip("video");
		const upscale2x = neuralEffect("ai.upscale2x")!;
		expect(upscale2x).toBeDefined();

		const revealed: string[] = [];
		const applied: Array<{ id: string; values: Record<string, unknown> }> = [];
		const announcements: string[] = [];

		const inspected = inspectAiEffect(upscale2x, {
			editor,
			reveal: (sectionId) => {
				revealed.push(sectionId);
				return true;
			},
			announce: (msg) => announcements.push(msg),
		});

		expect(inspected).toBe(true);
		expect(revealed).toEqual(["ai.upscale"]);
		expect(useNeuralSettings.getState().picked).toBe("upscale");
		expect(useNeuralSettings.getState().values.upscale?.scale).toBe("2");
		expect(applied).toEqual([]);
		expect(announcements).toEqual([]);

		// Deliberate Apply invokes the apply stub exactly once with scale 2
		const count = applyAiEffectTile(upscale2x, {
			editor,
			reveal: (sectionId) => {
				revealed.push(sectionId);
				return true;
			},
			apply: (id, values) => {
				applied.push({ id, values: { ...values } });
				return 1;
			},
			announce: (msg) => announcements.push(msg),
		});

		expect(count).toBe(1);
		expect(applied).toHaveLength(1);
		expect(applied[0].id).toBe("ai.upscale2x");
		expect(applied[0].values.scale).toBe("2");
	});

	test("unsupported photo selection receives a localized explanation and zero jobs on both Inspect and Apply", () => {
		const editor = setupEditorWithClip("image");
		const upscale2x = neuralEffect("ai.upscale2x")!;
		const revealed: string[] = [];
		const applied: string[] = [];
		const messagesEn: string[] = [];

		const eligEn = checkAiEffectEligibility(upscale2x, editor);
		expect(eligEn.ok).toBe(false);
		expect(
			inspectAiEffect(upscale2x, {
				editor,
				reveal: (s) => { revealed.push(s); return true; },
				announce: (m) => messagesEn.push(m),
			}),
		).toBe(false);
		expect(
			applyAiEffectTile(upscale2x, {
				editor,
				reveal: (s) => { revealed.push(s); return true; },
				apply: (id) => { applied.push(id); return 1; },
				announce: (m) => messagesEn.push(m),
			}),
		).toBe(0);

		expect(revealed).toEqual([]);
		expect(applied).toEqual([]);
		expect(messagesEn.length).toBe(2);
		expect(messagesEn[0]).toContain("video");
		expect(messagesEn[0].length).toBeLessThanOrEqual(72);

		// Russian localization
		setLanguage("ru");
		const eligRu = checkAiEffectEligibility(upscale2x, editor);
		expect(eligRu.ok).toBe(false);
		if (!eligRu.ok) {
			expect(eligRu.message).toContain("видео");
			expect(eligRu.message.length).toBeLessThanOrEqual(72);
		}
	});

	test("keyboard arrow navigation between 2x and 4x issues zero actions; Enter/i inspects and Shift+Enter applies", () => {
		const g = globalThis as { document?: unknown };
		const prevDoc = g.document;

		let activeElement: unknown = null;
		let inspect2xClicks = 0;
		let apply2xDoubleClicks = 0;
		let inspect4xClicks = 0;
		let apply4xDoubleClicks = 0;

		const makeTile = (left: number, onInspect: () => void, onApply: () => void) => {
			const inspectBtn = { click: onInspect };
			const tile: Record<string, unknown> = {
				isConnected: true,
				tabIndex: -1,
				style: { outline: "", outlineOffset: "" },
				hasAttribute: (name: string) => name === "data-tile-inspectable" || name === "tabindex",
				matches: (sel: string) => sel === "[data-asset-tile]",
				querySelector: (sel: string) => (sel === "[data-tile-inspect]" ? inspectBtn : null),
				closest: (sel: string) => (sel === "[data-panel]" ? panel : null),
				getBoundingClientRect: () => ({ left, top: 0, width: 80, height: 80 }),
				focus: () => { activeElement = tile; },
				scrollIntoView: () => {},
				addEventListener: () => {},
				removeEventListener: () => {},
				dispatchEvent: (ev: Event) => {
					if (ev.type === "dblclick") onApply();
					return true;
				},
			};
			return tile as unknown as HTMLElement;
		};

		const tiles: HTMLElement[] = [];
		const panel = {
			querySelectorAll: () => tiles,
		};

		const tile2x = makeTile(0, () => { inspect2xClicks++; }, () => { apply2xDoubleClicks++; });
		const tile4x = makeTile(100, () => { inspect4xClicks++; }, () => { apply4xDoubleClicks++; });
		tiles.push(tile2x, tile4x);

		g.document = {
			get activeElement() {
				return activeElement;
			},
			querySelector: () => panel,
			querySelectorAll: () => [panel],
		};

		try {
			// Focus 2x and move to 4x and back via Arrow keys: zero inspect, zero apply
			setCurrentTile(tile2x);
			const keyEv = (key: string, shiftKey = false) =>
				({
					key,
					shiftKey,
					metaKey: false,
					ctrlKey: false,
					altKey: false,
					preventDefault: () => {},
				}) as unknown as KeyboardEvent;

			expect(handleTileKey(keyEv("ArrowRight"))).toBe(true);
			expect(activeElement).toBe(tile4x);
			expect(handleTileKey(keyEv("ArrowLeft"))).toBe(true);
			expect(activeElement).toBe(tile2x);
			expect(inspect2xClicks).toBe(0);
			expect(apply2xDoubleClicks).toBe(0);
			expect(inspect4xClicks).toBe(0);
			expect(apply4xDoubleClicks).toBe(0);

			// Enter on AI tile invokes Inspect ONLY (never applies)
			expect(handleTileKey(keyEv("Enter"))).toBe(true);
			expect(inspect2xClicks).toBe(1);
			expect(apply2xDoubleClicks).toBe(0);

			// Explicit "i" key also invokes Inspect ONLY
			expect(handleTileKey(keyEv("i"))).toBe(true);
			expect(inspect2xClicks).toBe(2);
			expect(apply2xDoubleClicks).toBe(0);

			// Deliberate Shift+Enter applies once
			expect(handleTileKey(keyEv("Enter", true))).toBe(true);
			expect(apply2xDoubleClicks).toBe(1);
		} finally {
			setCurrentTile(null);
			g.document = prevDoc;
		}
	});
});
