import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ShortcutKey } from "@/actions/keybinding";
import { assignInDraft, clearInDraft, getTabActions } from "@/actions/keybindings/shortcuts-editor";
import { getPresetBindings } from "@/actions/keybindings/presets";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { setLanguage } from "@/i18n";
import { PreviewViewportProvider } from "../preview-viewport";
import {
	formatToolbarHint,
	formatZoomHint,
	getShortcutLabelFromMap,
	PreviewToolbar,
} from "../toolbar";

let core: typeof import("@/core");
let sourceStore: typeof import("@/components/editor/panels/assets/source/source-store");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	sourceStore = await import("@/components/editor/panels/assets/source/source-store");
});

function setupProject() {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p-tb", name: "Toolbar Test", createdAt: new Date(0), updatedAt: new Date(0) },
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
	return editor;
}

const TEST_VIEWPORT: React.ComponentProps<typeof PreviewViewportProvider>["value"] = {
	canPan: false,
	isAtFit: true,
	isAtActualSize: false,
	isPanning: false,
	sceneHeight: 640,
	sceneLeft: 0,
	sceneTop: 0,
	sceneWidth: 360,
	viewportHeight: 640,
	zoomPercent: 100,
	canvasToOverlay: ({ canvasX, canvasY }) => ({ x: canvasX, y: canvasY }),
	fitToScreen: () => {},
	getDisplayScale: () => ({ x: 1, y: 1 }),
	handlePanPointerDown: () => false,
	handlePanPointerMove: () => false,
	handlePanPointerUp: () => false,
	positionToOverlay: ({ positionX, positionY }) => ({ x: positionX, y: positionY }),
	panByScreenDelta: () => {},
	resetPan: () => {},
	scaleZoom: () => {},
	screenPixelsToLogicalThreshold: ({ screenPixels }) => ({ x: screenPixels, y: screenPixels }),
	screenToCanvas: () => null,
	setActualSize: () => {},
	setViewportPercent: () => {},
	zoomIn: () => {},
	zoomOut: () => {},
};

function renderToolbar(props?: { isFullscreen?: boolean }) {
	return renderToStaticMarkup(
		<PreviewViewportProvider value={TEST_VIEWPORT}>
			<PreviewToolbar isFullscreen={props?.isFullscreen} onToggleFullscreen={() => {}} />
		</PreviewViewportProvider>,
	);
}

afterEach(() => {
	setLanguage("en");
	useKeybindingsStore.getState().applyPreset("capcut");
	sourceStore.useSourceStore.setState({ assetId: null, playing: false });
});

describe("UX-02: player toolbar container query layout", () => {
	test("places the named ptb container on an unpadded outer element separate from the responsive inner grid", () => {
		setupProject();
		const html = renderToolbar();

		// Outer wrapper establishes @container/ptb without padding or @max queries on itself
		const outerMatch = html.match(/<div class="([^"]+)" data-player-bar-container="">/);
		expect(outerMatch).not.toBeNull();
		const outerClass = outerMatch?.[1] ?? "";
		expect(outerClass).toContain("@container/ptb");
		expect(outerClass).not.toContain("@max-");
		expect(outerClass).not.toMatch(/\bpx-\d/);

		// Inner grid consumes @max-[31rem]/ptb (496px) and @max-[24rem]/ptb (384px) against the outer container
		const innerMatch = html.match(/<div class="([^"]+)" data-player-bar="">/);
		expect(innerMatch).not.toBeNull();
		const innerClass = innerMatch?.[1] ?? "";
		expect(innerClass).not.toContain("@container/ptb");
		expect(innerClass).toContain("grid-cols-[1fr_auto_1fr]");
		expect(innerClass).toContain("@max-[31rem]/ptb:px-2");
		expect(innerClass).toContain("@max-[24rem]/ptb:grid-cols-[auto_1fr_auto]");
		expect(innerClass).toContain("@max-[24rem]/ptb:gap-1");
		expect(innerClass).toContain("@max-[24rem]/ptb:px-1");

		// Loop hides below 24rem (384px), Markup hides below 20rem (320px), Play and Full Screen stay visible
		expect(html).toContain("@max-[24rem]/ptb:hidden");
		expect(html).toContain("@max-[20rem]/ptb:hidden");
		expect(html).toContain("data-play-toggle=\"\"");
		expect(html).toContain("data-fullscreen-toggle=\"\"");

		// Accessible fallback overflow control appears when controls fold below 24rem
		expect(html).toContain("data-player-bar-overflow=\"\"");
		expect(html).toContain("@max-[24rem]/ptb:inline-flex");
	});
});

