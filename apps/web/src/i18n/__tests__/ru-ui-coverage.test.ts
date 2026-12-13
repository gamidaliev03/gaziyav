import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { setLanguage, t } from "@/i18n";

const WEB_SRC_ROOT = path.resolve(import.meta.dir, "../..");

/** All 67 unique keys flagged in UX-SVC-R08 (75 call sites across source monitor, color/LUT/effects, preview, and share/post dialog). */
const UX_SVC_R08_KEYS = [
	// Source monitor
	"«{name}» is unavailable. Relink the missing file to preview it.",
	"Retrying «{name}»…",
	"«{name}» could not be played.",
	"Retrying…",
	"Position {current} of {total}",
	"Marked duration: {duration}",
	"Stop selection playback",
	"Play Selection",
	"Play marked [In, Out) selection",
	"Stop Selection",
	"Not set ({timecode})",
	"Source In point",
	"Source Out point",
	"Source playhead",
	// Color inspector, LUTs, effects, preview
	"Target clip is no longer available or is locked.",
	"invalid LUT data",
	"LUT import cancelled — target clip is locked or was removed.",
	"This imported LUT is unavailable.",
	"Reset all color values and remove their keyframes",
	"Reset all color values",
	"Reset all & clear keys",
	"Intensity is 0% — raise it to see this filter.",
	"Reset values and remove keyframes in this section",
	"Reset values in this section",
	"Reset & clear keys",
	"LUT unavailable",
	"Compare original and {name}",
	"Reset {effect} and clear keyframes",
	"Reset {effect}",
	"Preview frame failed to render",
	// Share / Post dialog (YouTube, queue recovery, paused actions, TikTok)
	"Uploading for schedule — confirmation will appear in the list below",
	"Visibility (YouTube)",
	"Audience (YouTube)",
	"Choose audience…",
	"Not made for kids",
	"Made for kids",
	"YouTube: choose the audience (Made for kids or Not made for kids).",
	"YouTube artwork",
	"Automatic",
	"Custom JPEG",
	"Uploading cover…",
	"Replace JPEG",
	"Choose JPEG…",
	"Choose a JPEG cover image or switch artwork to Automatic.",
	"YouTube review",
	"Visibility",
	"Audience",
	"Not chosen",
	"Artwork",
	"Custom JPEG required",
	"Queue restored from last-good backup and reconciling with provider",
	"Queue reset",
	"Post queue storage needs recovery (automatic cleanup is paused so no media is deleted)",
	"Restore backup ({n} posts) & reconcile",
	"Start clean queue",
	"Reschedule",
	"Publish now",
	"Retry cover",
	"Continue without cover",
	"Retry cancel",
	"Cancelling",
	"Action required",
	"Needs attention",
	"Asking TikTok for {name}'s options…",
	"Max {max} s",
	"Your previously selected privacy option is no longer available for this account. Choose a new option.",
	"I reviewed this video, caption and audience for {name} and agree to TikTok's Music Usage Confirmation.",
] as const;

const AUDITED_FILES = [
	"components/editor/panels/assets/source/source-monitor.tsx",
	"components/editor/panels/assets/source/source-controller.ts",
	"media/source-marks.ts",
	"effects/components/adjustment-view.tsx",
	"effects/components/effects-tab.tsx",
	"effects/components/filters-view.tsx",
	"preview/components/index.tsx",
	"share/components/post-dialog.tsx",
	"components/editor/export/lifecycle.ts",
	"core/managers/project-manager.ts",
	"relink/offline.ts",
	"actions/attributes-clipboard.ts",
	"transitions/components/layer-transition-section.tsx",
	"components/editor/panels/assets/source-switch.tsx",
] as const;

