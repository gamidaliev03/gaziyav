import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ShortcutKey } from "@/actions/keybinding";
import type { TActionWithOptionalArgs } from "@/actions/types";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";
import { setLanguage, t } from "@/i18n";

const hasChrome = Boolean(findChromeExecutable());
const browserTest = test.skipIf(!hasChrome);

// K2: the Shortcuts window as in CapCut — tabs Timeline / Player / Basic / Other, a preset list, click a row to rebind,
// «%1 shortcut already belongs to %2. Override it?», Reset, Save / Cancel.
let editor: typeof import("@/actions/keybindings/shortcuts-editor");
let presets: typeof import("@/actions/keybindings/presets");
let definitions: typeof import("@/actions/definitions");
let store: typeof import("@/actions/keybindings-store");

beforeAll(async () => {
	editor = await import("@/actions/keybindings/shortcuts-editor");
	presets = await import("@/actions/keybindings/presets");
	definitions = await import("@/actions/definitions");
	store = await import("@/actions/keybindings-store");
});

afterEach(() => {
	setLanguage("en");
});

const keymap = (entries: Array<[string, string]>) => new Map(entries as Array<[ShortcutKey, TActionWithOptionalArgs]>);

describe("tabs", () => {
	test("every command is in exactly one of CapCut's four tabs", () => {
		const listed = definitions.getListedActions();
		const inTabs = editor.SHORTCUT_TABS.flatMap(({ id }) => editor.getTabActions(id));
		expect(inTabs.sort()).toEqual([...listed].sort());
		expect(editor.SHORTCUT_TABS.map((tab) => tab.label)).toEqual(["Timeline", "Player", "Basic", "Other"]);
	});

	test("the commands sit where CapCut has them", () => {
		const tabOf = (action: string) => editor.getShortcutTab(action as TActionWithOptionalArgs);
		for (const action of ["split", "split-all", "split-left", "shuttle-stop", "shuttle-forward", "toggle-ripple-editing", "toggle-snapping", "timeline-zoom-in", "toggle-keyframe-panel", "toggle-keyframe", "keyframe-ease"]) {
			expect([action, tabOf(action)]).toEqual([action, "timeline"]);
		}
		for (const action of ["toggle-play", "frame-step-forward", "goto-start", "player-zoom-in", "player-fullscreen", "toggle-guides", "toggle-rulers"]) {
			expect([action, tabOf(action)]).toEqual([action, "player"]);
		}
		for (const action of ["undo", "redo", "copy-selected", "paste-copied", "select-all", "delete-selected", "export-project", "import-media", "new-project"]) {
			expect([action, tabOf(action)]).toEqual([action, "basic"]);
		}
		for (const action of ["show-media", "focus-next-panel", "focus-search"]) expect([action, tabOf(action)]).toEqual([action, "other"]);
	});
});

describe("rebinding in the window", () => {
	test("a key of another command is a conflict; overriding moves it and the command's old key goes", () => {
		const draft = keymap([
			["cmd+b", "split"],
			["q", "split-left"],
			["w", "split-right"],
		]);
		expect(editor.findConflict({ keymap: draft, key: "q" as ShortcutKey, action: "split" })).toBe("split-left");
		expect(editor.findConflict({ keymap: draft, key: "cmd+b" as ShortcutKey, action: "split" })).toBeNull();
		expect(editor.findConflict({ keymap: draft, key: "x" as ShortcutKey, action: "split" })).toBeNull();
		const next = editor.assignInDraft({ keymap: draft, key: "q" as ShortcutKey, action: "split" });
		expect([...next]).toEqual([
			["w", "split-right"],
			["q", "split"],
		]);
		expect(draft.get("cmd+b" as ShortcutKey)).toBe("split");
		expect([...editor.clearInDraft({ keymap: next, action: "split" })]).toEqual([["w", "split-right"]]);
	});

	test("CapCut refuses a shortcut with every modifier at once and localizes validation errors in RU/EN", () => {
		const tooMany = editor.validateShortcut("ctrl+alt+shift+cmd+x" as ShortcutKey);
		const invalid = editor.validateShortcut("" as ShortcutKey);
		expect(tooMany).toBe("Too many modifier keys");
		expect(invalid).toBe("Not a shortcut");
		expect(editor.validateShortcut("alt+shift+cmd+x" as ShortcutKey)).toBeNull();

		setLanguage("en");
		expect(t(tooMany!)).toBe("Too many modifier keys");
		expect(t(invalid!)).toBe("Not a shortcut");

		setLanguage("ru");
		expect(t(tooMany!)).toBe("Слишком много клавиш-модификаторов");
		expect(t(invalid!)).toBe("Недопустимое сочетание клавиш");
	});

	test("Save keeps the edits and the preset; the keymap is «customized» only when it differs from its preset", () => {
		const { useKeybindingsStore } = store;
		const capcut = presets.getPresetBindings({ preset: "capcut" });
		useKeybindingsStore.getState().saveKeymap({ preset: "capcut", keybindings: capcut });
		expect(useKeybindingsStore.getState().isCustomized).toBe(false);
		const edited = editor.assignInDraft({ keymap: capcut, key: "x" as ShortcutKey, action: "split" });
		useKeybindingsStore.getState().saveKeymap({ preset: "capcut", keybindings: edited });
		expect(useKeybindingsStore.getState().isCustomized).toBe(true);
		expect(useKeybindingsStore.getState().keybindings.get("x" as ShortcutKey)).toBe("split");
		expect(useKeybindingsStore.getState().keybindings.get("cmd+b" as ShortcutKey)).toBeUndefined();
		useKeybindingsStore.getState().saveKeymap({ preset: "finalcut", keybindings: presets.getPresetBindings({ preset: "finalcut" }) });
		expect(useKeybindingsStore.getState().preset).toBe("finalcut");
		expect(useKeybindingsStore.getState().isCustomized).toBe(false);
		expect(editor.isSameKeymap(capcut, presets.getPresetBindings({ preset: "capcut" }))).toBe(true);
		expect(editor.isSameKeymap(capcut, edited)).toBe(false);
	});
});

