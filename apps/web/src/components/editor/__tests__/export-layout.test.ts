import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const GLOBALS_CSS = fs.readFileSync(path.resolve(import.meta.dir, "../../../app/globals.css"), "utf8");
const EXPORT_TSX = fs.readFileSync(path.resolve(import.meta.dir, "../export-button.tsx"), "utf8");

/** Evaluates the exact CSS custom-property math defined in globals.css for --gz-export-w / --gz-export-x. */
function computeExportDialogRect(viewportWidth: number, chatWidth: number) {
	const editorW = Math.max(0, viewportWidth - chatWidth);
	const minW = Math.min(viewportWidth - 16, 440);
	const preferredW = editorW * 0.94;
	const maxW = Math.min(800, viewportWidth - 16);
	const width = Math.max(minW, Math.min(preferredW, maxW));

	const minX = width / 2 + 8;
	const preferredX = editorW / 2;
	const maxX = viewportWidth - width / 2 - 8;
	const centerX = Math.max(minX, Math.min(preferredX, maxX));

	return {
		width,
		left: centerX - width / 2,
		right: centerX + width / 2,
		editorW,
	};
}

/** Computes content width and whether two-column mode fits without horizontal overflow. */
function simulateInnerLayout(dialogWidthPx: number, rootFontPx = 16) {
	const rem = (n: number) => n * rootFontPx;
	const insetPadding = 32; // compact inset: 16px * 2
	const innerWidth = dialogWidthPx - insetPadding;
	const twoColumn = dialogWidthPx >= rem(38); // @min-[38rem]/export
	const stackedFields = dialogWidthPx < rem(23); // @max-[23rem]/export

	const previewCol = twoColumn ? rem(11.5) : 0;
	const columnGap = twoColumn ? rem(1.25) : 0;
	const controlsWidth = innerWidth - previewCol - columnGap;

	const labelCol = stackedFields ? 0 : rem(6);
	const fieldGap = stackedFields ? 0 : rem(0.75);
	const fieldControlWidth = controlsWidth - labelCol - fieldGap;
	const browseButtonWidth = 28; // size-7 shrink-0
	const folderLabelMinWidth = 0; // min-w-0 flex-1 truncate
	const folderRowMinRequired = folderLabelMinWidth + 4 + browseButtonWidth;

	return {
		twoColumn,
		stackedFields,
		controlsWidth,
		fieldControlWidth,
		folderRowMinRequired,
		overflows: fieldControlWidth < Math.max(folderRowMinRequired, 120),
	};
}

describe("QA-01: Export dialog responsive layout at minimum width and across resizes", () => {
	test("globals.css defines viewport-aware --gz-export-w and --gz-export-x variables", () => {
		expect(GLOBALS_CSS).toContain("--gz-export-w:");
		expect(GLOBALS_CSS).toContain("--gz-export-x:");
		expect(GLOBALS_CSS).toContain("var(--gz-editor-w, 100vw)");
	});

	test("export-button.tsx uses @container/export, viewport-clamped sizing, min-w-0 flex children, fixed browse button, and reserved footer", () => {
		expect(EXPORT_TSX).toContain("@container/export");
		expect(EXPORT_TSX).toContain("w-[var(--gz-export-w)]");
		expect(EXPORT_TSX).toContain("left-[var(--gz-export-x)]");
		expect(EXPORT_TSX).toContain("max-w-[calc(100vw-16px)]");
		expect(EXPORT_TSX).toContain("@min-[38rem]/export:flex-row");
		expect(EXPORT_TSX).toContain("@max-[23rem]/export:grid-cols-1");
		expect(EXPORT_TSX).toMatch(/data-export-folder[\s\S]{0,120}min-w-0/);
		expect(EXPORT_TSX).toMatch(/className="flex min-w-0 items-center gap-1" data-export-folder/);
		expect(EXPORT_TSX).toMatch(/size-7 shrink-0[\s\S]{0,120}data-testid="export-choose-folder"/);
		expect(EXPORT_TSX).toMatch(/<DialogFooter className="shrink-0/);
		expect(EXPORT_TSX).toMatch(/<DialogHeader className="shrink-0">/);
		expect(EXPORT_TSX).toContain('className="w-full min-w-0 [&>span]:truncate"');
	});

	test("Export selected clips toggle wraps long localized labels cleanly inside the narrow cover column", () => {
		const match = EXPORT_TSX.match(/<Button[\s\S]{0,400}data-testid="export-clips-toggle"/);
		expect(match).not.toBeNull();
		const buttonTag = match![0];
		expect(buttonTag).toContain("whitespace-normal");
		expect(buttonTag).toContain("text-center");
		expect(buttonTag).toContain("leading-snug");
		expect(buttonTag).toContain("h-auto");
		expect(buttonTag).toContain("min-h-7");
		expect(buttonTag).toContain("min-w-0");
		expect(buttonTag).toContain("max-w-full");
		// `truncate` on a centered inline-flex Button clips both left & right edges without an ellipsis.
		expect(buttonTag).not.toContain("truncate");
	});

	test("every supported width (719/720/721, 799/800/801, 1024, 1280, 1440) and stress probe (680, 580) keeps dialog inside viewport with zero control overflow", () => {
		const widths = [580, 680, 719, 720, 721, 799, 800, 801, 1024, 1280, 1440];
		const chatStates = [0, 400];
		const scales = [1, 1.25, 1.5];

		for (const rawWidth of widths) {
			for (const chat of chatStates) {
				for (const scale of scales) {
					// Test both browser zoom (effective CSS px viewport shrinks) and text scale (root rem grows)
					const zoomedViewport = rawWidth / scale;
					const zoomedRect = computeExportDialogRect(zoomedViewport, chat / scale);
					expect(zoomedRect.left).toBeGreaterThanOrEqual(7.99);
					expect(zoomedRect.right).toBeLessThanOrEqual(zoomedViewport - 7.99);
					expect(zoomedRect.width).toBeGreaterThanOrEqual(Math.min(zoomedViewport - 16, 440) - 0.01);

					const zoomedLayout = simulateInnerLayout(zoomedRect.width, 16);
					expect(zoomedLayout.overflows).toBe(false);
					expect(zoomedLayout.fieldControlWidth).toBeGreaterThanOrEqual(120);

					// Text-only scale (e.g. 125% / 150% font size at nominal viewport width)
					const textRect = computeExportDialogRect(rawWidth, chat);
					expect(textRect.left).toBeGreaterThanOrEqual(7.99);
					expect(textRect.right).toBeLessThanOrEqual(rawWidth - 7.99);
					const textLayout = simulateInnerLayout(textRect.width, 16 * scale);
					expect(textLayout.overflows).toBe(false);
				}
			}
		}
	});

	test("uses editor column when roomy (e.g. 1440 with 400px chat) and falls back to outer window when editor column is too narrow (720 with 400px chat)", () => {
		const roomy = computeExportDialogRect(1440, 400);
		expect(roomy.width).toBe(800);
		expect(roomy.right).toBeLessThanOrEqual(1040); // stays strictly left of chat column

		const narrow = computeExportDialogRect(720, 400);
		expect(narrow.width).toBe(440); // uses outer window instead of clipping at 299px
		expect(narrow.left).toBe(8);
		expect(narrow.right).toBe(448);
		const layout = simulateInnerLayout(narrow.width, 16);
		expect(layout.twoColumn).toBe(false); // collapsed to single column
		expect(layout.overflows).toBe(false);
		expect(layout.fieldControlWidth).toBeGreaterThan(280);
	});
});
