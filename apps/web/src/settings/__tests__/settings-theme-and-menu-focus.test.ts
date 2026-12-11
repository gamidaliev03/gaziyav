import { describe, expect, test } from "bun:test";
import path from "node:path";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";

const browserTest = test.skipIf(!findChromeExecutable());
const WEB_ROOT = path.resolve(import.meta.dir, "../../..");

const SETTINGS_STUBS = {
	"@/components/ui/icon": "export const HugeiconsIcon = () => null; export const fold = () => null;",
	"@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", WEB_ROOT))};`,
	"@/timeline/creation": "export const setStillSeconds = () => {};",
	"./project-defaults": "export const ProjectDefaultsSync = () => null;",
	"./ai-section": "export const AiSection = () => null;",
	"./ondevice-slot": "export const OndeviceSlot = () => null;",
	"@/mcp/claude-section": "export const ClaudeSection = () => null;",
	"@/mcp/codex-section": "export const CodexSection = () => null;",
	"@/share/components/share-settings": "export const ShareSettings = () => null;",
	"@/ondevice/components/ondevice-dialogs": "export const LibraryRow = () => null;",
	"@/export/build/cache-client": "export const clearContentCache=async()=>{}, clearExportCache=async()=>{}, readContentCacheInfo=async()=>null, readExportCacheInfo=async()=>null;",
	"@/export/build/switch": "export const buildExportOn = () => false;",
};

const BUG01_FIXTURE = `
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "next-themes";
import { SettingsDialog } from "@/settings/settings-dialog";
import { useSettingsStore } from "@/settings/settings-store";
import { useThemeStore } from "@/themes/store";

useSettingsStore.setState({ open: true, section: "appearance" });

