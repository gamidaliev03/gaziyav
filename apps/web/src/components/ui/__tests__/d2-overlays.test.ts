import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { findChromeExecutable, withBrowserFixture } from "./_browser-harness";

const hasChrome = Boolean(findChromeExecutable());
const browserTest = test.skipIf(!hasChrome);
const UI_DIR = path.resolve(import.meta.dir, "..");
const readUi = (name: string) => fs.readFileSync(path.join(UI_DIR, name), "utf8");

const pointerClickJs = (selector: string) => `(async () => {
	const el = document.querySelector(${JSON.stringify(selector)});
	if (!el) throw new Error('Element not found: ' + ${JSON.stringify(selector)});
	const r = el.getBoundingClientRect();
	const cx = Math.round(r.left + r.width / 2);
	const cy = Math.round(r.top + r.height / 2);
	const opts = { bubbles: true, cancelable: true, button: 0, clientX: cx, clientY: cy, pointerType: 'mouse', isPrimary: true };
	el.dispatchEvent(new PointerEvent('pointermove', opts));
	el.dispatchEvent(new PointerEvent('pointerdown', opts));
	el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: cx, clientY: cy }));
	await new Promise((res) => setTimeout(res, 25));
	el.dispatchEvent(new PointerEvent('pointerup', opts));
	el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: cx, clientY: cy }));
	el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: cx, clientY: cy }));
})()`;

const MENUS_DIALOGS_FIXTURE = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

