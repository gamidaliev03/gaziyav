import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setLanguage, t, useLang } from "@/i18n";
import { RU } from "@/i18n/ru";
import { translateText } from "@/i18n/lookup";
import { formatThumbnailAspect } from "@/app/projects/new-project";
import {
	formatExportBytes,
	videoRequest,
	withOwnedCoverBitmap,
	type ExportCoverPayload,
} from "@/components/editor/export-button";
import { resolutionLabel } from "@/export/target";
import { MediaDragOverlay } from "@/components/editor/panels/assets/drag-overlay";
import { ImmediateBadge, Help } from "@/settings/parts";
import { AiSection } from "@/settings/ai-section";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

const WEB_SRC = path.resolve(import.meta.dir, "../../..");
const REPO_ROOT = path.resolve(WEB_SRC, "../../..");
const readWeb = (rel: string) => fs.readFileSync(path.join(WEB_SRC, rel), "utf8");
const readRepo = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

afterEach(() => {
	setLanguage("en");
	useLang.setState({ lang: "en", choice: "en", code: "en" });
});

describe("ECO-01: Projects Home (/projects) unification & defect fixes", () => {
	test("DEF-07: maps 'Open project' to 'Открыть' (never 'Открыто') and aligns all 6 menu items with leading icons", () => {
		expect(RU["Open project"]).toBe("Открыть");
		expect(RU["Open project"]).not.toBe("Открыто");

		const src = readWeb("app/projects/page.tsx");
		expect(src).toContain('t("Open project")');
		// Both ContextMenu and DropdownMenu must use t("Open project") with a leading icon (never bare <ContextMenuItem onClick={actions.open}>Open</ContextMenuItem>)
		expect(src).not.toContain("<ContextMenuItem onClick={actions.open}>Open</ContextMenuItem>");
		expect(src).not.toContain("<DropdownMenuItem onClick={actions.open}>Open</DropdownMenuItem>");
	});

	test("renders visible Projects heading + brand mark, studio FirstProject dropzone with 16:9 / 9:16 / 1:1 quick-create pills, and List view headers", () => {
		const src = readWeb("app/projects/page.tsx");
		// Visible h1 instead of sr-only void
		expect(src).not.toContain('<h1 className="sr-only">Projects</h1>');
		expect(src).toMatch(/<h1\b[^>]*>[\s\S]*?t\("Projects"\)/);
		// Upgraded FirstProject dropzone with format hint & quick-create aspect pills
		expect(src).toContain("MP4, MOV, PNG, MP3");
		expect(src).toContain("data-home-quick-format=");
		// List view column headers (DEF-QA-02: exact 78px offset = aspect-video h-9 64px + gap-3.5 14px)
		expect(src).toContain("data-projects-list-header");
		expect(src).toContain("pl-[4.875rem]");
		expect(src).not.toContain("pl-[3.25rem]");
	});

	test("DEF-21 part 1: Grid cards use aspect-video (non-cropping) with subtle aspect pill, h-8 unified toolbar, bg-primary/18 placeholder, cancellation & memoized start", () => {
		const src = readWeb("app/projects/page.tsx");
		const trashSrc = readWeb("app/projects/trash-view.tsx");

		// Grid card & skeleton use aspect-video rather than cropping 16:9 into aspect-square
		expect(src).not.toContain("aspect-square");
		expect(src).toContain("aspect-video");
		expect(src).toContain("data-project-aspect");
		// Unified h-8 toolbar buttons and no hardcoded rgb(232_163_61/0.18)
		expect(src).toContain("TOOLBAR_BUTTON =");
		expect(src).not.toContain("rgb(232_163_61/0.18)");
		expect(src).toContain("bg-primary/18");
		// useBlackThumbnail / thumbnail inspection has cancellation guard
		expect(src).toMatch(/let cancelled = false;[\s\S]*?return \(\) => \{[\s\S]*?cancelled = true;/);
		// useStartProject memoizes start with useCallback so keydown listener does not churn
		expect(src).toMatch(/const start = useCallback\(/);
		// Toasts and visible strings localized via t()
		expect(src).not.toContain('toast.error("Couldn\'t create a project"');
		expect(trashSrc).not.toContain('toast("Restored")');
		expect(trashSrc).not.toContain('toast("Deleted")');
	});

	test("formatThumbnailAspect accurately classifies standard video ratios and safely rejects invalid dimensions", () => {
		expect(formatThumbnailAspect(1920, 1080)).toBe("16:9");
		expect(formatThumbnailAspect(1080, 1920)).toBe("9:16");
		expect(formatThumbnailAspect(1080, 1080)).toBe("1:1");
		expect(formatThumbnailAspect(1440, 1080)).toBe("4:3");
		expect(formatThumbnailAspect(1080, 1350)).toBe("4:5");
		expect(formatThumbnailAspect(2560, 1080)).toBe("21:9");
		expect(formatThumbnailAspect(2000, 1000)).toBe("2.0:1");
		// Counterexamples: zero, negative, NaN, Infinity
		expect(formatThumbnailAspect(0, 1080)).toBeNull();
		expect(formatThumbnailAspect(1920, 0)).toBeNull();
		expect(formatThumbnailAspect(-1920, 1080)).toBeNull();
		expect(formatThumbnailAspect(Number.NaN, 1080)).toBeNull();
		expect(formatThumbnailAspect(Number.POSITIVE_INFINITY, 1080)).toBeNull();
	});
});

describe("ECO-02: Export Dialog runtime/memory fixes & visual polish (DEF-19)", () => {
	test("CoverDialog manages painters safely for React 19 StrictMode and revokes picture.url on unmount", () => {
		const src = readWeb("components/editor/export-button.tsx");
		const coverIdx = src.indexOf("function CoverDialog(");
		const exportIdx = src.indexOf("function ExportDialog(");
		expect(coverIdx).toBeGreaterThan(0);
		const coverSrc = src.slice(coverIdx, exportIdx);

		// Must NOT lazily allocate painters.current ??= during render without StrictMode-safe lifecycle
		expect(coverSrc).not.toContain("painters.current ??=");
		expect(coverSrc).toContain("stillFramePainter(editor, frameSize)");
		expect(coverSrc).toContain("stillFramePainter(editor, thumbSize)");
		expect(coverSrc).toContain("dispose()");
		// Must revoke picture blob URL on change & unmount via effect cleanup
		expect(coverSrc).toMatch(/useEffect\(\(\) => \{[\s\S]*?URL\.revokeObjectURL/);
	});

	test("DEF-QA-01: Cover never retains live ImageBitmap in state/covers Map; reopen-2, immediate export, Retry after unmount, and error-path close owned bitmaps cleanly", async () => {
		const src = readWeb("components/editor/export-button.tsx");
		const coverTypeStart = src.indexOf("interface Cover {");
		const coverTypeEnd = src.indexOf("}", coverTypeStart);
		const coverTypeSrc = src.slice(coverTypeStart, coverTypeEnd + 1);
		expect(coverTypeSrc).not.toContain("ImageBitmap");
		expect(coverTypeSrc).not.toContain("image:");

		const pickStart = src.indexOf("const pickCover = async");
		const pickSlice = src.slice(pickStart, pickStart + 900);
		expect(pickSlice).toContain("bitmap.close()");
		expect(pickSlice).toContain("finally");

		const runStart = src.indexOf("async function runExport(");
		const runEnd = src.indexOf("async function runAudioExport(", runStart);
		expect(runStart).toBeGreaterThan(0);
		expect(runEnd).toBeGreaterThan(runStart);
		const runSlice = src.slice(runStart, runEnd);
		expect(runSlice).toContain("withOwnedCoverBitmap(options, coverPayload");
		expect(runSlice).toContain("videoRequest(options, delivery, withCaptions, manifest, coverPayload)");

		// Runtime behavioral regression test: reopen #2 + immediate export + Retry after dialog unmount + counterexamples
		type FakeBitmap = ImageBitmap & { id: number; closed: boolean };
		const created: FakeBitmap[] = [];
		const originalCreateImageBitmap = globalThis.createImageBitmap;
		globalThis.createImageBitmap = (async () => {
			const bitmap: FakeBitmap = {
				id: created.length + 1,
				width: 1280,
				height: 720,
				closed: false,
				close() {
					if (this.closed) throw new DOMException("ImageBitmap is already closed", "InvalidStateError");
					this.closed = true;
				},
			};
			created.push(bitmap);
			return bitmap;
		}) as typeof globalThis.createImageBitmap;

		try {
			const coverPayload: ExportCoverPayload = {
				blob: new Blob(["fake-png"], { type: "image/png" }),
				seconds: 0.1,
				dataUrl: "data:image/png;base64,ZmFrZQ==",
			};
			const baseOptions = {
				format: "mp4",
				quality: "high",
				includeAudio: true,
			} as Parameters<typeof withOwnedCoverBitmap>[0];
			const delivery: Parameters<typeof videoRequest>[1] = {
				filename: "demo.mp4",
				target: {
					container: "mp4",
					codec: "h264",
					width: 1920,
					height: 1080,
					fps: 30,
					bitrate: 8_000_000,
					color: "sdr",
					bitDepth: 8,
					hardware: false,
				},
				seconds: 5,
				label: "H.264",
			};

			// 1) Reopen #2 + immediate export: decodes fresh bitmap #1, passes live bitmap to run, closes in finally
			let seenFirstId = 0;
			let firstClosedDuringRun = true;
			const firstResult = await withOwnedCoverBitmap(baseOptions, coverPayload, async (resolved) => {
				const img = resolved.cover?.image as FakeBitmap | undefined;
				seenFirstId = img?.id ?? 0;
				firstClosedDuringRun = img?.closed ?? true;
				expect(resolved.cover?.seconds).toBe(0.1);
				return "exported-1";
			});
			expect(firstResult).toBe("exported-1");
			expect(seenFirstId).toBe(1);
			expect(firstClosedDuringRun).toBe(false);
			expect(created[0]?.closed).toBe(true);

			// 2) After ExportDialog unmounts, Retry serializes journal via cached dataUrl (zero closed-bitmap access / InvalidStateError)
			//    and decodes a brand-new export-owned bitmap #2 that closes after run completes
			const retryReq = videoRequest(baseOptions, delivery, false, undefined, coverPayload);
			expect(retryReq.kind).toBe("video");
			if (retryReq.kind === "video") {
				expect(retryReq.cover).toEqual({
					dataUrl: "data:image/png;base64,ZmFrZQ==",
					seconds: 0.1,
				});
			}
			let seenSecondId = 0;
			await withOwnedCoverBitmap(baseOptions, coverPayload, async (resolved) => {
				const img = resolved.cover?.image as FakeBitmap | undefined;
				seenSecondId = img?.id ?? 0;
				expect(img?.closed).toBe(false);
				return "exported-retry";
			});
			expect(seenSecondId).toBe(2);
			expect(created[1]?.closed).toBe(true);

			// 3) Counterexample: run throws -> owned bitmap #3 MUST still be closed in finally
			await expect(
				withOwnedCoverBitmap(baseOptions, coverPayload, async () => {
					throw new Error("encoder failure");
				}),
			).rejects.toThrow("encoder failure");
			expect(created.length).toBe(3);
			expect(created[2]?.closed).toBe(true);

			// 4) Counterexample: disabled cover (seconds <= 0 or undefined) -> never calls createImageBitmap & omits journal cover
			await withOwnedCoverBitmap(baseOptions, { ...coverPayload, seconds: 0 }, async (resolved) => {
				expect(resolved.cover).toBeUndefined();
			});
			await withOwnedCoverBitmap(baseOptions, undefined, async (resolved) => {
				expect(resolved.cover).toBeUndefined();
			});
			expect(created.length).toBe(3);
			const noCoverReq = videoRequest(baseOptions, delivery, false, undefined, { ...coverPayload, seconds: 0 });
			expect(noCoverReq.kind).toBe("video");
			if (noCoverReq.kind === "video") {
				expect(noCoverReq.cover).toBeUndefined();
			}
		} finally {
			globalThis.createImageBitmap = originalCreateImageBitmap;
		}
	});

	test("DEF-19: frosted Edit cover pill, >=24px remove target, bordered Name input, non-overlapping More below hint, clean casing, localized sizes, Recommended -> Рекомендуемый, Sparkles AI button", () => {
		const src = readWeb("components/editor/export-button.tsx");

		// Frosted glass Edit cover button (not competing solid bg-primary)
		expect(src).not.toContain('className="bg-primary text-primary-foreground absolute top-1.5 left-1.5');
		expect(src).toContain("bg-black/65");
		expect(src).toContain("backdrop-blur-md");
		// Remove cover button >=24px (size-6) with focus-visible ring
		expect(src).toMatch(/data-export-cover-remove[\s\S]{0,300}focus-visible|focus-visible[\s\S]{0,300}data-export-cover-remove/);
		expect(src).toMatch(/size-6[\s\S]{0,250}data-export-cover-remove|data-export-cover-remove[\s\S]{0,250}size-6/);
		// Non-overlapping "More below" hint (not absolute inset-x-0 bottom-0 overlapping interactive rows)
		expect(src).not.toContain('absolute inset-x-0 bottom-0 z-10 hidden h-10');
		// Clean casing: MP4, MOV, lowercase p (1080p/720p/240p)
		expect(src).toContain('{ value: "mov", label: "mov".toUpperCase() }');
		expect(src).toContain('{ value: "mp4", label: "mp4".toUpperCase() }');
		expect(src).toContain('resolutionLabel(value).replace(/P$/, "p")');
		expect(src).not.toContain('label: `${value}P`');
		expect(resolutionLabel(1080).replace(/P$/, "p")).toBe("1080p");
		expect(resolutionLabel(720).replace(/P$/, "p")).toBe("720p");
		expect(resolutionLabel(2160).replace(/P$/, "p")).toBe("4K");
		// Localized bitrate label & size units (EN & RU counterexample check)
		expect(RU.Recommended).toBe("Рекомендуемый");
		expect(RU.Recommended).not.toBe("Подходит для задачи");
		setLanguage("en");
		expect(formatExportBytes(640_000)).toBe("640 KB");
		expect(formatExportBytes(8_200_000)).toBe("8.2 MB");
		expect(formatExportBytes(25_000_000)).toBe("25 MB");
		expect(formatExportBytes(1_400_000_000)).toBe("1.4 GB");
		setLanguage("ru");
		expect(formatExportBytes(640_000)).toBe("640 КБ");
		expect(formatExportBytes(8_200_000)).toBe("8.2 МБ");
		expect(formatExportBytes(25_000_000)).toBe("25 МБ");
		expect(formatExportBytes(1_400_000_000)).toBe("1.4 ГБ");
		// SparklesIcon accent on Optimize with AI
		expect(src).toContain("SparklesIcon");
		// Preserve 2-line wrap on export-clips-toggle
		expect(src).toContain('data-testid="export-clips-toggle"');
		expect(src).toContain("whitespace-normal");
	});
});

describe("ECO-03: Editor Header, Share Button, Media Panel & Project Settings", () => {
	test("DEF-20: ShareButton uses crisp share/send icon instead of bare chevron, shows 'Share & publish' tooltip via Hint without duplicate native title", () => {
		const src = readWeb("components/editor/share-button.tsx");
		expect(src).not.toContain("ArrowDown01Icon");
		expect(src).toMatch(/Share08Icon|SentIcon/);
		expect(src).toContain('t("Share & publish")');
		expect(src).not.toContain('title={t("Share & publish")}');
		expect(RU["Share & publish"]).toBeTruthy();
	});

	test("EditorHeader styles fullChat Back with Button ghost sm, tightens ProjectNameInput to h-7, removes dead ShortcutsButton", () => {
		const src = readWeb("components/editor/editor-header.tsx");
		expect(src).not.toContain("function ShortcutsButton");
		expect(src).toMatch(/data-chat-toggle="open"[\s\S]{0,120}|variant="ghost"[\s\S]{0,120}data-chat-toggle="open"/);
		expect(src).not.toContain('<button type="button" className="hover:bg-accent rounded-md px-3 py-1 text-sm" data-chat-toggle="open"');
		// ProjectNameInput uses h-7 with focus-visible
		const inputIdx = src.indexOf("function ProjectNameInput");
		const inputSrc = src.slice(inputIdx, inputIdx + 900);
		expect(inputSrc).toContain("h-7");
		expect(inputSrc).toContain("focus-visible:");
	});

	test("MediaDragOverlay & MediaView: upgraded studio empty card (EN/RU/drag/processing/hidden), padded rounded-xl SelectableItem (DEF-20 part 2), localized player aria-label", () => {
		const overlayHtml = renderToStaticMarkup(
			createElement(MediaDragOverlay, { isVisible: true, onClick: () => {} }),
		);
		expect(overlayHtml).toContain("data-media-empty");
		expect(overlayHtml).toContain("Drop media or press ⌘I");
		expect(overlayHtml).toContain("MP4, MOV, PNG, MP3");
		expect(overlayHtml).toContain("focus-visible:");

		// Drag-over, processing, hidden, and RU counterexamples
		const dragHtml = renderToStaticMarkup(
			createElement(MediaDragOverlay, { isVisible: true, isDragOver: true, onClick: () => {} }),
		);
		expect(dragHtml).toContain("Drop files");
		const procHtml = renderToStaticMarkup(
			createElement(MediaDragOverlay, { isVisible: true, isProcessing: true, progress: 42, onClick: () => {} }),
		);
		expect(procHtml).toContain("42%");
		expect(renderToStaticMarkup(createElement(MediaDragOverlay, { isVisible: false }))).toBe("");

		setLanguage("ru");
		const ruOverlayHtml = renderToStaticMarkup(
			createElement(MediaDragOverlay, { isVisible: true, onClick: () => {} }),
		);
		expect(ruOverlayHtml).toContain("Перетащите медиа или нажмите ⌘I");
		expect(ruOverlayHtml).toContain("Поддерживаются MP4, MOV, PNG, MP3…");

		const assetsSrc = readWeb("components/editor/panels/assets/views/assets.tsx");
		expect(assetsSrc).toContain("p-1.5");
		expect(assetsSrc).toContain("rounded-xl");
		expect(assetsSrc).not.toContain("`Pause ${item.name} in the player`");
		expect(assetsSrc).toContain('t("Pause {name} in the player"');
		expect(RU["Pause {name} in the player"]).toBeTruthy();
		expect(RU["Play {name} in the player"]).toBeTruthy();
	});

	test("DEF-08, DEF-14 & DEF-QA-05: Project Settings renders visible 'Project settings' title, bordered SelectTrigger, exact 'Light'/'Custom' in EN and 'Слабое'/'Своё' in RU", () => {
		const src = readWeb("components/editor/panels/assets/views/settings/index.tsx");
		expect(src).toContain('t("Project settings")');
		expect(src).not.toContain("bg-transparent border-none p-1 h-auto");
		expect(src).toContain('t("Light blur")');
		expect(src).toContain('lightBlur !== "Light blur"');
		expect(src).toContain('t("Custom ratio")');
		expect(src).toContain('customRatio !== "Custom ratio"');

		expect(RU["Light blur"]).toBe("Слабое");
		expect(RU["Custom ratio"]).toBe("Своё");

		// Runtime EN vs RU check for both disambiguated labels
		setLanguage("en");
		const enLight = t("Light blur");
		const enCustom = t("Custom ratio");
		expect(enLight !== "Light blur" ? enLight : t("Light")).toBe("Light");
		expect(enCustom !== "Custom ratio" ? enCustom : t("Custom")).toBe("Custom");

		setLanguage("ru");
		const ruLight = t("Light blur");
		const ruCustom = t("Custom ratio");
		expect(ruLight !== "Light blur" ? ruLight : t("Light")).toBe("Слабое");
		expect(ruCustom !== "Custom ratio" ? ruCustom : t("Custom")).toBe("Своё");
	});
});

describe("ECO-04: App Settings, Shortcuts Dialog, Cmd+K Command Palette & Agent Setup", () => {
	test("DEF-09 & DEF-14: App Settings icons, 'days' -> 'дней', 'Notifications' -> 'Уведомления', compact right-aligned footer, localized sizes, no inline lang ternaries in parts/ai-section", () => {
		const dialogSrc = readWeb("settings/settings-dialog.tsx");
		const partsSrc = readWeb("settings/parts.tsx");
		const aiSrc = readWeb("settings/ai-section.tsx");

		// Sidebar icons + transition-colors + focus-visible:ring-2 + DEF-QA-03 widened desktop nav (w-52 prevents clipping "Производительность")
		expect(dialogSrc).toMatch(/SECTIONS:[\s\S]*?icon:/);
		expect(dialogSrc).toContain("transition-colors");
		expect(dialogSrc).toContain("focus-visible:ring-2");
		expect(dialogSrc).toContain("@min-[40rem]/settings:w-52");
		expect(dialogSrc).not.toContain("@min-[40rem]/settings:w-44");

		// DEF-09 & DEF-QA-05: "Auto delete cache older than" + "days" reads naturally in BOTH EN and RU
		expect(dialogSrc).not.toContain('t("days ago")');
		expect(dialogSrc).not.toContain('t("Auto delete cache from")');
		expect(dialogSrc).toContain('t("Auto delete cache older than")');
		expect(dialogSrc).toContain('t("days")');
		expect(RU["Auto delete cache older than"]).toBe("Автоудаление кэша старше");
		expect(RU.days).toBe("дней");
		setLanguage("en");
		expect(`${t("Auto delete cache older than")} 30 ${t("days")}`).toBe("Auto delete cache older than 30 days");
		setLanguage("ru");
		expect(`${t("Auto delete cache older than")} 30 ${t("days")}`).toBe("Автоудаление кэша старше 30 дней");

		// DEF-14: plural Notifications heading
		expect(dialogSrc).not.toContain('t("Notification")');
		expect(dialogSrc).toContain('t("Notifications")');
		expect(RU.Notifications).toBe("Уведомления");

		// DEF-14: compact right-aligned footer (no jarring 790px flex-1 bar jump)
		const footerStart = dialogSrc.indexOf("data-settings-footer");
		const footerSlice = dialogSrc.slice(footerStart - 80, footerStart + 420);
		expect(footerSlice).toContain("justify-end");
		expect(footerSlice).not.toContain('className="flex-1"');

		// Localized MB/GB patterns in RU_PATTERNS
		setLanguage("ru");
		expect(translateText("Download · 574 MB")).toBe("Скачать · 574 МБ");
		expect(translateText("574 MB")).toBe("574 МБ");
		expect(translateText("1.2 GB")).toBe("1.2 ГБ");

		// No inline lang === "ru" ternaries in parts.tsx or ai-section.tsx
		expect(partsSrc).not.toContain('lang === "ru" ?');
		expect(aiSrc).not.toContain('lang === "ru" ?');

		// ImmediateBadge & Help still render cleanly in EN and RU
		setLanguage("ru");
		expect(renderToStaticMarkup(createElement(ImmediateBadge, { id: "x" }))).toContain("Применяется сразу");
		expect(renderToStaticMarkup(createElement(Help, { label: "Кэш", children: "Текст" }))).toContain("Справка: Кэш");
		expect(renderToStaticMarkup(createElement(AiSection))).toContain("Применяется сразу");
	});

	test("DEF-13: Shortcuts dialog orders [Cancel] LEFT and [Save] RIGHT, aligns title to 'Keyboard shortcuts', and renders <kbd> keycaps", () => {
		const src = readWeb("actions/components/shortcuts-dialog.tsx");
		const cancelIdx = src.indexOf('data-testid="shortcuts-cancel"');
		const saveIdx = src.indexOf('data-testid="shortcuts-save"');
		expect(cancelIdx).toBeGreaterThan(0);
		expect(saveIdx).toBeGreaterThan(0);
		expect(cancelIdx).toBeLessThan(saveIdx);

		expect(src).toContain('t("Keyboard shortcuts")');
		expect(src).not.toContain("<DialogTitle className=\"pl-9\">Shortcuts</DialogTitle>");
		expect(src).toContain("<kbd");
		expect(RU["Keyboard shortcuts"]).toBe("Сочетания клавиш");
	});

	test("Cmd+K Command Palette exposes 6 curated quick actions on empty query, supports RU/EN search + counterexample, category micro-icons, <kbd> shortcut badges, and capitalized Esc pill", async () => {
		await installOpenCutWasm();
		const toolsMod = await import("@/components/editor/tool-search/tools");
		const quick = toolsMod.quickTools();
		expect(quick.map((item) => item.id)).toEqual([
			"action:export-project",
			"canvas-open",
			"action:show-captions",
			"action:split",
			"app-settings",
			"action:show-shortcuts",
		]);
		expect(toolsMod.findTools("настройки").some((item) => item.id === "app-settings")).toBe(true);
		expect(toolsMod.findTools("settings").some((item) => item.id === "app-settings")).toBe(true);
		// Counterexample: unknown query yields empty result list
		expect(toolsMod.findTools("zzz_nonexistent_tool_xyz")).toEqual([]);

		const src = readWeb("components/editor/tool-search/tool-search.tsx");
		expect(src).toContain("quickTools");
		expect(src).toContain("iconForTool");
		expect(src).toContain(">Esc</kbd>");
		expect(src).not.toContain(">esc</kbd>");
		expect(src).toContain("font-mono");
		// DEF-QA-04 & DEF-QA-R2-01: "Быстрые действия" never wraps into 2 lines AND SearchBody/listRef carry min-w-0 so CSS Grid DialogContent never inflates past max-w-lg
		expect(src).toContain('<div className="flex w-full min-w-0 flex-col">');
		expect(src).toContain('<div ref={listRef} className="max-h-[50vh] min-w-0 overflow-y-auto py-1.5"');
		expect(src).toContain('className="text-muted-foreground shrink-0 whitespace-nowrap text-[11px] font-medium" data-tool-quick-heading=""');
		expect(src).toContain("min-w-0 truncate");
	});

	test("agent-setup.tsx replaces raw native radio/select and Unicode ✓ with Radix controls, Tick02Icon, and focus-visible rings", () => {
		const src = readWeb("agent/components/agent-setup.tsx");
		expect(src).not.toContain('type="radio"');
		expect(src).not.toContain("<select");
		expect(src).not.toContain("✓");
		expect(src).toContain("Tick02Icon");
		expect(src).toContain("SelectTrigger");
		expect(src).toContain("focus-visible:ring-2");
	});
});

describe("ECO-05: AI Chat Sidebar (DEF-11)", () => {
	test("localizes reasoning effort (Low -> Быстрый, Medium -> Средний, High -> Глубокий), adds 6 semantic starter card accents with subtitles, and wires close × button", async () => {
		const ruMod = await import(path.join(REPO_ROOT, "desktop/modules/agent/i18n/ru.mjs"));
		expect(ruMod.RU_EFFORT?.low).toBe("Быстрый");
		expect(ruMod.RU_EFFORT?.medium).toBe("Средний");
		expect(ruMod.RU_EFFORT?.high).toBe("Глубокий");

		const bundle = readRepo("desktop/modules/agent/page/assets/index-BQVbfSCn.js");
		const css = readRepo("desktop/modules/agent/page/assets/index-BFQ_ZF8o.css");

		// Effort localization in chat bundle
		expect(bundle).toContain("Быстрый");
		expect(bundle).toContain("Средний");
		expect(bundle).toContain("Глубокий");

		// 6 semantic 1.0.110 starter card tones + subtitle rendering + CSS definitions
		for (const tone of ["blue", "emerald", "amber", "violet", "rose", "sky"]) {
			expect(bundle).toContain(`"${tone}"`);
			expect(css).toContain(`[data-tone="${tone}"]`);
		}
		expect(bundle).toContain("gz-starter-card");
		expect(css).toContain(".gz-starter-card");

		// Header close × button wired to setChatOpen(false)
		expect(bundle).toContain("Закрыть чат");
		expect(bundle).toContain("Close chat");
		expect(bundle).toContain("data-chat-close");
		expect(bundle).toContain("setChatOpen?.(!1)");
	});
});
