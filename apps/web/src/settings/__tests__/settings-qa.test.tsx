import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useLang } from "@/i18n";
import { DEFAULT_APP_PREFS, useAppPrefs } from "@/settings/app-prefs";
import { AiSection } from "@/settings/ai-section";
import { hasUnsavedCredentialDrafts, useCredentialDrafts } from "@/settings/credential-drafts";
import { GenerationSettings } from "@/settings/generation-settings";
import { ModalConnection } from "@/settings/modal-connection";
import { Help, ImmediateBadge, SettingRow, useSettingHelpId } from "@/settings/parts";
import {
	formatNumericSettingError,
	formatNumericSettingValue,
	normalizeNumericSettingValue,
	parseSettingNumber,
	SETTING_NUMBER_SPECS,
} from "@/settings/setting-number";
import { firstInvalidNumericSetting, useDraft } from "@/settings/settings-dialog";
import { stillDuration } from "@/timeline/creation";
import { mediaTimeToSeconds } from "@/wasm";

/** Zustand v5 uses getInitialState() during renderToStaticMarkup; patch + restore cleanly for SSR assertions. */
function withServerSnapshot<T extends object, R>(store: { getInitialState: () => T }, patch: Partial<T>, run: () => R): R {
	const initial = store.getInitialState();
	const backup: Partial<T> = {};
	for (const key of Object.keys(patch) as Array<keyof T>) {
		backup[key] = initial[key];
		initial[key] = patch[key] as T[keyof T];
	}
	try {
		return run();
	} finally {
		for (const key of Object.keys(backup) as Array<keyof T>) {
			initial[key] = backup[key] as T[keyof T];
		}
	}
}

const SETTINGS_DIALOG_SRC = fs.readFileSync(path.resolve(import.meta.dir, "../settings-dialog.tsx"), "utf8");
const GENERATION_SRC = fs.readFileSync(path.resolve(import.meta.dir, "../generation-settings.tsx"), "utf8");
const MODAL_SRC = fs.readFileSync(path.resolve(import.meta.dir, "../modal-connection.tsx"), "utf8");
const PARTS_SRC = fs.readFileSync(path.resolve(import.meta.dir, "../parts.tsx"), "utf8");

afterEach(() => {
	useCredentialDrafts.getState().clearAll();
	useDraft.getState().clear();
	useAppPrefs.getState().reset();
	useLang.setState({ lang: "en", choice: "en" });
});