function Harness() {
	const [checked, setChecked] = useState(false);
	const [lastAction, setLastAction] = useState("");
	const [selectVal, setSelectVal] = useState("opt-1");
	const [rapidOpen, setRapidOpen] = useState(false);

	// Stale-modal guard: an unrelated modal is open on initial mount, then closed before menu opens a new modal.
	const [preModalOpen, setPreModalOpen] = useState(true);
	const [menuModalOpen, setMenuModalOpen] = useState(false);

	// Nested Dialog tests
	const [parentDialogOpen, setParentDialogOpen] = useState(false);
	const [nestedSelectVal, setNestedSelectVal] = useState("a");
	const [nestedAlertOpen, setNestedAlertOpen] = useState(false);

	// Standalone controlled AlertDialog
	const [ctrlAlertOpen, setCtrlAlertOpen] = useState(false);

	// Closing pointer-events test
	const [closingDialogOpen, setClosingDialogOpen] = useState(false);
	const [underneathClicks, setUnderneathClicks] = useState(0);

	(window as any).__d2 = {
		closePreModal: () => setPreModalOpen(false),
		setRapidOpen: (v: boolean) => setRapidOpen(v),
		setClosingDialogOpen: (v: boolean) => setClosingDialogOpen(v),
		getLastAction: () => lastAction,
		getSelectVal: () => selectVal,
		getUnderneathClicks: () => underneathClicks,
		getParentDialogOpen: () => parentDialogOpen,
		getNestedAlertOpen: () => nestedAlertOpen,
	};
	(window as any).__ready = true;

	return (
		<div className="flex flex-col gap-3 p-4">
			<button type="button" data-testid="outside-btn" onClick={() => setUnderneathClicks((n) => n + 1)}>
				Outside Control ({underneathClicks})
			</button>

			{/* Unrelated modal open at mount time to test stale modal-count capture */}
			<Dialog open={preModalOpen} onOpenChange={setPreModalOpen}>
				<DialogContent data-testid="pre-modal">
					<DialogHeader>
						<DialogTitle>Pre Modal</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="pre-modal-inside">Pre Inside</button>
				</DialogContent>
			</Dialog>

			{/* DropdownMenu: keyboard, pointer, checkbox-then-keyboard, outside click, modal opener */}
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button type="button" data-testid="menu-trigger">Actions</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent data-testid="menu-content">
					<DropdownMenuItem data-testid="menu-item-1" onSelect={() => setLastAction("item-1")}>
						Duplicate <DropdownMenuShortcut>⌘D</DropdownMenuShortcut>
					</DropdownMenuItem>
					<DropdownMenuCheckboxItem data-testid="menu-checkbox" checked={checked} onCheckedChange={setChecked}>
						Snap
					</DropdownMenuCheckboxItem>
					<DropdownMenuItem data-testid="menu-open-modal" onSelect={() => setMenuModalOpen(true)}>
						Open Dialog
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>

			<Dialog open={menuModalOpen} onOpenChange={setMenuModalOpen}>
				<DialogContent data-testid="menu-opened-dialog">
					<DialogHeader>
						<DialogTitle>Opened From Menu</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="menu-opened-dialog-inside">Inside Menu Modal</button>
				</DialogContent>
			</Dialog>

			{/* Rapid open-close menu */}
			<DropdownMenu open={rapidOpen} onOpenChange={setRapidOpen}>
				<DropdownMenuTrigger asChild>
					<button type="button" data-testid="rapid-menu-trigger">Rapid Menu</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent data-testid="rapid-menu-content">
					<DropdownMenuItem>One</DropdownMenuItem>
					<DropdownMenuItem>Two</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>

			{/* Long 30-item menu */}
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button type="button" data-testid="long-menu-trigger">Long Menu</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent data-testid="long-menu-content">
					{Array.from({ length: 30 }, (_, i) => (
						<DropdownMenuItem key={i} data-testid={\`long-item-\${i}\`}>
							Long Action {i + 1}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>

			{/* Standalone Select */}
			<Select value={selectVal} onValueChange={setSelectVal}>
				<SelectTrigger data-testid="select-trigger">
					<SelectValue />
				</SelectTrigger>
				<SelectContent data-testid="select-content">
					<SelectItem value="opt-1" data-testid="select-opt-1">Option 1</SelectItem>
					<SelectItem value="opt-2" data-testid="select-opt-2">Option 2</SelectItem>
					<SelectItem value="opt-3" data-testid="select-opt-3">Option 3</SelectItem>
				</SelectContent>
			</Select>

			{/* Standalone uncontrolled AlertDialog */}
			<AlertDialog>
				<AlertDialogTrigger asChild>
					<button type="button" data-testid="alert-uncontrolled-trigger">Delete Uncontrolled</button>
				</AlertDialogTrigger>
				<AlertDialogContent data-testid="alert-uncontrolled-content">
					<AlertDialogHeader>
						<AlertDialogTitle>Delete item?</AlertDialogTitle>
						<AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel data-testid="alert-uncontrolled-cancel">Cancel</AlertDialogCancel>
						<AlertDialogAction data-testid="alert-uncontrolled-confirm">Delete</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			{/* Standalone controlled AlertDialog */}
			<button type="button" data-testid="alert-controlled-trigger" onClick={() => setCtrlAlertOpen(true)}>
				Delete Controlled
			</button>
			<AlertDialog open={ctrlAlertOpen} onOpenChange={setCtrlAlertOpen}>
				<AlertDialogContent data-testid="alert-controlled-content">
					<AlertDialogHeader>
						<AlertDialogTitle>Confirm?</AlertDialogTitle>
						<AlertDialogDescription>Controlled confirmation.</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel data-testid="alert-controlled-cancel">Cancel</AlertDialogCancel>
						<AlertDialogAction>OK</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			{/* Parent Dialog containing nested DropdownMenu, Select, Popover, and AlertDialog */}
			<button type="button" data-testid="parent-dialog-trigger" onClick={() => setParentDialogOpen(true)}>
				Open Parent Dialog
			</button>
			<Dialog open={parentDialogOpen} onOpenChange={setParentDialogOpen}>
				<DialogContent data-testid="parent-dialog-content">
					<DialogHeader>
						<DialogTitle>Parent Dialog</DialogTitle>
					</DialogHeader>
					<div className="flex flex-col gap-2">
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<button type="button" data-testid="nested-menu-trigger">Nested Menu</button>
							</DropdownMenuTrigger>
							<DropdownMenuContent data-testid="nested-menu-content">
								<DropdownMenuItem data-testid="nested-menu-item">Nested Action</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>

						<Select value={nestedSelectVal} onValueChange={setNestedSelectVal}>
							<SelectTrigger data-testid="nested-select-trigger">
								<SelectValue />
							</SelectTrigger>
							<SelectContent data-testid="nested-select-content">
								<SelectItem value="a">Alpha</SelectItem>
								<SelectItem value="b">Beta</SelectItem>
							</SelectContent>
						</Select>

						<Popover>
							<PopoverTrigger asChild>
								<button type="button" data-testid="nested-popover-trigger">Nested Popover</button>
							</PopoverTrigger>
							<PopoverContent data-testid="nested-popover-content">
								<button type="button" data-testid="nested-popover-inside">Inside Popover</button>
							</PopoverContent>
						</Popover>

						<button type="button" data-testid="nested-alert-trigger" onClick={() => setNestedAlertOpen(true)}>
							Open Nested Alert
						</button>
					</div>
				</DialogContent>
			</Dialog>

			<AlertDialog open={nestedAlertOpen} onOpenChange={setNestedAlertOpen}>
				<AlertDialogContent data-testid="nested-alert-content">
					<AlertDialogHeader>
						<AlertDialogTitle>Nested Confirmation</AlertDialogTitle>
						<AlertDialogDescription>Confirm nested action.</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel data-testid="nested-alert-cancel">Cancel</AlertDialogCancel>
						<AlertDialogAction>Confirm</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			{/* Dialog used to test immediate pointer-events: none while [data-state="closed"] */}
			<Dialog open={closingDialogOpen} onOpenChange={setClosingDialogOpen}>
				<DialogContent data-testid="closing-dialog-content">
					<DialogHeader>
						<DialogTitle>Closing Dialog</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="closing-dialog-inside">Inside Closing</button>
				</DialogContent>
			</Dialog>
		</div>
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

const WINDOWS_FIXTURE = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ToolWindow } from "@/components/ui/tool-window";
import { useToolWindows } from "@/components/ui/tool-window-store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkspaceWindow, WsTextButton, type WorkspaceTool } from "@/components/ui/workspace-window";
import { useWorkspaceWindows } from "@/components/ui/workspace-window-store";

function Harness() {
	const [toolOpen, setToolOpen] = useState(false);
	const [wsOpen, setWsOpen] = useState(false);

	const wsTools: WorkspaceTool[] = Array.from({ length: 6 }, (_, i) => ({
		id: \`tool-\${i}\`,
		node: <WsTextButton key={i}>Workspace Tool Action {i + 1}</WsTextButton>,
		menu: <DropdownMenuItem key={i}>Workspace Tool Action {i + 1}</DropdownMenuItem>,
	}));

	(window as any).__win = {
		setToolMax: (on: boolean) => useToolWindows.getState().setMaximised("d2-tool", on),
		setWsMax: (on: boolean) => useWorkspaceWindows.getState().setMaximised("d2-ws", on),
	};
	(window as any).__ready = true;

	return (
		<TooltipProvider>
			<div className="flex flex-col gap-3 p-4">
				<button type="button" data-testid="open-tool-btn" onClick={() => setToolOpen(true)}>
					Open ToolWindow
				</button>
				<button type="button" data-testid="open-ws-btn" onClick={() => setWsOpen(true)}>
					Open WorkspaceWindow
				</button>

				{toolOpen && (
					<ToolWindow
						id="d2-tool"
						title="Very Long Floating Tool Window Title For Folding"
						defaultRect={() => ({ x: 40, y: 60, w: 300, h: 260 })}
						minSize={{ w: 260, h: 200 }}
						toolbar={
							<>
								<button type="button" className="px-3 text-xs whitespace-nowrap" data-testid="tw-tb-1">
									Toolbar Action One
								</button>
								<button type="button" className="px-3 text-xs whitespace-nowrap" data-testid="tw-tb-2">
									Toolbar Action Two
								</button>
							</>
						}
						onClose={() => setToolOpen(false)}
					>
						<div className="p-3">
							<input data-testid="tw-autofocus-input" autoFocus defaultValue="hello" />
						</div>
					</ToolWindow>
				)}

				{wsOpen && (
					<WorkspaceWindow
						id="d2-ws"
						title="Workspace Mixer Title"
						tools={wsTools}
						minSize={{ w: 360, h: 260 }}
						onClose={() => setWsOpen(false)}
					>
						<div className="p-3">
							<input data-testid="ws-autofocus-input" autoFocus defaultValue="world" />
						</div>
					</WorkspaceWindow>
				)}
			</div>
		</TooltipProvider>
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

describe("Package D2: Overlays, Menus, Dialogs, Tool/Workspace Windows & Reduced-Motion", () => {
	browserTest(
		"DropdownMenu: Escape & keyboard return focus, pointer/outside non-steal, checkbox-then-keyboard, stale-modal guard, rapid toggle, and 30-item viewport clamp",
		async () => {
			await withBrowserFixture({ entrySource: MENUS_DIALOGS_FIXTURE, width: 720, height: 600 }, async (page) => {
				const active = () =>
					page.evaluate<{ tag: string | null; testId: string | null }>(`({
						tag: document.activeElement?.tagName ?? null,
						testId: document.activeElement?.getAttribute('data-testid') ?? null,
					})`);

				await page.evaluate(`window.__d2.closePreModal()`);
				await page.wait(220);

				// 1. Keyboard open -> Escape returns focus to trigger
				await page.evaluate(`document.querySelector('[data-testid="menu-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 120);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(1);
				await page.pressKey("Escape", "Escape", 27, 220);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(0);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "menu-trigger" });

				// 2. Mouse open -> Escape ALWAYS returns focus to trigger
				await page.evaluate(`document.querySelector('[data-testid="outside-btn"]').focus()`);
				await page.evaluate(pointerClickJs('[data-testid="menu-trigger"]'));
				await page.wait(120);
				await page.pressKey("Escape", "Escape", 27, 220);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "menu-trigger" });

				// 3. Keyboard open -> Enter selects item and returns focus to trigger
				await page.evaluate(`document.querySelector('[data-testid="menu-trigger"]').focus()`);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 120);
				await page.pressKey("Enter", "Enter", 13, 220);
				expect(await page.evaluate<string>(`window.__d2.getLastAction()`)).toBe("item-1");
				expect(await active()).toEqual({ tag: "BUTTON", testId: "menu-trigger" });

				// 4. Mouse open -> mouse click item preserves pointer non-steal
				await page.evaluate(`(document.activeElement)?.blur?.()`);
				await page.evaluate(pointerClickJs('[data-testid="menu-trigger"]'));
				await page.wait(120);
				await page.evaluate(pointerClickJs('[data-testid="menu-item-1"]'));
				await page.wait(220);
				expect((await active()).testId).not.toBe("menu-trigger");

				// 5. Mouse open -> click OUTSIDE preserves non-steal
				await page.evaluate(`(document.activeElement)?.blur?.()`);
				await page.evaluate(pointerClickJs('[data-testid="menu-trigger"]'));
				await page.wait(120);
				await page.evaluate(
					`document.querySelector('[data-testid="outside-btn"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }))`,
				);
				await page.wait(220);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(0);
				expect((await active()).testId).not.toBe("menu-trigger");

				// 6. Mouse click CheckboxItem (stays open) -> keyboard ArrowUp + Enter returns focus to trigger
				await page.evaluate(pointerClickJs('[data-testid="menu-trigger"]'));
				await page.wait(120);
				await page.evaluate(pointerClickJs('[data-testid="menu-checkbox"]'));
				await page.wait(80);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(1);
				await page.pressKey("ArrowUp", "ArrowUp", 38, 60);
				await page.pressKey("Enter", "Enter", 13, 220);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(0);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "menu-trigger" });

				// 7. Keyboard item opening Dialog never steals focus back (even after pre-modal closed!)
				await page.evaluate(`document.querySelector('[data-testid="menu-trigger"]').focus()`);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 100);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 60);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 60);
				await page.pressKey("Enter", "Enter", 13, 260);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "menu-opened-dialog-inside" });
				await page.pressKey("Escape", "Escape", 27, 250);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="dialog"]').length`)).toBe(0);

				// 8. Rapid open-close leaves zero stuck overlays
				for (let i = 0; i < 5; i++) {
					await page.evaluate(`window.__d2.setRapidOpen(true)`);
					await page.wait(25);
					await page.evaluate(`window.__d2.setRapidOpen(false)`);
					await page.wait(25);
				}
				await page.wait(220);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(0);

				// 9. Long 30-item menu at 720x600 stays inside viewport and scrolls
				await page.evaluate(`document.querySelector('[data-testid="long-menu-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				const longMetrics = await page.evaluate<{
					top: number;
					bottom: number;
					left: number;
					right: number;
					scrollHeight: number;
					clientHeight: number;
				}>(`(() => {
					const el = document.querySelector('[data-testid="long-menu-content"]');
					const r = el.getBoundingClientRect();
					return {
						top: r.top,
						bottom: r.bottom,
						left: r.left,
						right: r.right,
						scrollHeight: el.scrollHeight,
						clientHeight: el.clientHeight,
					};
				})()`);
				expect(longMetrics.top).toBeGreaterThanOrEqual(0);
				expect(longMetrics.bottom).toBeLessThanOrEqual(600);
				expect(longMetrics.left).toBeGreaterThanOrEqual(0);
				expect(longMetrics.right).toBeLessThanOrEqual(720);
				expect(longMetrics.scrollHeight).toBeGreaterThan(longMetrics.clientHeight);
				await page.pressKey("Escape", "Escape", 27, 220);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "long-menu-trigger" });
			});
		},
		25000,
	);

	browserTest(
		"Select, AlertDialog, nested Dialog overlays, closing pointer-events: none, and reduced-motion parity",
		async () => {
			await withBrowserFixture({ entrySource: MENUS_DIALOGS_FIXTURE, width: 720, height: 600 }, async (page) => {
				const active = () =>
					page.evaluate<{ tag: string | null; testId: string | null }>(`({
						tag: document.activeElement?.tagName ?? null,
						testId: document.activeElement?.getAttribute('data-testid') ?? null,
					})`);

				await page.evaluate(`window.__d2.closePreModal()`);
				await page.wait(220);

				// 1. Select: keyboard open -> Escape returns focus to SelectTrigger
				await page.evaluate(`document.querySelector('[data-testid="select-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 120);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="listbox"]').length`)).toBe(1);
				await page.pressKey("Escape", "Escape", 27, 160);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="listbox"]').length`)).toBe(0);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "select-trigger" });

				// 2. Select: mouse click open -> Escape ALWAYS returns focus to SelectTrigger
				await page.evaluate(`(document.activeElement)?.blur?.()`);
				await page.evaluate(pointerClickJs('[data-testid="select-trigger"]'));
				await page.wait(120);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="listbox"]').length`)).toBe(1);
				await page.pressKey("Escape", "Escape", 27, 160);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "select-trigger" });

				// 3. Select: keyboard open -> ArrowDown + Enter returns focus to SelectTrigger
				await page.evaluate(`document.querySelector('[data-testid="select-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 120);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 80);
				await page.pressKey("Enter", "Enter", 13, 160);
				expect(await page.evaluate<string>(`window.__d2.getSelectVal()`)).toBe("opt-2");
				expect(await active()).toEqual({ tag: "BUTTON", testId: "select-trigger" });

				// 4. Select: mouse open -> mouse click item preserves pointer non-steal
				await page.evaluate(`(document.activeElement)?.blur?.()`);
				await page.evaluate(pointerClickJs('[data-testid="select-trigger"]'));
				await page.wait(120);
				await page.evaluate(pointerClickJs('[data-testid="select-opt-3"]'));
				await page.wait(160);
				expect(await page.evaluate<string>(`window.__d2.getSelectVal()`)).toBe("opt-3");
				expect((await active()).testId).not.toBe("select-trigger");

				// 5. Select: mouse open -> click OUTSIDE preserves non-steal
				await page.evaluate(`(document.activeElement)?.blur?.()`);
				await page.evaluate(pointerClickJs('[data-testid="select-trigger"]'));
				await page.wait(120);
				await page.evaluate(
					`document.querySelector('[data-testid="outside-btn"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }))`,
				);
				await page.wait(160);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="listbox"]').length`)).toBe(0);
				expect((await active()).testId).not.toBe("select-trigger");

				// 6. AlertDialog: standalone uncontrolled & controlled restore focus on Escape
				await page.evaluate(`document.querySelector('[data-testid="alert-uncontrolled-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="alertdialog"]').length`)).toBe(1);
				await page.pressKey("Escape", "Escape", 27, 250);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="alertdialog"]').length`)).toBe(0);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "alert-uncontrolled-trigger" });

				await page.evaluate(`document.querySelector('[data-testid="alert-controlled-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				await page.pressKey("Escape", "Escape", 27, 250);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "alert-controlled-trigger" });

				// 7. Nested overlays inside Dialog: Escape closes ONLY inner overlay, keeps parent Dialog open
				await page.evaluate(`document.querySelector('[data-testid="parent-dialog-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				expect(await page.evaluate<boolean>(`window.__d2.getParentDialogOpen()`)).toBe(true);

				// 7a. Nested DropdownMenu inside Dialog
				await page.evaluate(`document.querySelector('[data-testid="nested-menu-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 120);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(1);
				await page.pressKey("Escape", "Escape", 27, 220);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(0);
				expect(await page.evaluate<boolean>(`window.__d2.getParentDialogOpen()`)).toBe(true);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "nested-menu-trigger" });

				// 7b. Nested Select inside Dialog
				await page.evaluate(`document.querySelector('[data-testid="nested-select-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 120);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="listbox"]').length`)).toBe(1);
				await page.pressKey("Escape", "Escape", 27, 160);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="listbox"]').length`)).toBe(0);
				expect(await page.evaluate<boolean>(`window.__d2.getParentDialogOpen()`)).toBe(true);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "nested-select-trigger" });

				// 7c. Nested Popover inside Dialog
				await page.evaluate(`document.querySelector('[data-testid="nested-popover-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 120);
				expect(await page.evaluate<number>(`document.querySelectorAll('[data-testid="nested-popover-content"]').length`)).toBe(1);
				await page.pressKey("Escape", "Escape", 27, 220);
				expect(await page.evaluate<number>(`document.querySelectorAll('[data-testid="nested-popover-content"]').length`)).toBe(0);
				expect(await page.evaluate<boolean>(`window.__d2.getParentDialogOpen()`)).toBe(true);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "nested-popover-trigger" });

				// 7d. Nested Dialog -> AlertDialog: Escape closes ONLY AlertDialog & restores focus inside Dialog
				await page.evaluate(`document.querySelector('[data-testid="nested-alert-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				expect(await page.evaluate<boolean>(`window.__d2.getNestedAlertOpen()`)).toBe(true);
				await page.pressKey("Escape", "Escape", 27, 250);
				expect(await page.evaluate<boolean>(`window.__d2.getNestedAlertOpen()`)).toBe(false);
				expect(await page.evaluate<boolean>(`window.__d2.getParentDialogOpen()`)).toBe(true);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "nested-alert-trigger" });

				// Second Escape closes parent Dialog and returns focus to outer page trigger
				await page.pressKey("Escape", "Escape", 27, 250);
				expect(await page.evaluate<boolean>(`window.__d2.getParentDialogOpen()`)).toBe(false);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "parent-dialog-trigger" });

				// 8. Closing surface [data-state="closed"] immediately releases real Blink hit-testing (elementFromPoint)
				await page.evaluate(`window.__d2.setClosingDialogOpen(true)`);
				await page.wait(160);
				expect(
					await page.evaluate<string>(
						`getComputedStyle(document.querySelector('[data-testid="closing-dialog-content"]')).animationName`,
					),
				).toBe("gz-dialog-in");
				const openHitCheck = await page.evaluate<{ outsidePE: string; hitIsOutside: boolean }>(`(() => {
					const btn = document.querySelector('[data-testid="outside-btn"]');
					const r = btn.getBoundingClientRect();
					const hit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
					return { outsidePE: getComputedStyle(btn).pointerEvents, hitIsOutside: hit === btn };
				})()`);
				expect(openHitCheck).toEqual({ outsidePE: "none", hitIsOutside: false });
				const beforeDlgClicks = await page.evaluate<number>(`window.__d2.getUnderneathClicks()`);
				const closingPointerEvents = await page.evaluate<{
					dialogState: string | null;
					dialogPE: string;
					scrimState: string | null;
					scrimPE: string;
					outsidePE: string;
					hitIsOutside: boolean;
					clicksAfter: number;
				}>(`(async () => {
					const btn = document.querySelector('[data-testid="outside-btn"]');
					const r = btn.getBoundingClientRect();
					const cx = Math.round(r.left + r.width / 2);
					const cy = Math.round(r.top + r.height / 2);
					window.__d2.setClosingDialogOpen(false);
					await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
					const dlg = document.querySelector('[data-testid="closing-dialog-content"]');
					const scrim = document.querySelector('[data-gz-scrim]');
					const hit = document.elementFromPoint(cx, cy);
					if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
					await new Promise((res) => setTimeout(res, 20));
					return {
						dialogState: dlg?.getAttribute('data-state') ?? null,
						dialogPE: dlg ? getComputedStyle(dlg).pointerEvents : 'unmounted',
						scrimState: scrim?.getAttribute('data-state') ?? null,
						scrimPE: scrim ? getComputedStyle(scrim).pointerEvents : 'unmounted',
						outsidePE: getComputedStyle(btn).pointerEvents,
						hitIsOutside: hit === btn,
						clicksAfter: window.__d2.getUnderneathClicks(),
					};
				})()`);
				expect(closingPointerEvents.dialogState).toBe("closed");
				expect(closingPointerEvents.dialogPE).toBe("none");
				expect(closingPointerEvents.scrimState).toBe("closed");
				expect(closingPointerEvents.scrimPE).toBe("none");
				expect(closingPointerEvents.outsidePE).toBe("auto");
				expect(closingPointerEvents.hitIsOutside).toBe(true);
				expect(closingPointerEvents.clicksAfter).toBe(beforeDlgClicks + 1);
				await page.wait(220);

				// Same check for closing DropdownMenu popper wrapper + real hit-tested click underneath
				await page.evaluate(`window.__d2.setRapidOpen(true)`);
				await page.wait(120);
				expect(
					await page.evaluate<string>(
						`getComputedStyle(document.querySelector('[data-testid="rapid-menu-content"]')).animationName`,
					),
				).toBe("gz-popover-in");
				const closingPopoverCheck = await page.evaluate<{ state: string | null; pe: string; wrapperPE: string }>(`(async () => {
					window.__d2.setRapidOpen(false);
					await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
					const pop = document.querySelector('[data-testid="rapid-menu-content"]');
					const wrapper = pop?.closest('[data-radix-popper-content-wrapper]');
					return {
						state: pop?.getAttribute('data-state') ?? null,
						pe: pop ? getComputedStyle(pop).pointerEvents : 'unmounted',
						wrapperPE: wrapper ? getComputedStyle(wrapper).pointerEvents : 'unmounted',
					};
				})()`);
				expect(closingPopoverCheck.state).toBe("closed");
				expect(closingPopoverCheck.pe).toBe("none");
				expect(closingPopoverCheck.wrapperPE).toBe("none");
				await page.wait(200);

				// 9. Reduced-motion parity (html[data-gz-motion="reduced"])
				await page.evaluate(`document.documentElement.setAttribute('data-gz-motion', 'reduced')`);

				await page.evaluate(`document.querySelector('[data-testid="parent-dialog-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 80);
				const reducedDialogAnims = await page.evaluate<{ dialog: string; scrim: string }>(`({
					dialog: getComputedStyle(document.querySelector('[data-testid="parent-dialog-content"]')).animationName,
					scrim: getComputedStyle(document.querySelector('[data-gz-scrim]')).animationName,
				})`);
				expect(reducedDialogAnims).toEqual({ dialog: "none", scrim: "none" });
				await page.pressKey("Escape", "Escape", 27, 80);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="dialog"]').length`)).toBe(0);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "parent-dialog-trigger" });

				await page.evaluate(`document.querySelector('[data-testid="menu-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 80);
				expect(
					await page.evaluate<string>(`getComputedStyle(document.querySelector('[data-testid="menu-content"]')).animationName`),
				).toBe("none");
				await page.pressKey("Escape", "Escape", 27, 80);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(0);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "menu-trigger" });

				// Menu opening Dialog under reduced motion still keeps focus in newly opened Dialog
				await page.evaluate(`document.querySelector('[data-testid="menu-trigger"]').focus()`);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 60);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 40);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 40);
				await page.pressKey("Enter", "Enter", 13, 120);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "menu-opened-dialog-inside" });
				await page.pressKey("Escape", "Escape", 27, 100);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="dialog"]').length`)).toBe(0);

				await page.evaluate(`document.querySelector('[data-testid="alert-uncontrolled-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 80);
				expect(
					await page.evaluate<string>(
						`getComputedStyle(document.querySelector('[data-testid="alert-uncontrolled-content"]')).animationName`,
					),
				).toBe("none");
				await page.pressKey("Escape", "Escape", 27, 80);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="alertdialog"]').length`)).toBe(0);
				expect(await active()).toEqual({ tag: "BUTTON", testId: "alert-uncontrolled-trigger" });
			});
		},
		25000,
	);

	browserTest(
		"ToolWindow & WorkspaceWindow: focus restoration even with autoFocus children, and folded overflow popover/menu auto-closes on maximise/restore",
		async () => {
			await withBrowserFixture(
				{
					entrySource: WINDOWS_FIXTURE,
					width: 960,
					height: 640,
					stubs: {
						"@/demo/flag": 'export const DEMO = false; export const scopedStorageKey = (n) => n;',
					},
				},
				async (page) => {
					const active = () =>
						page.evaluate<{ tag: string | null; testId: string | null }>(`({
							tag: document.activeElement?.tagName ?? null,
							testId: document.activeElement?.getAttribute('data-testid') ?? null,
						})`);

					// 1. ToolWindow: folded toolbar popover auto-closes on maximise/restore, and close restores focus to trigger
					await page.evaluate(`document.querySelector('[data-testid="open-tool-btn"]').focus()`);
					await page.pressKey("Enter", "Enter", 13, 180);
					expect(await page.evaluate<number>(`document.querySelectorAll('[data-tool-window="d2-tool"]').length`)).toBe(1);
					expect((await active()).testId).toBe("tw-autofocus-input");
					expect(await page.evaluate<number>(`document.querySelectorAll('[data-tool-window-more]').length`)).toBe(1);

					// Open folded «⋯» Popover
					await page.evaluate(`document.querySelector('[data-tool-window-more]').click()`);
					await page.wait(120);
					expect(
						await page.evaluate<number>(`document.querySelectorAll('[data-gz-surface="popover"][data-state="open"]').length`),
					).toBe(1);

					// Maximise ToolWindow while folded popover is open -> popover MUST close (zero orphaned popovers!)
					await page.evaluate(`window.__win.setToolMax(true)`);
					await page.wait(220);
					expect(
						await page.evaluate<number>(`document.querySelectorAll('[data-gz-surface="popover"][data-state="open"]').length`),
					).toBe(0);

					// Restore -> folds again; open «⋯» popover, then maximise again -> zero orphans
					await page.evaluate(`window.__win.setToolMax(false)`);
					await page.wait(120);
					expect(await page.evaluate<number>(`document.querySelectorAll('[data-tool-window-more]').length`)).toBe(1);
					await page.evaluate(`document.querySelector('[data-tool-window-more]').click()`);
					await page.wait(120);
					expect(
						await page.evaluate<number>(`document.querySelectorAll('[data-gz-surface="popover"][data-state="open"]').length`),
					).toBe(1);
					await page.evaluate(`window.__win.setToolMax(true)`);
					await page.wait(220);
					expect(await page.evaluate<number>(`document.querySelectorAll('[data-gz-surface="popover"]').length`)).toBe(0);

					// Close ToolWindow -> focus MUST return to open-tool-btn (NOT lost to BODY despite autoFocus input!)
					await page.evaluate(`document.querySelector('[data-tool-window-close]').click()`);
					await page.wait(120);
					expect(await page.evaluate<number>(`document.querySelectorAll('[data-tool-window="d2-tool"]').length`)).toBe(0);
					expect(await active()).toEqual({ tag: "BUTTON", testId: "open-tool-btn" });

					// 2. WorkspaceWindow: folded «⋯» DropdownMenu auto-closes on maximise/restore, and close restores focus
					await page.evaluate(`document.querySelector('[data-testid="open-ws-btn"]').focus()`);
					await page.pressKey("Enter", "Enter", 13, 180);
					expect(await page.evaluate<number>(`document.querySelectorAll('[data-workspace="d2-ws"]').length`)).toBe(1);

					// Reduced-motion check on WorkspaceWindow when enabled
					await page.evaluate(`document.documentElement.setAttribute('data-gz-motion', 'reduced')`);
					expect(
						await page.evaluate<string>(`getComputedStyle(document.querySelector('[data-workspace="d2-ws"]')).animationName`),
					).toBe("none");
					await page.evaluate(`document.documentElement.removeAttribute('data-gz-motion')`);

					// Narrow default workspace window has folded tools under «⋯»
					expect(await page.evaluate<number>(`document.querySelectorAll('[data-workspace-more]').length`)).toBe(1);
					await page.evaluate(pointerClickJs("[data-workspace-more]"));
					await page.wait(120);
					expect(
						await page.evaluate<number>(`document.querySelectorAll('[data-workspace-more-menu][data-state="open"]').length`),
					).toBe(1);

					// Maximise WorkspaceWindow while folded «⋯» menu is open -> menu MUST close (zero orphaned menus!)
					await page.evaluate(`window.__win.setWsMax(true)`);
					await page.wait(220);
					expect(
						await page.evaluate<number>(`document.querySelectorAll('[data-workspace-more-menu][data-state="open"]').length`),
					).toBe(0);

					// Restore WorkspaceWindow -> still zero orphaned menus
					await page.evaluate(`window.__win.setWsMax(false)`);
					await page.wait(120);
					expect(
						await page.evaluate<number>(`document.querySelectorAll('[data-workspace-more-menu][data-state="open"]').length`),
					).toBe(0);

					// Close WorkspaceWindow -> focus MUST return to open-ws-btn (NOT lost despite autoFocus input!)
					await page.evaluate(`document.querySelector('[data-workspace-close]').click()`);
					await page.wait(120);
					expect(await page.evaluate<number>(`document.querySelectorAll('[data-workspace="d2-ws"]').length`)).toBe(0);
					expect(await active()).toEqual({ tag: "BUTTON", testId: "open-ws-btn" });
				},
			);
		},
		30000,
	);

	const QA_FIXTURE = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
	ContextMenu,
	ContextMenuCheckboxItem,
	ContextMenuContent,
	ContextMenuRadioGroup,
	ContextMenuRadioItem,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToolWindow } from "@/components/ui/tool-window";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkspaceWindow } from "@/components/ui/workspace-window";