function Harness() {
	useEffect(() => {
		(window as any).__openSettings = (section = "appearance") =>
			useSettingsStore.setState({ open: true, section });
		(window as any).__themeState = () => ({
			open: useSettingsStore.getState().open,
			htmlClass: document.documentElement.className,
			gzMotion: document.documentElement.getAttribute("data-gz-motion"),
			storeMotion: useThemeStore.getState().state.motion,
			localTheme: localStorage.getItem("theme"),
			lightSelected: document.querySelector('[data-theme-mode="light"]')?.getAttribute("aria-selected") ?? null,
			darkSelected: document.querySelector('[data-theme-mode="dark"]')?.getAttribute("aria-selected") ?? null,
			reducedSelected: document.querySelector('[data-theme-motion="reduced"]')?.getAttribute("aria-selected") ?? null,
		});
		(window as any).__ready = true;
	}, []);
	return (
		<ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
			<SettingsDialog />
		</ThemeProvider>
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

const BUG02_FIXTURE = `
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function Harness() {
	const [dialogOpen, setDialogOpen] = useState(false);
	const [alertOpen, setAlertOpen] = useState(false);

	useEffect(() => {
		(window as any).__ready = true;
	}, []);

	return (
		<div className="p-4">
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button type="button" data-testid="project-menu">Project Menu</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent>
					<DropdownMenuItem data-testid="open-settings-item" onSelect={() => setDialogOpen(true)}>
						Settings
					</DropdownMenuItem>
					<DropdownMenuSub>
						<DropdownMenuSubTrigger data-testid="more-subtrigger">More</DropdownMenuSubTrigger>
						<DropdownMenuSubContent>
							<DropdownMenuItem data-testid="open-alert-item" onSelect={() => setAlertOpen(true)}>
								Delete project
							</DropdownMenuItem>
						</DropdownMenuSubContent>
					</DropdownMenuSub>
				</DropdownMenuContent>
			</DropdownMenu>

			<Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
				<DialogContent data-testid="settings-modal">
					<DialogHeader>
						<DialogTitle>Settings</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="inside-settings">Inside</button>
				</DialogContent>
			</Dialog>

			<AlertDialog open={alertOpen} onOpenChange={setAlertOpen}>
				<AlertDialogContent data-testid="delete-alert">
					<AlertDialogHeader>
						<AlertDialogTitle>Delete?</AlertDialogTitle>
					</AlertDialogHeader>
					<button type="button" data-testid="inside-alert">Cancel</button>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

describe("1.0.115 Native QA regressions: BUG-01 (Settings Light/Reduced) & BUG-02 (Menu→Dialog Escape focus)", () => {
	browserTest("BUG-01: switching Dark→Light with Reduced Motion inside Settings stays active, persists on Save, and reverts cleanly on Cancel", async () => {
		await withBrowserFixture(
			{
				entrySource: BUG01_FIXTURE,
				stubs: SETTINGS_STUBS,
				bodyHtml: `<div id="root"></div><script>window.process={env:{}}; window.__fixtureErrors=[]; addEventListener("error", e=>{window.__fixtureErrors.push(e.message); window.__ready=true}); addEventListener("unhandledrejection", e=>{window.__fixtureErrors.push(String(e.reason)); window.__ready=true});</script>`,
			},
			async (page) => {
				expect(await page.evaluate("window.__fixtureErrors")).toEqual([]);
				await page.wait(80);

				// 1. Toggle Reduced motion, then click Light look — must NOT trigger mid-session unmount revert!
				await page.evaluate('document.querySelector(\'[data-theme-motion="reduced"]\').click()');
				await page.wait(60);
				await page.evaluate('document.querySelector(\'[data-theme-mode="light"]\').click()');
				await page.wait(120);

				const duringPreview = await page.evaluate<{
					open: boolean;
					htmlClass: string;
					gzMotion: string | null;
					storeMotion: string | undefined;
					localTheme: string | null;
					lightSelected: string | null;
					reducedSelected: string | null;
				}>("window.__themeState()");

				expect(duringPreview.open).toBe(true);
				expect(duringPreview.lightSelected).toBe("true");
				expect(duringPreview.reducedSelected).toBe("true");
				expect(duringPreview.htmlClass).toContain("light");
				expect(duringPreview.localTheme).toBe("light");
				expect(duringPreview.gzMotion).toBe("reduced");
				expect(duringPreview.storeMotion).toBe("reduced");

				// 2. Click Save — Light look + Reduced motion persist after dialog closes
				await page.evaluate('document.querySelector("[data-settings-save]").click()');
				await page.wait(120);
				const afterSave = await page.evaluate<typeof duringPreview>("window.__themeState()");
				expect(afterSave.open).toBe(false);
				expect(afterSave.htmlClass).toContain("light");
				expect(afterSave.localTheme).toBe("light");
				expect(afterSave.gzMotion).toBe("reduced");

				// 3. Reopen, preview Dark + System animations, then Cancel — must cleanly revert to Light + Reduced
				await page.evaluate('window.__openSettings("appearance")');
				await page.wait(80);
				await page.evaluate('document.querySelector(\'[data-theme-mode="dark"]\').click()');
				await page.wait(60);
				await page.evaluate('document.querySelector(\'[data-theme-motion="system"]\').click()');
				await page.wait(60);
				const darkPreview = await page.evaluate<typeof duringPreview>("window.__themeState()");
				expect(darkPreview.htmlClass).toContain("dark");
				expect(darkPreview.gzMotion).toBe("system");

				await page.evaluate('document.querySelector("[data-settings-cancel]").click()');
				await page.wait(120);
				const afterCancel = await page.evaluate<typeof duringPreview>("window.__themeState()");
				expect(afterCancel.open).toBe(false);
				expect(afterCancel.htmlClass).toContain("light");
				expect(afterCancel.localTheme).toBe("light");
				expect(afterCancel.gzMotion).toBe("reduced");
			},
		);
	});

	browserTest("BUG-02: Dialog and AlertDialog opened from DropdownMenu/Submenu restore focus to connected menu trigger on Escape", async () => {
		await withBrowserFixture(
			{
				entrySource: BUG02_FIXTURE,
				bodyHtml: `<div id="root"></div><script>window.process={env:{}}; window.__fixtureErrors=[]; addEventListener("error", e=>{window.__fixtureErrors.push(e.message); window.__ready=true});</script>`,
			},
			async (page) => {
				expect(await page.evaluate("window.__fixtureErrors")).toEqual([]);
				const clickEl = async (selector: string) => {
					const found = await page.evaluate<boolean>(`(() => {
						const el = document.querySelector(${JSON.stringify(selector)});
						if (!el) return false;
						el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }));
						el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
						el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }));
						el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
						el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
						return true;
					})()`);
					if (!found) throw new Error(`Element not found: ${selector}`);
				};

				// 1. Open DropdownMenu via real mouse click, click Settings item -> Dialog opens -> press Escape -> focus returns to project-menu
				await clickEl('[data-testid="project-menu"]');
				await page.wait(120);
				await clickEl('[data-testid="open-settings-item"]');
				await page.wait(180);
				expect(await page.evaluate('Boolean(document.querySelector(\'[data-testid="settings-modal"]\'))')).toBe(true);

				await page.pressKey("Escape", "Escape", 27, 220);
				const afterDialogEsc = await page.evaluate<{ tag: string; testid: string | null }>(
					'({ tag: document.activeElement?.tagName ?? "", testid: document.activeElement?.getAttribute?.("data-testid") ?? null })',
				);
				expect(afterDialogEsc.testid).toBe("project-menu");

				// 2. Open DropdownMenu -> Submenu -> Delete project (AlertDialog) -> Escape -> focus returns to project-menu
				await clickEl('[data-testid="project-menu"]');
				await page.wait(120);
				await page.evaluate(`(() => {
					const el = document.querySelector('[data-testid="more-subtrigger"]');
					el?.focus();
				})()`);
				await page.pressKey("ArrowRight", "ArrowRight", 39, 140);
				await clickEl('[data-testid="open-alert-item"]');
				await page.wait(180);
				expect(await page.evaluate('Boolean(document.querySelector(\'[data-testid="delete-alert"]\'))')).toBe(true);

				await page.pressKey("Escape", "Escape", 27, 220);
				const afterAlertEsc = await page.evaluate<{ tag: string; testid: string | null }>(
					'({ tag: document.activeElement?.tagName ?? "", testid: document.activeElement?.getAttribute?.("data-testid") ?? null })',
				);
				expect(afterAlertEsc.testid).toBe("project-menu");
			},
		);
	});
});