describe("QA-02: Unsubmitted provider credentials across sections", () => {
	test("keeps synthetic Modal and WaveSpeed drafts in memory across section unmount/remount and provider reorder", () => {
		const drafts = useCredentialDrafts.getState();
		drafts.setModalTokenId("ak-qa12345678");
		drafts.setModalTokenSecret("as-qa98765432");
		drafts.setWaveSpeedKey("ws-qa-synthetic-key");

		expect(hasUnsavedCredentialDrafts()).toBe(true);

		// Simulate switching from Services -> Edit (unmounting AiSection) -> Services (remounting)
		const draftSnapshot = {
			modalTokenId: useCredentialDrafts.getState().modalTokenId,
			modalTokenSecret: useCredentialDrafts.getState().modalTokenSecret,
			waveSpeedKey: useCredentialDrafts.getState().waveSpeedKey,
		};
		withServerSnapshot(useCredentialDrafts, draftSnapshot, () => {
			const firstRender = renderToStaticMarkup(createElement(ModalConnection));
			const secondRender = renderToStaticMarkup(createElement(ModalConnection));
			expect(firstRender).toContain('value="ak-qa12345678"');
			expect(firstRender).toContain('value="as-qa98765432"');
			expect(secondRender).toContain('value="ak-qa12345678"');
			expect(secondRender).toContain('value="as-qa98765432"');

			// Switching providers order (wavespeed first, modal second) keeps each provider's own value intact
			const wsFirst = renderToStaticMarkup(
				createElement(GenerationSettings, {
					view: { backend: "wavespeed", waveSpeedKeyHint: null },
					setView: () => {},
					providers: ["wavespeed", "modal"],
				}),
			);
			expect(wsFirst).toContain('value="ws-qa-synthetic-key"');
			expect(wsFirst).toContain('value="ak-qa12345678"');
		});
	});

	test("never persists secrets into app-prefs or Settings preference draft, and clears cleanly on Cancel or per-provider clear", () => {
		useCredentialDrafts.getState().setModalTokenId("ak-secret-1");
		useCredentialDrafts.getState().setModalTokenSecret("as-secret-2");
		useCredentialDrafts.getState().setWaveSpeedKey("ws-secret-3");

		// Separate from ordinary preference patch & app-prefs
		expect(JSON.stringify(useAppPrefs.getState())).not.toContain("ak-secret");
		expect(JSON.stringify(useAppPrefs.getState())).not.toContain("ws-secret");
		expect(JSON.stringify(useDraft.getState())).not.toContain("ak-secret");
		expect(JSON.stringify(useDraft.getState())).not.toContain("ws-secret");

		// Clearing Modal never touches WaveSpeed (provider isolation)
		useCredentialDrafts.getState().clearModal();
		expect(useCredentialDrafts.getState().modalTokenId).toBe("");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("");
		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("ws-secret-3");

		// Explicit Cancel / close clears all drafts so reopening shows empty inputs
		useCredentialDrafts.getState().setModalTokenId("ak-retest");
		useCredentialDrafts.getState().clearAll();
		expect(hasUnsavedCredentialDrafts()).toBe(false);
		const reopened = renderToStaticMarkup(createElement(ModalConnection));
		expect(reopened).not.toContain("ak-retest");
		expect(reopened).toContain('value=""');
	});

	test("enforces per-provider submit isolation, session cleanup on close/Cancel, and stale callback sequence guards", () => {
		expect(SETTINGS_DIALOG_SRC).toContain("useCredentialDrafts.getState().clearAll()");
		expect(MODAL_SRC).toContain("drafts.modalTokenId");
		expect(MODAL_SRC).toContain("drafts.modalTokenSecret");
		expect(MODAL_SRC).not.toContain("waveSpeedKey");
		expect(GENERATION_SRC).toContain("useCredentialDrafts.getState().waveSpeedKey");
		expect(GENERATION_SRC).not.toContain("modalTokenId");
		expect(GENERATION_SRC).not.toContain("modalTokenSecret");
		expect(MODAL_SRC).toContain("seq !== opSeq.current");
		expect(GENERATION_SRC).toContain("seq !== opSeq.current");
	});
});

