"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useDisplayPortalContainer } from "@/displays/host";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { cn } from "@/utils/ui";
import { CLOSE_BUTTON_CLASS, DIALOG_INSET_PX, type DialogInset, gatherLooseIntoBody, usesAnatomy, withoutPadding } from "./dialog-anatomy";
import { useOverlayOpenChange } from "./use-overlay-open-change";
import { inheritWindowReturnFocus, openFocusWindows } from "./window-focus-return";

const DialogReturnFocusContext = React.createContext<{
	returnFocusRef: React.MutableRefObject<HTMLElement | null>;
	windowsAtOpenRef: React.MutableRefObject<Set<HTMLElement>>;
} | null>(null);

function resolveTriggerForPopup(popup: HTMLElement): HTMLElement | null {
	const labelledBy = popup.getAttribute("aria-labelledby");
	if (labelledBy) {
		for (const id of labelledBy.split(/\s+/)) {
			if (!id) continue;
			const el = document.getElementById(id);
			if (el instanceof HTMLElement) return el;
		}
	}
	if (popup.id) {
		const controls = document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(popup.id)}"]`);
		if (controls) return controls;
	}
	const role = popup.getAttribute("role");
	if (role === "menu") {
		return document.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-expanded="true"]');
	}
	if (role === "listbox") {
		return document.querySelector<HTMLElement>('[aria-haspopup="listbox"][aria-expanded="true"]');
	}
	return null;
}

/** Captures the best connected focus-return target when opening a modal (resolving ephemeral menu/listbox items to their connected trigger). */
export function captureFocusTarget(): HTMLElement | null {
	if (typeof document === "undefined") return null;
	const active = document.activeElement;
	let candidate: HTMLElement | null =
		active instanceof HTMLElement && active !== document.body && active !== document.documentElement
			? active
			: null;

	// If a dialog opens from a mouse click on a menu/listbox item whose focus already blurred to body,
	// resolve the still-open menu/listbox trigger so Escape returns focus there instead of BODY.
	if (!candidate) {
		const openPopup = document.querySelector<HTMLElement>(
			'[role="menu"][data-state="open"], [role="listbox"][data-state="open"]',
		);
		if (!openPopup) return null;
		candidate = openPopup;
	}

	for (let depth = 0; depth < 6 && candidate; depth++) {
		const popup = candidate.closest<HTMLElement>('[role="menu"], [role="listbox"]');
		if (!popup) return candidate;
		const trigger = resolveTriggerForPopup(popup);
		if (!trigger || trigger === candidate) return null;
		candidate = trigger;
	}
	return candidate && !candidate.closest('[role="menu"], [role="listbox"]') ? candidate : null;
}

/** True when a previously focused triggering element is still connected and eligible to receive focus on dialog close. */
export function isRestorableFocusTarget(el: HTMLElement | null): el is HTMLElement {
	if (!el || !el.isConnected) return false;
	if (el === document.body || el === document.documentElement) return false;
	if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
	if (el.hidden || el.closest("[inert], [aria-hidden='true']")) return false;
	return true;
}