function collectLiteralTranslations(filePath: string): Array<{ key: string; line: number; fn: string }> {
	const text = fs.readFileSync(filePath, "utf8");
	const sf = ts.createSourceFile(
		filePath,
		text,
		ts.ScriptTarget.Latest,
		true,
		filePath.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
	);
	const results: Array<{ key: string; line: number; fn: string }> = [];
	const visit = (node: ts.Node) => {
		if (
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			(node.expression.text === "t" || node.expression.text === "tr") &&
			node.arguments[0] &&
			ts.isStringLiteral(node.arguments[0])
		) {
			results.push({
				key: node.arguments[0].text,
				line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
				fn: node.expression.text,
			});
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return results;
}

afterEach(() => {
	setLanguage("en");
});

describe("UX-SVC-R08: Russian UI localization coverage and quality", () => {
	test("translates all 67 UX-SVC-R08 UI keys to natural Russian in ru mode", () => {
		expect(new Set(UX_SVC_R08_KEYS).size).toBe(67);
		setLanguage("ru");

		const untranslated: string[] = [];
		const missingCyrillic: string[] = [];
		for (const key of UX_SVC_R08_KEYS) {
			const rendered = t(key);
			if (rendered === key) untranslated.push(key);
			if (!/[А-Яа-яЁё]/.test(rendered)) missingCyrillic.push(`${key} => ${rendered}`);
		}
		expect(untranslated).toEqual([]);
		expect(missingCyrillic).toEqual([]);
	});

	test("interpolates variables, ICU plurals, proper brand names, and media names cleanly in RU", () => {
		setLanguage("ru");

		const offline = t("«{name}» is unavailable. Relink the missing file to preview it.", { name: "Interview_01.mov" });
		expect(offline).toContain("«Interview_01.mov»");
		expect(offline).not.toContain("{name}");

		const consent = t(
			"I reviewed this video, caption and audience for {name} and agree to TikTok's Music Usage Confirmation.",
			{ name: "@studio_ru" },
		);
		expect(consent).toContain("@studio_ru");
		expect(consent).toContain("TikTok");
		expect(consent).not.toContain("{name}");

		expect(t("Restore backup ({n} posts) & reconcile", { n: 1 })).toContain("1 публикация");
		expect(t("Restore backup ({n} posts) & reconcile", { n: 2 })).toContain("2 публикации");
		expect(t("Restore backup ({n} posts) & reconcile", { n: 5 })).toContain("5 публикаций");

		expect(t("{n} frames ({timecode})", { n: 1, timecode: "00:00:00:01" })).toContain("1 кадр");
		expect(t("{n} frames ({timecode})", { n: 3, timecode: "00:00:00:03" })).toContain("3 кадра");
		expect(t("{n} frames ({timecode})", { n: 12, timecode: "00:00:00:12" })).toContain("12 кадров");
		expect(t("{n} frames ({timecode})", { n: 12, timecode: "00:00:00:12" })).toContain("00:00:00:12");

		expect(t("Asking TikTok for {name}'s options…", { name: "@creator" })).toContain("@creator");
		expect(t("Asking TikTok for {name}'s options…", { name: "@creator" })).toContain("TikTok");
		expect(t("Max {max} s", { max: 180 })).toBe("Макс. 180 с");
		expect(t("Position {current} of {total}", { current: "00:01:02", total: "00:05:00" })).toBe("Позиция 00:01:02 из 00:05:00");
		expect(t("Marked duration: {duration}", { duration: "00:00:04:12" })).toBe("Длительность отрезка: 00:00:04:12");
		expect(t("Not set ({timecode})", { timecode: "00:00:00:00" })).toBe("Не задано (00:00:00:00)");
		expect(t("Compare original and {name}", { name: "Kodak 2383" })).toContain("Kodak 2383");
		expect(t("Reset {effect} and clear keyframes", { effect: "Glow" })).toContain("Glow");
	});

	test("uses idiomatic editor terms (no fade/appear mistranslations), clear destructive labels, and concise button lengths", () => {
		setLanguage("ru");

		// Never "Появление / Исчезновение" for Source In / Out
		expect(t("Source In point")).toBe("Точка входа исходника");
		expect(t("Source Out point")).toBe("Точка выхода исходника");
		expect(t("Source In point")).not.toMatch(/Появлен/i);
		expect(t("Source Out point")).not.toMatch(/Исчезновен/i);

		// Destructive keyframe reset labels explicitly mention keyframe deletion
		expect(t("Reset all & clear keys")).toMatch(/ключ/i);
		expect(t("Reset & clear keys")).toMatch(/ключ/i);
		expect(t("Reset all color values and remove their keyframes")).toMatch(/ключев/i);
		expect(t("Reset {effect} and clear keyframes", { effect: "Blur" })).toMatch(/ключев/i);

		// Narrow buttons & select controls stay concise
		expect(t("Reschedule").length).toBeLessThanOrEqual(16);
		expect(t("Automatic").length).toBeLessThanOrEqual(12);
		expect(t("Custom JPEG").length).toBeLessThanOrEqual(14);
		expect(t("LUT unavailable").length).toBeLessThanOrEqual(18);
		expect(t("Made for kids").length).toBeLessThanOrEqual(16);
		expect(t("Not made for kids").length).toBeLessThanOrEqual(16);
		expect(t("Retry verification").length).toBeLessThanOrEqual(20);
		expect(t("Applied now").length).toBeLessThanOrEqual(20);
	});

	test("AST audit finds zero untranslated literal t()/tr() calls across all audited editor/share/recovery files in RU", () => {
		setLanguage("ru");
		const missing: string[] = [];
		for (const rel of AUDITED_FILES) {
			const full = path.join(WEB_SRC_ROOT, rel);
			for (const call of collectLiteralTranslations(full)) {
				if (!/[a-z]{2}/i.test(call.key)) continue;
				if (t(call.key) === call.key) {
					missing.push(`${rel}:${call.line} ${call.fn}(${JSON.stringify(call.key)})`);
				}
			}
		}
		expect(missing).toEqual([]);
	});
});