describe("QA-03: Shared numeric setting parser & invalid-edit disclosure", () => {
	const stepSpec = SETTING_NUMBER_SPECS["step-frames"];
	const durationSpec = SETTING_NUMBER_SPECS["image-duration"];

	test("image-duration parser normalizes decimal commas, rounds 0.1s steps, and rejects empty/dot/comma/negative/scientific/out-of-range", () => {
		expect(parseSettingNumber(durationSpec, "0.1")).toEqual({ ok: true, value: 0.1, normalized: "0.1", rounded: false });
		expect(parseSettingNumber(durationSpec, "0.15")).toEqual({ ok: true, value: 0.2, normalized: "0.2", rounded: true });
		expect(parseSettingNumber(durationSpec, "1,5")).toEqual({ ok: true, value: 1.5, normalized: "1.5", rounded: false });
		expect(parseSettingNumber(durationSpec, "2.5")).toEqual({ ok: true, value: 2.5, normalized: "2.5", rounded: false });
		expect(parseSettingNumber(durationSpec, "60")).toEqual({ ok: true, value: 60, normalized: "60", rounded: false });

		for (const bad of ["", "   ", ".", ",", "0", "0.05", "60.1", "61", "-1", "1e3", "1E2", "abc", "1.2.3"]) {
			expect(parseSettingNumber(durationSpec, bad).ok).toBe(false);
		}
	});

	test("step-frames parser accepts integers [1..100] and rejects 0, decimals (1.5), negatives, scientific, and >100", () => {
		expect(parseSettingNumber(stepSpec, "1")).toEqual({ ok: true, value: 1, normalized: "1", rounded: false });
		expect(parseSettingNumber(stepSpec, "10")).toEqual({ ok: true, value: 10, normalized: "10", rounded: false });
		expect(parseSettingNumber(stepSpec, "100")).toEqual({ ok: true, value: 100, normalized: "100", rounded: false });

		expect(parseSettingNumber(stepSpec, "1.5")).toEqual({ ok: false, reason: "integer" });
		expect(parseSettingNumber(stepSpec, "1,5")).toEqual({ ok: false, reason: "integer" });
		for (const bad of ["", ".", ",", "0", "-1", "101", "999", "1e3"]) {
			expect(parseSettingNumber(stepSpec, bad).ok).toBe(false);
		}
	});

	test("error messages always disclose range and unit in both EN and RU", () => {
		const stepEn = formatNumericSettingError(stepSpec, "range", "en");
		expect(stepEn).toContain("1");
		expect(stepEn).toContain("100");
		expect(stepEn).toContain("frames");

		const stepRu = formatNumericSettingError(stepSpec, "integer", "ru");
		expect(stepRu).toContain("1");
		expect(stepRu).toContain("100");
		expect(stepRu).toContain("кадров");

		const durEn = formatNumericSettingError(durationSpec, "range", "en");
		expect(durEn).toContain("0.1");
		expect(durEn).toContain("60");
		expect(durEn).toContain("s");

		const durRu = formatNumericSettingError(durationSpec, "range", "ru");
		expect(durRu).toContain("0,1");
		expect(durRu).toContain("60");
		expect(durRu).toContain("с");
	});

	test("firstInvalidNumericSetting finds the first invalid field in DOM order and blocks Save", () => {
		expect(firstInvalidNumericSetting({})).toBeNull();
		expect(firstInvalidNumericSetting({ "step-frames": "10", "image-duration": "2,5" })).toBeNull();
		expect(firstInvalidNumericSetting({ "step-frames": "101", "image-duration": "61" })).toBe("step-frames");
		expect(firstInvalidNumericSetting({ "step-frames": "10", "image-duration": "61" })).toBe("image-duration");
		expect(firstInvalidNumericSetting({ "step-frames": "1.5" })).toBe("step-frames");
	});

	test("app-prefs retains previous valid value on invalid patch and updates stillDuration to 75 frames at 30 fps for 2.5 s", () => {
		expect(useAppPrefs.getState().imageSeconds).toBe(DEFAULT_APP_PREFS.imageSeconds);
		expect(useAppPrefs.getState().stepFrames).toBe(DEFAULT_APP_PREFS.stepFrames);

		// Invalid writes are ignored; prior valid values stay intact
		useAppPrefs.getState().setPrefs({ stepFrames: 101, imageSeconds: 61 });
		expect(useAppPrefs.getState().stepFrames).toBe(10);
		expect(useAppPrefs.getState().imageSeconds).toBe(5);

		useAppPrefs.getState().setPrefs({ stepFrames: 1.5, imageSeconds: -1 });
		expect(useAppPrefs.getState().stepFrames).toBe(10);
		expect(useAppPrefs.getState().imageSeconds).toBe(5);

		// Valid commit 2.5 s -> 75 frames at 30 fps
		useAppPrefs.getState().setPrefs({ imageSeconds: 2.5 });
		expect(useAppPrefs.getState().imageSeconds).toBe(2.5);
		const seconds = mediaTimeToSeconds({ time: stillDuration() });
		expect(seconds).toBe(2.5);
		expect(seconds * 30).toBe(75);
		expect(normalizeNumericSettingValue(durationSpec, 0.15)).toBe(0.2);
		expect(formatNumericSettingValue(durationSpec, 2.5)).toBe("2.5");
	});

	test("settings-dialog keeps raw invalid edits on blur (no silent revert) and wires aria-invalid + aria-describedby + Save error focus", () => {
		expect(SETTINGS_DIALOG_SRC).toContain('aria-invalid={isInvalid ? "true" : undefined}');
		expect(SETTINGS_DIALOG_SRC).toContain("aria-describedby={describedBy}");
		expect(SETTINGS_DIALOG_SRC).toContain("data-setting-revert={id}");
		expect(SETTINGS_DIALOG_SRC).toContain("data-setting-error={id}");
		expect(SETTINGS_DIALOG_SRC).toContain("const invalidId = firstInvalidNumericSetting(draftState.rawNumbers)");
		expect(SETTINGS_DIALOG_SRC).toContain("pendingErrorFocusRef.current = invalidId");
	});
});