function Dialog({
	open,
	onOpenChange,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
	const returnFocusRef = React.useRef<HTMLElement | null>(null);
	const windowsAtOpenRef = React.useRef<Set<HTMLElement>>(new Set());
	const prevOpenRef = React.useRef(false);
	const isOpen = open ?? props.defaultOpen ?? false;
	if (isOpen && !prevOpenRef.current) {
		returnFocusRef.current = captureFocusTarget();
		windowsAtOpenRef.current = new Set(openFocusWindows());
	}
	prevOpenRef.current = Boolean(isOpen);

	const handleOpenChange = useOverlayOpenChange({
		open,
		onOpenChange,
	});
	const handleDialogOpenChange = React.useCallback(
		(nextOpen: boolean) => {
			if (nextOpen && !prevOpenRef.current) {
				returnFocusRef.current = captureFocusTarget();
				windowsAtOpenRef.current = new Set(openFocusWindows());
			}
			prevOpenRef.current = nextOpen;
			handleOpenChange(nextOpen);
		},
		[handleOpenChange],
	);
	const focusContext = React.useMemo(() => ({ returnFocusRef, windowsAtOpenRef }), []);
	return (
		<DialogReturnFocusContext.Provider value={focusContext}>
			<DialogPrimitive.Root
				open={open}
				onOpenChange={handleDialogOpenChange}
				{...props}
			/>
		</DialogReturnFocusContext.Provider>
	);
}

const DialogTrigger = DialogPrimitive.Trigger;

// (inside a second display's window it opens there: src/displays/host.ts; the hook runs only while rendering)
function DialogPortal(props: React.ComponentProps<typeof DialogPrimitive.Portal>) {
	const here = useDisplayPortalContainer();
	return <DialogPrimitive.Portal {...props} container={props.container ?? here} />;
}

const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
	React.ElementRef<typeof DialogPrimitive.Overlay>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
	<DialogPrimitive.Overlay
		ref={ref}
		data-gz-scrim=""
		className={cn(
			// the editor's room only: the chat column (chat-inset.ts) is never under the veil
			"fixed inset-y-0 left-0 right-[var(--gz-chat-w,0px)] z-250 backdrop-blur-sm bg-black/10",
			className,
		)}
		{...props}
	/>
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
	React.ElementRef<typeof DialogPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
		/** One inset for header, body and footer on all sides (dialog-anatomy.ts): 24 px, or 16 px for a dense dialog. */
		inset?: DialogInset;
		/** «custom»: the dialog draws its own whole layout (a sidebar, a search field edge to edge) and owns its insets. */
		layout?: "anatomy" | "custom";
		/** Restores focus to the connected triggering element on close (default true) unless overridden by onCloseAutoFocus. */
		restoreFocus?: boolean;
	}