describe("UIST-111-04: keyboard-reachable Remove shortcut button & RU validation in real Chromium", () => {
	const FIXTURE = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ShortcutsDialog } from "@/actions/components/shortcuts-dialog";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { setLanguage } from "@/i18n";

function Harness() {
	const [open, setOpen] = useState(true);
	(window as any).__sc = {
		setOpen,
		setLang: (code: string) => setLanguage(code),
		getStoreKeysFor: (action: string) =>
			[...useKeybindingsStore.getState().keybindings.entries()]
				.filter(([, a]) => a === action)
				.map(([k]) => k),
		resetStore: () => useKeybindingsStore.getState().resetToDefaults(),
	};
	(window as any).__ready = true;
	return <ShortcutsDialog isOpen={open} onOpenChange={setOpen} />;
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

	browserTest("Tab reaches Remove without hover, Enter/Space clears draft, Cancel restores, Save persists, empty row skips Remove, and RU validation translates", async () => {
		await withBrowserFixture({ entrySource: FIXTURE }, async (page) => {
			await page.wait(120);

			// 1. Without hover: Remove button is visibility:visible (not invisible), opacity reveals on group-focus-within, Tab lands on it
			const initial = await page.evaluate<{
				visibility: string;
				initialOpacity: string;
				storeKeysBefore: string[];
			}>(`(() => {
				const row = document.querySelector('[data-action="split"]');
				const removeBtn = row.querySelector('[data-testid="shortcuts-remove"]');
				const visibility = getComputedStyle(removeBtn).visibility;
				const initialOpacity = getComputedStyle(removeBtn).opacity;
				row.querySelector('[data-testid="shortcuts-keys"]').focus();
				return { visibility, initialOpacity, storeKeysBefore: window.__sc.getStoreKeysFor('split') };
			})()`);
			await page.wait(220);
			const focusWithinOpacity = await page.evaluate<string>(
				`getComputedStyle(document.querySelector('[data-action="split"] [data-testid="shortcuts-remove"]')).opacity`,
			);
			expect(initial.visibility).toBe("visible");
			expect(initial.initialOpacity).toBe("0");
			expect(focusWithinOpacity).toBe("1");
			expect(initial.storeKeysBefore.length).toBeGreaterThan(0);

			// Native CDP Tab from shortcuts-keys must land directly on Remove shortcut
			await page.pressKey("Tab", "Tab", 9, 220);
			const onRemove = await page.evaluate<{
				testId: string | null;
				ariaLabel: string | null;
				action: string | null;
				opacity: string;
			}>(`({
				testId: document.activeElement?.getAttribute('data-testid') ?? null,
				ariaLabel: document.activeElement?.getAttribute('aria-label') ?? null,
				action: document.activeElement?.closest('[data-action]')?.getAttribute('data-action') ?? null,
				opacity: getComputedStyle(document.activeElement).opacity,
			})`);
			expect(onRemove).toEqual({
				testId: "shortcuts-remove",
				ariaLabel: "Remove shortcut",
				action: "split",
				opacity: "1",
			});

			// 2. Press Enter on Remove -> clears draft only (store untouched), removes button, keeps focus on row's keys button
			await page.pressKey("Enter", "Enter", 13, 80);
			const afterEnter = await page.evaluate<{
				kbdCount: number;
				hasRemoveBtn: boolean;
				hasPlaceholderSpan: boolean;
				saveDisabled: boolean;
				storeKeysStillIntact: string[];
				activeTestId: string | null;
				activeAction: string | null;
			}>(`(() => {
				const row = document.querySelector('[data-action="split"]');
				const saveBtn = document.querySelector('[data-testid="shortcuts-save"]');
				return {
					kbdCount: row.querySelectorAll('kbd').length,
					hasRemoveBtn: Boolean(row.querySelector('[data-testid="shortcuts-remove"]')),
					hasPlaceholderSpan: Boolean(row.querySelector('span[aria-hidden="true"]')),
					saveDisabled: Boolean(saveBtn?.hasAttribute('disabled')),
					storeKeysStillIntact: window.__sc.getStoreKeysFor('split'),
					activeTestId: document.activeElement?.getAttribute('data-testid') ?? null,
					activeAction: document.activeElement?.closest('[data-action]')?.getAttribute('data-action') ?? null,
				};
			})()`);
			expect(afterEnter.kbdCount).toBe(0);
			expect(afterEnter.hasRemoveBtn).toBe(false);
			expect(afterEnter.hasPlaceholderSpan).toBe(true);
			expect(afterEnter.saveDisabled).toBe(false);
			expect(afterEnter.storeKeysStillIntact).toEqual(initial.storeKeysBefore);
			expect(afterEnter.activeTestId).toBe("shortcuts-keys");
			expect(afterEnter.activeAction).toBe("split");

			// 3. Empty shortcut row has NO focusable Remove button -> Tab moves straight to the next command row
			await page.pressKey("Tab", "Tab", 9);
			const afterTabFromEmpty = await page.evaluate<{
				action: string | null;
				testId: string | null;
			}>(`({
				action: document.activeElement?.closest('[data-action]')?.getAttribute('data-action') ?? null,
				testId: document.activeElement?.getAttribute('data-testid') ?? null,
			})`);
			expect(afterTabFromEmpty.action).not.toBe("split");
			expect(afterTabFromEmpty.testId).not.toBe("shortcuts-remove");

			// 4. Cancel -> Discard restores original binding (nothing saved)
			await page.evaluate("document.querySelector('[data-testid=\"shortcuts-cancel\"]').click()");
			await page.wait(60);
			await page.evaluate("document.querySelector('[data-testid=\"shortcuts-prompt-confirm\"]').click()");
			await page.wait(100);
			const afterCancel = await page.evaluate<string[]>("window.__sc.getStoreKeysFor('split')");
			expect(afterCancel).toEqual(initial.storeKeysBefore);

			// 5. Re-open, Tab to Remove on another row (also covers second column when wide), press Space, Save -> persists!
			await page.evaluate("window.__sc.setOpen(true)");
			await page.wait(120);
			const targetAction = await page.evaluate<string>(`(() => {
				const rows = [...document.querySelectorAll('[data-action]')].filter((r) => r.querySelector('[data-testid="shortcuts-remove"]'));
				const chosen = rows[rows.length - 1];
				chosen.querySelector('[data-testid="shortcuts-keys"]').focus();
				return chosen.getAttribute('data-action');
			})()`);
			await page.pressKey("Tab", "Tab", 9);
			expect(await page.evaluate<string | null>("document.activeElement?.getAttribute('data-testid')")).toBe("shortcuts-remove");
			await page.pressKey(" ", "Space", 32, 80);
			await page.evaluate("document.querySelector('[data-testid=\"shortcuts-save\"]').click()");
			await page.wait(100);
			const savedKeys = await page.evaluate<string[]>(`window.__sc.getStoreKeysFor(${JSON.stringify(targetAction)})`);
			expect(savedKeys).toEqual([]);

			// 6. Russian locale: aria-label is "Убрать сочетание" and invalid 4-modifier shortcut prompt renders Russian text
			await page.evaluate("window.__sc.resetStore(); window.__sc.setLang('ru'); window.__sc.setOpen(true);");
			await page.wait(120);
			const ruRemoveLabel = await page.evaluate<string | null>(
				`document.querySelector('[data-action="split"] [data-testid="shortcuts-remove"]')?.getAttribute('aria-label') ?? null`,
			);
			expect(ruRemoveLabel).toBe("Убрать сочетание");
			await page.evaluate(`document.querySelector('[data-action="split"] [data-testid="shortcuts-keys"]').click()`);
			await page.wait(50);
			await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', code: 'KeyX', ctrlKey: true, altKey: true, shiftKey: true, metaKey: true, bubbles: true, cancelable: true }))`);
			await page.wait(60);
			const ruInvalidText = await page.evaluate<string | null>(
				`document.querySelector('[data-testid="shortcuts-prompt-invalid"] span')?.textContent ?? null`,
			);
			expect(ruInvalidText).toBe("Слишком много клавиш-модификаторов");
		});
	}, 25000);
});