function QaHarness() {
	// BUG-D2-01: overlapping buttons directly behind closing popper & closing modal dialog + nested dialog control
	const [popOpen, setPopOpen] = useState(false);
	const [dlgOpen, setDlgOpen] = useState(false);
	const [parentOpen, setParentOpen] = useState(false);
	const [childAlertOpen, setChildAlertOpen] = useState(false);
	const [popTargetClicks, setPopTargetClicks] = useState(0);
	const [dlgTargetClicks, setDlgTargetClicks] = useState(0);

	// BUG-D2-02: DropdownMenu with Submenu
	const [subAction, setSubAction] = useState("");

	// BUG-D2-03: Menu / Select / AlertDialog opening ToolWindow / WorkspaceWindow
	const [toolOpen, setToolOpen] = useState(false);
	const [wsOpen, setWsOpen] = useState(false);
	const [winSelectVal, setWinSelectVal] = useState("stay");
	const [alertOpenTool, setAlertOpenTool] = useState(false);

	// BUG-D2-04: ContextMenu checkbox + radio indicators
	const [ctxChecked, setCtxChecked] = useState(true);
	const [ctxRadio, setCtxRadio] = useState("r1");

	// BUG-D2-05: Concurrently open non-modal Popover while AlertDialog / ToolWindow / WorkspaceWindow close
	const [bgPopoverOpen, setBgPopoverOpen] = useState(false);
	const [bgAlertOpen, setBgAlertOpen] = useState(false);

	(window as any).__qa = {
		setPopOpen,
		setDlgOpen,
		setParentOpen,
		setChildAlertOpen,
		setToolOpen,
		setWsOpen,
		setBgPopoverOpen,
		getPopTargetClicks: () => popTargetClicks,
		getDlgTargetClicks: () => dlgTargetClicks,
		getSubAction: () => subAction,
	};
	(window as any).__ready = true;

	return (
		<TooltipProvider>
			<div className="relative h-full w-full p-4">
				{/* Primary & muted color probes for BUG-D2-04 */}
				<span data-testid="primary-probe" className="text-primary">P</span>
				<span data-testid="muted-probe" className="text-muted-foreground">M</span>

				{/* BUG-D2-01: Button positioned directly beneath the centered Dialog */}
				<button
					type="button"
					data-testid="behind-dialog-btn"
					onClick={() => setDlgTargetClicks((n) => n + 1)}
					style={{ position: "fixed", left: "300px", top: "270px", width: "120px", height: "60px" }}
				>
					Behind Dialog ({dlgTargetClicks})
				</button>

				{/* BUG-D2-01: Button positioned directly beneath the DropdownMenu opened from top-left trigger */}
				<button
					type="button"
					data-testid="behind-popper-btn"
					onClick={() => setPopTargetClicks((n) => n + 1)}
					style={{ position: "fixed", left: "16px", top: "56px", width: "160px", height: "80px" }}
				>
					Behind Popper ({popTargetClicks})
				</button>

				<div style={{ position: "fixed", left: "16px", top: "16px" }}>
					<DropdownMenu open={popOpen} onOpenChange={setPopOpen}>
						<DropdownMenuTrigger asChild>
							<button type="button" data-testid="qa-pop-trigger" style={{ height: "32px" }}>
								Popper Trigger
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="start" side="bottom" data-testid="qa-pop-content">
							<DropdownMenuItem>Alpha</DropdownMenuItem>
							<DropdownMenuItem>Beta</DropdownMenuItem>
							<DropdownMenuItem>Gamma</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>

				<Dialog open={dlgOpen} onOpenChange={setDlgOpen}>
					<DialogContent data-testid="qa-dlg-content">
						<DialogHeader>
							<DialogTitle>QA Closing Dialog</DialogTitle>
						</DialogHeader>
						<button type="button" data-testid="qa-dlg-inside">Inside</button>
					</DialogContent>
				</Dialog>

				<Dialog open={parentOpen} onOpenChange={setParentOpen}>
					<DialogContent data-testid="qa-parent-dlg">
						<DialogHeader>
							<DialogTitle>QA Parent</DialogTitle>
						</DialogHeader>
						<button type="button" data-testid="qa-parent-inside">Parent Inside</button>
					</DialogContent>
				</Dialog>
				<AlertDialog open={childAlertOpen} onOpenChange={setChildAlertOpen}>
					<AlertDialogContent data-testid="qa-child-alert">
						<AlertDialogHeader>
							<AlertDialogTitle>Child Alert</AlertDialogTitle>
							<AlertDialogDescription>Nested over parent dialog.</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancel</AlertDialogCancel>
							<AlertDialogAction>OK</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>

				{/* BUG-D2-02: DropdownMenu with Submenu */}
				<div style={{ position: "fixed", left: "220px", top: "16px" }}>
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" data-testid="sub-menu-trigger">Sub Menu</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent data-testid="sub-menu-content">
							<DropdownMenuItem data-testid="sub-menu-top-item">Top</DropdownMenuItem>
							<DropdownMenuSub>
								<DropdownMenuSubTrigger data-testid="sub-trigger">More Options</DropdownMenuSubTrigger>
								<DropdownMenuSubContent data-testid="sub-content">
									<DropdownMenuItem data-testid="sub-item-1" onSelect={() => setSubAction("sub-1")}>
										Sub Action 1
									</DropdownMenuItem>
									<DropdownMenuItem data-testid="sub-item-2" onSelect={() => setSubAction("sub-2")}>
										Sub Action 2
									</DropdownMenuItem>
								</DropdownMenuSubContent>
							</DropdownMenuSub>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>

				{/* BUG-D2-03: DropdownMenu, Select, AlertDialog that open ToolWindow / WorkspaceWindow */}
				<div style={{ position: "fixed", left: "360px", top: "16px" }} className="flex gap-2">
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" data-testid="open-win-menu-trigger">Window Menu</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent data-testid="open-win-menu-content">
							<DropdownMenuItem data-testid="menu-open-tool" onSelect={() => setToolOpen(true)}>
								Open ToolWindow
							</DropdownMenuItem>
							<DropdownMenuItem data-testid="menu-open-ws" onSelect={() => setWsOpen(true)}>
								Open WorkspaceWindow
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>

					<Select
						value={winSelectVal}
						onValueChange={(v) => {
							setWinSelectVal(v);
							if (v === "open-ws") setWsOpen(true);
						}}
					>
						<SelectTrigger data-testid="open-win-select-trigger">
							<SelectValue />
						</SelectTrigger>
						<SelectContent data-testid="open-win-select-content">
							<SelectItem value="stay">Stay</SelectItem>
							<SelectItem value="open-ws" data-testid="select-open-ws">Open Workspace</SelectItem>
						</SelectContent>
					</Select>

					<button type="button" data-testid="alert-tool-trigger" onClick={() => setAlertOpenTool(true)}>
						Alert -> Tool
					</button>
					<AlertDialog open={alertOpenTool} onOpenChange={setAlertOpenTool}>
						<AlertDialogContent data-testid="alert-tool-content">
							<AlertDialogHeader>
								<AlertDialogTitle>Open Tool?</AlertDialogTitle>
								<AlertDialogDescription>Confirms opening tool window.</AlertDialogDescription>
							</AlertDialogHeader>
							<AlertDialogFooter>
								<AlertDialogCancel data-testid="alert-tool-cancel">Cancel</AlertDialogCancel>
								<AlertDialogAction data-testid="alert-tool-confirm" onClick={() => setToolOpen(true)}>
									Open Tool
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>
				</div>

				{/* BUG-D2-04: ContextMenu with checked CheckboxItem & selected RadioItem */}
				<ContextMenu>
					<ContextMenuTrigger asChild>
						<div
							data-testid="ctx-area"
							style={{ position: "fixed", left: "16px", top: "200px", width: "160px", height: "80px" }}
						>
							Right-click me
						</div>
					</ContextMenuTrigger>
					<ContextMenuContent data-testid="ctx-content">
						<ContextMenuCheckboxItem
							data-testid="ctx-checkbox"
							checked={ctxChecked}
							onCheckedChange={(v) => setCtxChecked(Boolean(v))}
						>
							Snap to Grid
						</ContextMenuCheckboxItem>
						<ContextMenuRadioGroup value={ctxRadio} onValueChange={setCtxRadio}>
							<ContextMenuRadioItem value="r1" data-testid="ctx-radio-1">
								Radio One
							</ContextMenuRadioItem>
							<ContextMenuRadioItem value="r2" data-testid="ctx-radio-2">
								Radio Two
							</ContextMenuRadioItem>
						</ContextMenuRadioGroup>
					</ContextMenuContent>
				</ContextMenu>

				{/* BUG-D2-05: Concurrently open non-modal Popover + triggers for AlertDialog / ToolWindow / WorkspaceWindow */}
				<div style={{ position: "fixed", left: "16px", top: "400px" }} className="flex gap-2">
					<Popover open={bgPopoverOpen} onOpenChange={setBgPopoverOpen}>
						<PopoverTrigger asChild>
							<button type="button" data-testid="bg-popover-trigger">BG Popover</button>
						</PopoverTrigger>
						<PopoverContent data-testid="bg-popover-content" side="top">
							<span>Open non-modal popover</span>
						</PopoverContent>
					</Popover>

					<button type="button" data-testid="bg-alert-trigger" onClick={() => setBgAlertOpen(true)}>
						BG Alert
					</button>
					<AlertDialog open={bgAlertOpen} onOpenChange={setBgAlertOpen}>
						<AlertDialogContent data-testid="bg-alert-content">
							<AlertDialogHeader>
								<AlertDialogTitle>With BG Popover</AlertDialogTitle>
								<AlertDialogDescription>Must restore focus even with non-modal popover open.</AlertDialogDescription>
							</AlertDialogHeader>
							<AlertDialogFooter>
								<AlertDialogCancel data-testid="bg-alert-cancel">Cancel</AlertDialogCancel>
								<AlertDialogAction>OK</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>

					<button type="button" data-testid="bg-tool-trigger" onClick={() => setToolOpen(true)}>
						BG Tool
					</button>
					<button type="button" data-testid="bg-ws-trigger" onClick={() => setWsOpen(true)}>
						BG WS
					</button>
				</div>

				{toolOpen && (
					<ToolWindow
						id="qa-tool"
						title="QA Tool Window"
						defaultRect={() => ({ x: 420, y: 320, w: 260, h: 200 })}
						minSize={{ w: 220, h: 160 }}
						onClose={() => setToolOpen(false)}
					>
						<div className="p-2">
							<button type="button" data-testid="qa-tool-inside">Tool Inside</button>
						</div>
					</ToolWindow>
				)}

				{wsOpen && (
					<WorkspaceWindow
						id="qa-ws"
						title="QA Workspace"
						minSize={{ w: 320, h: 220 }}
						onClose={() => setWsOpen(false)}
					>
						<div className="p-2">
							<button type="button" data-testid="qa-ws-inside">WS Inside</button>
						</div>
					</WorkspaceWindow>
				)}
			</div>
		</TooltipProvider>
	);
}