describe("UX-03: dynamic active playback shortcuts in the toolbar", () => {
	test("formats localized action labels and shortcut tokens independently, omitting empty parentheses", () => {
		expect(formatToolbarHint({ label: "Play", shortcut: "Space" })).toBe("Play (Space)");
		expect(formatToolbarHint({ label: "Play", shortcut: "" })).toBe("Play");
		expect(formatToolbarHint({ label: "Воспроизвести", shortcut: "Пробел" })).toBe("Воспроизвести (Пробел)");
		expect(
			formatZoomHint({ zoomLabel: "Zoom", valueLabel: "Fit", zoomInLabel: "zoom in", shortcut: "⌥⇧=" }),
		).toBe("Zoom: Fit · zoom in ⌥⇧=");
		expect(
			formatZoomHint({ zoomLabel: "Zoom", valueLabel: "Fit", zoomInLabel: "zoom in", shortcut: "" }),
		).toBe("Zoom: Fit");
	});

	test("reflects live remap, unbind, default restore, language switch, and source vs timeline play states", () => {
		setupProject();
		const store = useKeybindingsStore.getState();

		// Default (EN): Space for Play, ⌘L for Loop
		const defaultEn = renderToolbar();
		expect(defaultEn).toContain('title="Play (Space)"');
		expect(defaultEn).toContain('title="Loop playback (⌘L)"');

		// Default (RU): localized verb + localized Space
		setLanguage("ru");
		const defaultRu = renderToolbar();
		expect(defaultRu).toContain('title="Воспроизвести (Пробел)"');
		expect(defaultRu).toContain('title="Повтор воспроизведения (⌘L)"');
		setLanguage("en");

		// Remap toggle-play to "p" through shortcuts-editor draft + saveKeymap
		const remapped = assignInDraft({
			keymap: useKeybindingsStore.getState().keybindings,
			key: "p" as ShortcutKey,
			action: "toggle-play",
		});
		store.saveKeymap({ preset: "capcut", keybindings: remapped });
		const afterRemap = renderToolbar();
		expect(afterRemap).toContain('title="Play (P)"');
		expect(afterRemap).not.toContain('title="Play (Space)"');

		// Source clip playing selects Pause with the remapped key
		sourceStore.useSourceStore.setState({ assetId: "src-1", playing: true });
		const sourcePlayingHtml = renderToolbar();
		expect(sourcePlayingHtml).toContain('title="Pause (P)"');
		expect(sourcePlayingHtml).toContain('aria-label="Pause"');
		sourceStore.useSourceStore.setState({ assetId: null, playing: false });

		// Unbind toggle-play and toggle-loop -> no empty parentheses
		const unboundPlay = clearInDraft({
			keymap: useKeybindingsStore.getState().keybindings,
			action: "toggle-play",
		});
		const unboundBoth = clearInDraft({ keymap: unboundPlay, action: "toggle-loop" });
		store.saveKeymap({ preset: "capcut", keybindings: unboundBoth });
		const afterUnbind = renderToolbar();
		expect(afterUnbind).toContain('title="Play"');
		expect(afterUnbind).not.toContain("Play ()");
		expect(afterUnbind).toContain('title="Loop playback"');
		expect(afterUnbind).not.toContain("Loop playback ()");

		// Restore defaults -> Space and ⌘L return
		store.resetToDefaults();
		const restored = renderToolbar();
		expect(restored).toContain('title="Play (Space)"');
		expect(restored).toContain('title="Loop playback (⌘L)"');
	});

	test("exposes toggle-play and toggle-loop in the Player tab of the shortcuts editor", () => {
		const playerActions = getTabActions("player");
		expect(playerActions).toContain("toggle-play");
		expect(playerActions).toContain("toggle-loop");
		const defaults = getPresetBindings({ preset: "capcut" });
		expect(getShortcutLabelFromMap(defaults, "toggle-play", true)).toBe("Space");
		expect(getShortcutLabelFromMap(defaults, "toggle-loop", true)).toBe("⌘L");
	});
});