>(({ className, children, inset = "regular", layout = "anatomy", restoreFocus = true, style, onCloseAutoFocus, onEscapeKeyDown, ...props }, ref) => {
	const focusContext = React.useContext(DialogReturnFocusContext);
	const returnFocusRef = focusContext?.returnFocusRef ?? null;
	const selfRef = React.useRef<HTMLDivElement | null>(null);
	const composedRef = React.useCallback(
		(node: HTMLDivElement | null) => {
			selfRef.current = node;
			if (typeof ref === "function") ref(node);
			else if (ref) ref.current = node;
		},
		[ref],
	);
	const PARTS = [DialogHeader, DialogBody, DialogFooter];
	const parts = layout === "anatomy" && usesAnatomy(children, PARTS);
	// no parts and not custom: the content is one body — the inset on all four sides, whatever padding was passed
	const loose = layout === "anatomy" && !parts;
	return (
	<DialogPortal>
		<DialogOverlay />
		<DialogPrimitive.Content
			ref={composedRef}
			data-gz-surface="dialog"
			data-dialog-inset={inset}
			data-dialog-layout={parts ? "parts" : loose ? "body" : "custom"}
			style={{ "--dialog-inset": `${DIALOG_INSET_PX[inset]}px`, ...style } as React.CSSProperties}
			className={cn(
				// centred on the editor's room (the window less the chat column)
				"bg-popover fixed top-[50%] left-[calc((100%-var(--gz-chat-w,0px))/2)] z-250 grid max-h-[calc(100dvh-2rem)] w-[calc(100%-var(--gz-chat-w,0px)-2rem)] max-w-lg translate-x-[-50%] translate-y-[-50%] overflow-y-auto rounded-lg border shadow-lg",
				loose && "gap-4",
				loose ? withoutPadding(className) : className,
				// the first line (the title) keeps room for the ×
				loose && "p-[var(--dialog-inset)] [&>:first-child]:pr-10",
			)}
			onEscapeKeyDown={(e) => {
				e.stopPropagation();
				onEscapeKeyDown?.(e);
			}}
			onCloseAutoFocus={(e) => {
				e.stopPropagation();
				if (onCloseAutoFocus) {
					onCloseAutoFocus(e);
					return;
				}
				const target = returnFocusRef?.current ?? null;
				if (returnFocusRef) returnFocusRef.current = null;
				if (!restoreFocus) {
					e.preventDefault();
					return;
				}
				const openModals =
					typeof document !== "undefined"
						? [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]:not([data-gz-surface="popover"]), [role="alertdialog"][data-state="open"]:not([data-gz-surface="popover"])')].filter(
								(el) => el !== selfRef.current && !el.closest("[data-radix-popper-content-wrapper]"),
							)
						: [];
				const topmostOpen = openModals.at(-1) ?? null;
				if (topmostOpen && (!target || !topmostOpen.contains(target))) {
					e.preventDefault();
					return;
				}
				// A command can open a floating tool before this dialog finishes its exit animation.
				// The new window owns the keys; pass on our editor trigger instead of focusing behind it.
				const newWindow = !topmostOpen && openFocusWindows()
					.filter((window) => !focusContext?.windowsAtOpenRef.current.has(window))
					.at(-1);
				if (newWindow) {
					e.preventDefault();
					if (isRestorableFocusTarget(target)) inheritWindowReturnFocus(newWindow, target);
					if (!newWindow.contains(document.activeElement)) newWindow.focus({ preventScroll: true });
					return;
				}
				if (isRestorableFocusTarget(target)) {
					e.preventDefault();
					target.focus({ preventScroll: true });
				}
			}}
			{...props}
		>
			{parts ? gatherLooseIntoBody(children, PARTS, DialogBody) : children}
			{/* the app's one close button (dialog-anatomy.ts): 28 px, centred on the title's 24 px line */}
			<DialogPrimitive.Close
				data-dialog-close=""
				aria-label="Close"
				className={CLOSE_BUTTON_CLASS}
			>
				<HugeiconsIcon icon={Cancel01Icon} className="size-4" />
			</DialogPrimitive.Close>
		</DialogPrimitive.Content>
	</DialogPortal>
	);
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({
	className,
	...props
}: React.HTMLAttributes<HTMLDivElement>) => (
	<div
		data-dialog-header=""
		// the first line (the title) keeps room for the × (28 px + 8); what lies under it (a tab strip) runs the full width
		className={cn("flex flex-col gap-1 border-b p-[var(--dialog-inset,24px)] text-left [&>:first-child]:pr-9", withoutPadding(className))}
		{...props}
	/>
);
DialogHeader.displayName = "DialogHeader";

const DialogBody = ({
	className,
	...props
}: React.HTMLAttributes<HTMLDivElement>) => (
	<div data-dialog-body="" className={cn("flex min-h-0 min-w-0 flex-col gap-4 p-[var(--dialog-inset,24px)]", withoutPadding(className))} {...props} />
);
DialogBody.displayName = "DialogBody";

const DialogFooter = ({
	className,
	...props
}: React.HTMLAttributes<HTMLDivElement>) => (
	<div
		data-dialog-footer=""
		className={cn(
			// one line, one height (32); without room the actions wrap inside the box
			"flex flex-wrap items-center justify-end gap-2 border-t p-[var(--dialog-inset,24px)] [&>button]:h-8",
			withoutPadding(className),
		)}
		{...props}
	/>
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
	React.ElementRef<typeof DialogPrimitive.Title>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
	<DialogPrimitive.Title
		ref={ref}
		className={cn(
			// a 24 px line: the × (24 px) sits on its centre
			"text-[15px] leading-6 font-semibold",
			className,
		)}
		{...props}
	/>
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
	React.ElementRef<typeof DialogPrimitive.Description>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
	<DialogPrimitive.Description
		ref={ref}
		className={cn("text-muted-foreground text-sm", className)}
		{...props}
	/>
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
	Dialog,
	DialogPortal,
	DialogOverlay,
	DialogTrigger,
	DialogClose,
	DialogContent,
	DialogHeader,
	DialogBody,
	DialogFooter,
	DialogTitle,
	DialogDescription,
};