createRoot(document.getElementById("root")!).render(<QaHarness />);
`;

	const QA_STUBS = {
		"@/demo/flag": 'export const DEMO = false; export const scopedStorageKey = (n) => n;',
		"@/components/ui/icon":
			'import React from "react"; export const HugeiconsIcon = ({ className, icon: _icon, ...rest }) => React.createElement("svg", { className, width: 16, height: 16, ...rest });',
	};

	browserTest(
		"QA BUG-D2-01..05 regressions: real elementFromPoint hit-testing during exit, submenu Escape focus, window-open focus guard, ContextMenu primary indicators, and non-modal Popover exclusion",
		async () => {
			await withBrowserFixture({ entrySource: QA_FIXTURE, width: 720, height: 600, stubs: QA_STUBS }, async (page) => {
				const active = () =>
					page.evaluate<{ tag: string | null; testId: string | null; inTool: boolean; inWs: boolean }>(`({
						tag: document.activeElement?.tagName ?? null,
						testId: document.activeElement?.getAttribute('data-testid') ?? null,
						inTool: Boolean(document.activeElement?.closest('[data-tool-window="qa-tool"]')),
						inWs: Boolean(document.activeElement?.closest('[data-workspace="qa-ws"]')),
					})`);

				// === BUG-D2-01a: Closing Popper wrapper passes real elementFromPoint hit-testing to underlying button ===
				await page.evaluate(`window.__qa.setPopOpen(true)`);
				await page.wait(120);
				const popOverlap = await page.evaluate<{
					cx: number;
					cy: number;
					openHitIsPopper: boolean;
				}>(`(() => {
					const pop = document.querySelector('[data-testid="qa-pop-content"]');
					const btn = document.querySelector('[data-testid="behind-popper-btn"]');
					const pr = pop.getBoundingClientRect();
					const br = btn.getBoundingClientRect();
					const cx = Math.round((Math.max(pr.left, br.left) + Math.min(pr.right, br.right)) / 2);
					const cy = Math.round((Math.max(pr.top, br.top) + Math.min(pr.bottom, br.bottom)) / 2);
					const hit = document.elementFromPoint(cx, cy);
					return { cx, cy, openHitIsPopper: Boolean(hit?.closest('[data-radix-popper-content-wrapper]')) };
				})()`);
				expect(popOverlap.openHitIsPopper).toBe(true);

				const popClosingHit = await page.evaluate<{
					state: string | null;
					wrapperPE: string;
					hitTestId: string | null;
					clicks: number;
				}>(`(async () => {
					window.__qa.setPopOpen(false);
					await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
					const pop = document.querySelector('[data-testid="qa-pop-content"]');
					const wrapper = pop?.closest('[data-radix-popper-content-wrapper]');
					const hit = document.elementFromPoint(${popOverlap.cx}, ${popOverlap.cy});
					if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: ${popOverlap.cx}, clientY: ${popOverlap.cy} }));
					await new Promise((r) => setTimeout(r, 20));
					return {
						state: pop?.getAttribute('data-state') ?? null,
						wrapperPE: wrapper ? getComputedStyle(wrapper).pointerEvents : 'unmounted',
						hitTestId: hit?.getAttribute?.('data-testid') ?? null,
						clicks: window.__qa.getPopTargetClicks(),
					};
				})()`);
				expect(popClosingHit).toEqual({
					state: "closed",
					wrapperPE: "none",
					hitTestId: "behind-popper-btn",
					clicks: 1,
				});
				await page.wait(200);

				// === BUG-D2-01b: Closing modal Dialog unlocks body pointer-events immediately; still blocked while any modal stays open ===
				await page.evaluate(`window.__qa.setDlgOpen(true)`);
				await page.wait(140);
				// Positive control: while open, behind-dialog-btn is blocked
				expect(
					await page.evaluate<string>(`getComputedStyle(document.querySelector('[data-testid="behind-dialog-btn"]')).pointerEvents`),
				).toBe("none");

				const dlgClosingHit = await page.evaluate<{
					state: string | null;
					btnPE: string;
					hitTestId: string | null;
					clicks: number;
				}>(`(async () => {
					const btn = document.querySelector('[data-testid="behind-dialog-btn"]');
					const r = btn.getBoundingClientRect();
					const cx = Math.round(r.left + r.width / 2);
					const cy = Math.round(r.top + r.height / 2);
					window.__qa.setDlgOpen(false);
					await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
					const dlg = document.querySelector('[data-testid="qa-dlg-content"]');
					const hit = document.elementFromPoint(cx, cy);
					if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
					await new Promise((res) => setTimeout(res, 20));
					return {
						state: dlg?.getAttribute('data-state') ?? null,
						btnPE: getComputedStyle(btn).pointerEvents,
						hitTestId: hit?.getAttribute?.('data-testid') ?? null,
						clicks: window.__qa.getDlgTargetClicks(),
					};
				})()`);
				expect(dlgClosingHit).toEqual({
					state: "closed",
					btnPE: "auto",
					hitTestId: "behind-dialog-btn",
					clicks: 1,
				});
				await page.wait(220);

				// Negative control: nested AlertDialog closing while parent Dialog stays OPEN keeps behind-dialog-btn blocked
				await page.evaluate(`window.__qa.setParentOpen(true)`);
				await page.wait(120);
				await page.evaluate(`window.__qa.setChildAlertOpen(true)`);
				await page.wait(120);
				const nestedClosingPE = await page.evaluate<{ childState: string | null; behindPE: string }>(`(async () => {
					window.__qa.setChildAlertOpen(false);
					await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
					return {
						childState: document.querySelector('[data-testid="qa-child-alert"]')?.getAttribute('data-state') ?? null,
						behindPE: getComputedStyle(document.querySelector('[data-testid="behind-dialog-btn"]')).pointerEvents,
					};
				})()`);
				expect(nestedClosingPE).toEqual({ childState: "closed", behindPE: "none" });
				await page.wait(220);
				await page.evaluate(`window.__qa.setParentOpen(false)`);
				await page.wait(220);

				// === BUG-D2-02: Mouse-opened DropdownMenu -> Submenu -> Escape returns focus to trigger (NOT BODY) ===
				await page.evaluate(`(document.activeElement)?.blur?.()`);
				await page.evaluate(pointerClickJs('[data-testid="sub-menu-trigger"]'));
				await page.wait(120);
				await page.evaluate(pointerClickJs('[data-testid="sub-trigger"]'));
				await page.wait(180);
				expect(await page.evaluate<number>(`document.querySelectorAll('[data-testid="sub-content"]').length`)).toBe(1);
				// Move mouse onto submenu item so focus enters SubContent via pointer, then press Escape
				await page.evaluate(`(() => {
					const item = document.querySelector('[data-testid="sub-item-1"]');
					const r = item.getBoundingClientRect();
					item.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 8), clientY: Math.round(r.top + 8), pointerType: 'mouse', isPrimary: true }));
				})()`);
				await page.wait(60);
				expect((await active()).testId).toBe("sub-item-1");
				await page.pressKey("Escape", "Escape", 27, 250);
				expect(await page.evaluate<number>(`document.querySelectorAll('[role="menu"]').length`)).toBe(0);
				expect((await active()).testId).toBe("sub-menu-trigger");

				// Submenu keyboard activation after mouse open also returns focus to trigger
				await page.evaluate(`(document.activeElement)?.blur?.()`);
				await page.evaluate(pointerClickJs('[data-testid="sub-menu-trigger"]'));
				await page.wait(120);
				await page.evaluate(pointerClickJs('[data-testid="sub-trigger"]'));
				await page.wait(180);
				await page.pressKey("ArrowRight", "ArrowRight", 39, 80);
				await page.pressKey("Enter", "Enter", 13, 250);
				expect(await page.evaluate<string>(`window.__qa.getSubAction()`)).toBe("sub-1");
				expect((await active()).testId).toBe("sub-menu-trigger");

				// === BUG-D2-03: Keyboard menu / select / AlertDialog opening ToolWindow / WorkspaceWindow never steals focus ===
				// 3a. DropdownMenu -> ToolWindow
				await page.evaluate(`document.querySelector('[data-testid="open-win-menu-trigger"]').focus()`);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 100);
				await page.pressKey("Enter", "Enter", 13, 260);
				expect((await active()).inTool).toBe(true);
				await page.evaluate(`window.__qa.setToolOpen(false)`);
				await page.wait(120);

				// 3b. Select -> WorkspaceWindow
				await page.evaluate(`document.querySelector('[data-testid="open-win-select-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 120);
				await page.pressKey("ArrowDown", "ArrowDown", 40, 80);
				await page.pressKey("Enter", "Enter", 13, 220);
				expect((await active()).inWs).toBe(true);
				await page.evaluate(`window.__qa.setWsOpen(false)`);
				await page.wait(120);

				// 3c. AlertDialog confirm -> ToolWindow keeps focus in ToolWindow; unrelated existing ToolWindow does NOT block AlertDialog Escape restore
				await page.evaluate(`document.querySelector('[data-testid="alert-tool-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				await page.evaluate(`document.querySelector('[data-testid="alert-tool-confirm"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 260);
				expect((await active()).inTool).toBe(true);

				// While qa-tool is ALREADY open, opening & cancelling AlertDialog from page trigger still restores to trigger!
				await page.evaluate(`document.querySelector('[data-testid="alert-tool-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				await page.pressKey("Escape", "Escape", 27, 250);
				expect((await active()).testId).toBe("alert-tool-trigger");
				await page.evaluate(`window.__qa.setToolOpen(false)`);
				await page.wait(120);

				// === BUG-D2-04: ContextMenuCheckboxItem & ContextMenuRadioItem indicator SVG computed color === --primary ===
				await page.evaluate(`(() => {
					const area = document.querySelector('[data-testid="ctx-area"]');
					const r = area.getBoundingClientRect();
					area.dispatchEvent(new MouseEvent('contextmenu', {
						bubbles: true,
						cancelable: true,
						button: 2,
						clientX: Math.round(r.left + 20),
						clientY: Math.round(r.top + 20),
					}));
				})()`);
				await page.wait(140);
				const ctxColors = await page.evaluate<{
					primary: string;
					muted: string;
					checkboxSvg: string | null;
					radioSvg: string | null;
				}>(`({
					primary: getComputedStyle(document.querySelector('[data-testid="primary-probe"]')).color,
					muted: getComputedStyle(document.querySelector('[data-testid="muted-probe"]')).color,
					checkboxSvg: (() => {
						const svg = document.querySelector('[data-testid="ctx-checkbox"] svg');
						return svg ? getComputedStyle(svg).color : null;
					})(),
					radioSvg: (() => {
						const svg = document.querySelector('[data-testid="ctx-radio-1"] svg');
						return svg ? getComputedStyle(svg).color : null;
					})(),
				})`);
				expect(ctxColors.primary).not.toBe(ctxColors.muted);
				expect(ctxColors.checkboxSvg).toBe(ctxColors.primary);
				expect(ctxColors.radioSvg).toBe(ctxColors.primary);
				await page.pressKey("Escape", "Escape", 27, 200);

				// === BUG-D2-05: Concurrently open non-modal Popover never blocks AlertDialog, ToolWindow, or WorkspaceWindow focus restoration ===
				await page.evaluate(`window.__qa.setBgPopoverOpen(true)`);
				await page.wait(120);
				expect(
					await page.evaluate<number>(
						`document.querySelectorAll('[data-testid="bg-popover-content"][role="dialog"][data-state="open"]').length`,
					),
				).toBe(1);

				// 5a. AlertDialog closes with non-modal Popover open -> restores focus to bg-alert-trigger
				await page.evaluate(`document.querySelector('[data-testid="bg-alert-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				await page.pressKey("Escape", "Escape", 27, 260);
				expect((await active()).testId).toBe("bg-alert-trigger");

				// 5b. ToolWindow closes with non-modal Popover open -> restores focus to bg-tool-trigger
				await page.evaluate(`document.querySelector('[data-testid="bg-tool-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				await page.evaluate(`document.querySelector('[data-tool-window-close]').click()`);
				await page.wait(120);
				expect((await active()).testId).toBe("bg-tool-trigger");

				// 5c. WorkspaceWindow closes with non-modal Popover open -> restores focus to bg-ws-trigger
				await page.evaluate(`document.querySelector('[data-testid="bg-ws-trigger"]').focus()`);
				await page.pressKey("Enter", "Enter", 13, 140);
				await page.evaluate(`document.querySelector('[data-workspace-close]').click()`);
				await page.wait(120);
				expect((await active()).testId).toBe("bg-ws-trigger");

				await page.evaluate(`window.__qa.setBgPopoverOpen(false)`);
				await page.wait(160);
			});
		},
		35000,
	);

	test("D2 visual & interaction token contracts across menus, select, dialog close, tooltips, and tabs", () => {
		const dropdown = readUi("dropdown-menu.tsx");
		const context = readUi("context-menu.tsx");
		const select = readUi("select.tsx");
		const tooltip = readUi("tooltip.tsx");
		const tabs = readUi("tabs.tsx");
		const anatomy = readUi("dialog-anatomy.ts");
		const popover = readUi("popover.tsx");
		const ws = readUi("workspace-window.tsx");

		// Full-contrast tabular-nums shortcuts (no opacity-60 low-contrast shortcuts)
		expect(dropdown).not.toContain("opacity-60");
		expect(dropdown).toContain("text-muted-foreground ml-auto pl-4 text-xs tracking-widest tabular-nums");
		expect(context).toContain("text-muted-foreground tabular-nums");

		// Primary-accented selection indicators across menus & select (including explicit SVG override on ContextMenu)
		expect(dropdown).toContain("text-primary absolute right-2");
		expect(dropdown).toContain("text-primary absolute left-2");
		expect(context).toContain("text-primary absolute left-3");
		expect(context).toContain("text-primary absolute left-2");
		expect(context).toContain("[&_svg]:text-primary!");
		expect(select).toContain("text-primary absolute left-1.5");

		// Submenus & Tooltip collision padding parity
		expect(dropdown).toMatch(/DropdownMenuSubContent[\s\S]*?collisionPadding=\{withChatPadding\(collisionPadding, chat\)\}/);
		expect(dropdown).toMatch(/DropdownMenuSubContent[\s\S]*?sticky=\{chat \? "always" : undefined\}/);
		expect(context).toMatch(/ContextMenuSubContent[\s\S]*?collisionPadding=\{withChatPadding\(collisionPadding, chat\)\}/);
		expect(context).toMatch(/ContextMenuSubContent[\s\S]*?sticky=\{chat \? "always" : undefined\}/);
		expect(tooltip).toContain("collisionPadding = 8");

		// Tooltip & WsHint native <kbd> shortcut pill with tabular-nums
		expect(tooltip).toContain("tabular-nums");
		expect(ws).toContain("tabular-nums");

		// Crisp 100ms micro-transitions & Tabs hover/active contrast
		expect(anatomy).toContain("duration-100 ease-out");
		expect(tabs).toContain("hover:text-foreground");
		expect(tabs).toContain("data-[state=active]:shadow-xs");
		expect(tabs).toContain("data-[state=active]:text-foreground");

		// Popover D1 float shadow + viewport clamp
		expect(popover).toContain("--gz-shadow-float");
		expect(popover).toContain("max-w-[calc(100vw-var(--gz-chat-w,0px)-1rem)]");
	});
});