describe("QA-04: Explicit Settings footer commit boundary & immediate action labeling", () => {
	test("labels immediate actions inline as Applied now (EN) and Применяется сразу (RU)", () => {
		const enHtml = renderToStaticMarkup(createElement(AiSection));
		expect(enHtml).toContain('data-settings-commit-scope="immediate"');
		expect(enHtml).toContain("Applied now");
		expect(enHtml).toContain('data-settings-immediate-badge="generation-backend"');
		expect(enHtml).toContain('data-settings-immediate-badge="modal"');
		expect(enHtml).toContain('data-settings-immediate-badge="wavespeed"');

		withServerSnapshot(useLang, { lang: "ru", choice: "ru" }, () => {
			const ruBadge = renderToStaticMarkup(createElement(ImmediateBadge, { id: "test" }));
			expect(ruBadge).toContain("Применяется сразу");
			const ruAi = renderToStaticMarkup(createElement(AiSection));
			expect(ruAi).toContain("Применяется сразу");
			expect(ruAi).toContain("Отмена");
		});
	});

	test("guards Save against double-click, reverts theme preview on Cancel/Escape/close/system-close, and clears provider status on failure", () => {
		// Double-click guard
		expect(SETTINGS_DIALOG_SRC).toContain("if (savingRef.current) return;");
		expect(SETTINGS_DIALOG_SRC).toContain("savingRef.current = true;");
		// Reactive appearance preview state + external/system close revert
		expect(SETTINGS_DIALOG_SRC).toContain("hasAppearancePreview");
		expect(SETTINGS_DIALOG_SRC).toContain("revertSession()");
		// Failed provider update clears previous success badge and never mutates view optimistically
		expect(GENERATION_SRC).toContain('if (provider) setProviderNotice("")');
		expect(GENERATION_SRC).toContain("data-generation-status");
		expect(GENERATION_SRC).toContain("data-generation-error");
	});
});

describe("QA-05: Accessible keyboard help disclosure without hover", () => {
	function LinkedControl() {
		const helpId = useSettingHelpId();
		return createElement("input", { type: "text", "aria-describedby": helpId, "data-linked-input": "" });
	}

	test("renders focusable >=24px button trigger, single sr-only description linked via aria-describedby, and never uses span[role=img] or title tooltip", () => {
		const html = renderToStaticMarkup(
			createElement(SettingRow, {
				label: "Step forward or back many",
				help: "The big step of the playhead and selected clips.",
				children: createElement(LinkedControl),
			}),
		);

		// Focusable button with 24x24 CSS px standalone target
		expect(html).toContain("<button");
		expect(html).toContain("data-settings-help");
		expect(html).toContain("size-6 min-h-6 min-w-6");
		expect(html).toContain('aria-expanded="false"');
		// Never uses old non-focusable span[role=img] or title tooltip
		expect(html).not.toContain('role="img"');
		expect(html).not.toContain('title="The big step');

		// Single sr-only help description linked by matching id on the associated control
		const descMatch = html.match(/<span id="([^"]+)" class="sr-only" data-settings-help-desc="">([^<]+)<\/span>/);
		expect(descMatch).not.toBeNull();
		const [, descId, descText] = descMatch!;
		expect(descText).toBe("The big step of the playhead and selected clips.");
		expect(html).toContain(`aria-describedby="${descId}"`);
		// Description appears once (not duplicated inside trigger aria-label)
		expect(html.split(descText).length - 1).toBe(1);
	});

	test("follows active language (EN/RU), wraps labels cleanly, positions popover in dialog body, and scopes Escape to innermost popover", () => {
		withServerSnapshot(useLang, { lang: "ru", choice: "ru" }, () => {
			const ruHtml = renderToStaticMarkup(createElement(Help, { label: "Размер кэша", children: "Кэш рендеров и транскриптов." }));
			expect(ruHtml).toContain('aria-label="Справка: Размер кэша"');
		});

		// Popover collision boundary stays inside [data-settings-body] and Escape stops propagation to Dialog
		expect(PARTS_SRC).toContain('closest<HTMLElement>("[data-settings-body]")');
		expect(PARTS_SRC).toContain("collisionBoundary={boundary}");
		expect(PARTS_SRC).toContain("onEscapeKeyDown");
		expect(PARTS_SRC).toContain("event.stopPropagation()");
		expect(PARTS_SRC).toContain("break-words");
	});
});
