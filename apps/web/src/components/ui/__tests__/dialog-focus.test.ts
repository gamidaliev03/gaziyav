import { describe, expect, test } from "bun:test";
import { findChromeExecutable, withBrowserFixture } from "./_browser-harness";

const hasChrome = Boolean(findChromeExecutable());
const browserTest = test.skipIf(!hasChrome);

describe("UIST-111-C02: DialogContent restores focus to connected trigger after close animation", () => {
	const FIXTURE = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

function Harness() {
	const [controlledOpen, setControlledOpen] = useState(false);
	const [conditionalOpen, setConditionalOpen] = useState(false);
	const [noRestoreOpen, setNoRestoreOpen] = useState(false);
	const [transientMounted, setTransientMounted] = useState(true);
	const [transientOpen, setTransientOpen] = useState(false);
	const [chainAOpen, setChainAOpen] = useState(false);
	const [chainBOpen, setChainBOpen] = useState(false);
	const [nestedAOpen, setNestedAOpen] = useState(false);
	const [nestedBOpen, setNestedBOpen] = useState(false);

	(window as any).__dlg = {
		unmountTransient: () => setTransientMounted(false),
	};
	(window as any).__ready = true;

	return (
		<div className="flex flex-col gap-2 p-4">
			<button type="button" data-testid="controlled-trigger" onClick={() => setControlledOpen(true)}>
				Open Controlled
			</button>
			<button type="button" data-testid="after-controlled">
				Next Control
			</button>
			<Dialog open={controlledOpen} onOpenChange={setControlledOpen}>
				<DialogContent data-testid="controlled-dialog">
					<DialogHeader>
						<DialogTitle>Controlled Dialog</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="controlled-inside">Inside</button>
				</DialogContent>
			</Dialog>

			<button type="button" data-testid="conditional-trigger" onClick={() => setConditionalOpen(true)}>
				Open Conditional
			</button>
			{conditionalOpen && (
				<Dialog open onOpenChange={(next) => !next && setConditionalOpen(false)}>
					<DialogContent data-testid="conditional-dialog">
						<DialogHeader>
							<DialogTitle>Conditional Dialog</DialogTitle>
						</DialogHeader>
						<button type="button" data-testid="conditional-inside">Inside</button>
					</DialogContent>
				</Dialog>
			)}

			<Dialog>
				<DialogTrigger asChild>
					<button type="button" data-testid="uncontrolled-trigger">Open Uncontrolled</button>
				</DialogTrigger>
				<DialogContent data-testid="uncontrolled-dialog">
					<DialogHeader>
						<DialogTitle>Uncontrolled Dialog</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="uncontrolled-inside">Inside</button>
				</DialogContent>
			</Dialog>

			<button type="button" data-testid="no-restore-trigger" onClick={() => setNoRestoreOpen(true)}>
				Open OptOut
			</button>
			<Dialog open={noRestoreOpen} onOpenChange={setNoRestoreOpen}>
				<DialogContent restoreFocus={false} data-testid="no-restore-dialog">
					<DialogHeader>
						<DialogTitle>No Restore Dialog</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="no-restore-inside">Inside</button>
				</DialogContent>
			</Dialog>

			{transientMounted && (
				<button type="button" data-testid="transient-trigger" onClick={() => setTransientOpen(true)}>
					Open Transient
				</button>
			)}
			<Dialog open={transientOpen} onOpenChange={setTransientOpen}>
				<DialogContent data-testid="transient-dialog">
					<DialogHeader>
						<DialogTitle>Transient Trigger Dialog</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="transient-inside">Inside</button>
				</DialogContent>
			</Dialog>

			<button type="button" data-testid="chain-trigger" onClick={() => setChainAOpen(true)}>
				Open Chain A
			</button>
			<Dialog open={chainAOpen} onOpenChange={setChainAOpen}>
				<DialogContent data-testid="chain-a-dialog">
					<DialogHeader>
						<DialogTitle>Chain A</DialogTitle>
					</DialogHeader>
					<button
						type="button"
						data-testid="chain-open-b"
						onClick={() => {
							setChainAOpen(false);
							setChainBOpen(true);
						}}
					>
						Open B
					</button>
				</DialogContent>
			</Dialog>
			<Dialog open={chainBOpen} onOpenChange={setChainBOpen}>
				<DialogContent data-testid="chain-b-dialog">
					<DialogHeader>
						<DialogTitle>Chain B</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="chain-b-inside">Inside B</button>
				</DialogContent>
			</Dialog>

			<button type="button" data-testid="nested-a-trigger" onClick={() => setNestedAOpen(true)}>
				Open Nested A
			</button>
			<Dialog open={nestedAOpen} onOpenChange={setNestedAOpen}>
				<DialogContent data-testid="nested-a-dialog">
					<DialogHeader>
						<DialogTitle>Nested A</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="nested-open-b" onClick={() => setNestedBOpen(true)}>
						Open Nested B
					</button>
				</DialogContent>
			</Dialog>
			<Dialog open={nestedBOpen} onOpenChange={setNestedBOpen}>
				<DialogContent data-testid="nested-b-dialog">
					<DialogHeader>
						<DialogTitle>Nested B</DialogTitle>
					</DialogHeader>
					<button type="button" data-testid="nested-b-inside">Inside Nested B</button>
				</DialogContent>
			</Dialog>
		</div>
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

	browserTest("restores focus to connected trigger across controlled, conditional, and DialogTrigger dialogs, while respecting restoreFocus={false}, detached triggers, and chained modals", async () => {
		await withBrowserFixture({ entrySource: FIXTURE }, async (page) => {
			const active = () =>
				page.evaluate<{ tag: string | null; testId: string | null; openDialogs: number }>(`({
					tag: document.activeElement?.tagName ?? null,
					testId: document.activeElement?.getAttribute('data-testid') ?? null,
					openDialogs: document.querySelectorAll('[role="dialog"]').length,
				})`);

			// 1. Controlled Dialog (like Settings / Shortcuts): Escape + exit animation -> returns to trigger, next Tab moves to next sibling
			await page.evaluate(`document.querySelector('[data-testid="controlled-trigger"]').focus()`);
			await page.pressKey("Enter", "Enter", 13, 120);
			expect((await active()).testId).toBe("controlled-inside");
			await page.pressKey("Escape", "Escape", 27, 350);
			expect(await active()).toEqual({ tag: "BUTTON", testId: "controlled-trigger", openDialogs: 0 });
			await page.pressKey("Tab", "Tab", 9, 40);
			expect((await active()).testId).toBe("after-controlled");

			// 2. Conditionally mounted controlled Dialog (like Export): returns cleanly to trigger after unmount
			await page.evaluate(`document.querySelector('[data-testid="conditional-trigger"]').focus()`);
			await page.pressKey("Enter", "Enter", 13, 120);
			expect((await active()).testId).toBe("conditional-inside");
			await page.pressKey("Escape", "Escape", 27, 350);
			expect(await active()).toEqual({ tag: "BUTTON", testId: "conditional-trigger", openDialogs: 0 });

			// 3. Uncontrolled Dialog with DialogTrigger: returns cleanly to DialogTrigger
			await page.evaluate(`document.querySelector('[data-testid="uncontrolled-trigger"]').focus()`);
			await page.pressKey("Enter", "Enter", 13, 120);
			expect((await active()).testId).toBe("uncontrolled-inside");
			await page.pressKey("Escape", "Escape", 27, 350);
			expect(await active()).toEqual({ tag: "BUTTON", testId: "uncontrolled-trigger", openDialogs: 0 });

			// 4. Negative control: explicit restoreFocus={false} leaves focus on BODY
			await page.evaluate(`document.querySelector('[data-testid="no-restore-trigger"]').focus()`);
			await page.pressKey("Enter", "Enter", 13, 120);
			expect((await active()).testId).toBe("no-restore-inside");
			await page.pressKey("Escape", "Escape", 27, 350);
			expect(await active()).toEqual({ tag: "BODY", testId: null, openDialogs: 0 });

			// 5. Negative control: disconnected trigger does not throw or focus stale node
			await page.evaluate(`document.querySelector('[data-testid="transient-trigger"]').focus()`);
			await page.pressKey("Enter", "Enter", 13, 120);
			await page.evaluate(`window.__dlg.unmountTransient()`);
			await page.wait(40);
			await page.pressKey("Escape", "Escape", 27, 350);
			expect(await active()).toEqual({ tag: "BODY", testId: null, openDialogs: 0 });

			// 6. Negative control: closing Dialog A while opening Dialog B never steals focus out of Dialog B
			await page.evaluate(`document.querySelector('[data-testid="chain-trigger"]').focus()`);
			await page.pressKey("Enter", "Enter", 13, 120);
			expect((await active()).testId).toBe("chain-open-b");
			await page.pressKey("Enter", "Enter", 13, 350);
			expect(await active()).toEqual({ tag: "BUTTON", testId: "chain-b-inside", openDialogs: 1 });
			// Close Chain B so page is clean for nested modal check
			await page.pressKey("Escape", "Escape", 27, 350);
			expect((await active()).openDialogs).toBe(0);

			// 7. Nested dialogs: Dialog A stays open while Dialog B opens & closes via Escape -> focus returns to trigger inside A (NOT BODY), then closing A returns to page trigger
			await page.evaluate(`document.querySelector('[data-testid="nested-a-trigger"]').focus()`);
			await page.pressKey("Enter", "Enter", 13, 120);
			expect(await active()).toEqual({ tag: "BUTTON", testId: "nested-open-b", openDialogs: 1 });
			await page.pressKey("Enter", "Enter", 13, 120);
			expect(await active()).toEqual({ tag: "BUTTON", testId: "nested-b-inside", openDialogs: 2 });
			await page.pressKey("Escape", "Escape", 27, 350);
			expect(await active()).toEqual({ tag: "BUTTON", testId: "nested-open-b", openDialogs: 1 });
			await page.pressKey("Escape", "Escape", 27, 350);
			expect(await active()).toEqual({ tag: "BUTTON", testId: "nested-a-trigger", openDialogs: 0 });
		});
	}, 25000);
});
