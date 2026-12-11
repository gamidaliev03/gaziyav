"use client";

import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { useDisplayPortalContainer } from "@/displays/host";

import { cn } from "@/utils/ui";
import { CLOSE_BUTTON_CLASS } from "./dialog-anatomy";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { buttonVariants } from "./button";
import { isRestorableFocusTarget } from "./dialog";
import { useOverlayOpenChange } from "./use-overlay-open-change";

const AlertDialogReturnFocusContext = React.createContext<React.MutableRefObject<HTMLElement | null> | null>(null);

function captureAlertFocusTarget(): HTMLElement | null {
	if (typeof document === "undefined") return null;
	const active = document.activeElement;
	if (!(active instanceof HTMLElement)) return null;
	if (active === document.body || active === document.documentElement) return null;
	return active;
}

// Registers as an overlay so editor shortcuts (Space, Backspace…) don't fire behind a confirmation.
function AlertDialog({ open, onOpenChange, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
	const returnFocusRef = React.useRef<HTMLElement | null>(null);
	const prevOpenRef = React.useRef(false);
	const didInitRef = React.useRef(false);
	const isControlled = open !== undefined;
	const isOpen = isControlled ? open : props.defaultOpen ?? false;
	if ((isControlled || !didInitRef.current) && isOpen && !prevOpenRef.current) {
		returnFocusRef.current = captureAlertFocusTarget();
	}
	if (isControlled || !didInitRef.current) {
		prevOpenRef.current = Boolean(isOpen);
		didInitRef.current = true;
	}

	const handleOpenChange = useOverlayOpenChange({ open, onOpenChange });
	const handleAlertOpenChange = React.useCallback(
		(nextOpen: boolean) => {
			if (nextOpen && !prevOpenRef.current) {
				returnFocusRef.current = captureAlertFocusTarget();
			}
			prevOpenRef.current = nextOpen;
			handleOpenChange(nextOpen);
		},
		[handleOpenChange],
	);
	return (
		<AlertDialogReturnFocusContext.Provider value={returnFocusRef}>
			<AlertDialogPrimitive.Root open={open} onOpenChange={handleAlertOpenChange} {...props} />
		</AlertDialogReturnFocusContext.Provider>
	);
}

const AlertDialogTrigger = AlertDialogPrimitive.Trigger;

// (inside a second display's window it opens there: src/displays/host.ts; the hook runs only while rendering)
function AlertDialogPortal(props: React.ComponentProps<typeof AlertDialogPrimitive.Portal>) {
	const here = useDisplayPortalContainer();
	return <AlertDialogPrimitive.Portal {...props} container={props.container ?? here} />;
}

const AlertDialogOverlay = React.forwardRef<
	React.ElementRef<typeof AlertDialogPrimitive.Overlay>,
	React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
	<AlertDialogPrimitive.Overlay
		data-gz-scrim=""
		className={cn(
			"fixed inset-y-0 left-0 right-[var(--gz-chat-w,0px)] z-[260] backdrop-blur-sm bg-black/40",
			className,
		)}
		{...props}
		ref={ref}
	/>
));
AlertDialogOverlay.displayName = AlertDialogPrimitive.Overlay.displayName;

const AlertDialogContent = React.forwardRef<
	React.ElementRef<typeof AlertDialogPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Content> & {
		/** Restores focus to the connected triggering element on close (default true) unless overridden by onCloseAutoFocus. */
		restoreFocus?: boolean;
	}
>(({ className, children, restoreFocus = true, onCloseAutoFocus, onEscapeKeyDown, ...props }, ref) => {
	const returnFocusRef = React.useContext(AlertDialogReturnFocusContext);
	const selfRef = React.useRef<HTMLDivElement | null>(null);
	const composedRef = React.useCallback(
		(node: HTMLDivElement | null) => {
			selfRef.current = node;
			if (typeof ref === "function") ref(node);
			else if (ref) ref.current = node;
		},
		[ref],
	);
	return (
	<AlertDialogPortal>
		{/* A Cancel outside Content crashes Radix ("must be used within AlertDialogContent"): the overlay is plain. */}
		<AlertDialogOverlay />
		<AlertDialogPrimitive.Content
			ref={composedRef}
			data-gz-surface="dialog"
			className={cn(
				"bg-popover text-popover-foreground fixed top-[50%] left-[calc((100%-var(--gz-chat-w,0px))/2)] z-[260] grid max-h-[calc(100dvh-2rem)] w-[calc(100%-var(--gz-chat-w,0px)-2rem)] max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 overflow-y-auto rounded-lg border p-6 shadow-lg",
				className,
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
						? [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')].filter((el) => el !== selfRef.current)
						: [];
				const topmostOpen = openModals.at(-1) ?? null;
				if (topmostOpen && (!target || !topmostOpen.contains(target))) {
					e.preventDefault();
					return;
				}
				if (isRestorableFocusTarget(target)) {
					e.preventDefault();
					target.focus({ preventScroll: true });
				}
			}}
			{...props}
		>
			{children}
			{/* Every confirmation closes with Esc, a click outside (overlay = Cancel) and a visible ×. */}
			<AlertDialogPrimitive.Cancel
				aria-label="Close"
				data-dialog-close=""
				className={CLOSE_BUTTON_CLASS}
			>
				<HugeiconsIcon icon={Cancel01Icon} className="size-4" />
			</AlertDialogPrimitive.Cancel>
		</AlertDialogPrimitive.Content>
	</AlertDialogPortal>
	);
});
AlertDialogContent.displayName = AlertDialogPrimitive.Content.displayName;

const AlertDialogHeader = ({
	className,
	...props
}: React.HTMLAttributes<HTMLDivElement>) => (
	<div
		data-dialog-header=""
		className={cn(
			"flex flex-col gap-1 pr-10 text-left",
			className,
		)}
		{...props}
	/>
);
AlertDialogHeader.displayName = "AlertDialogHeader";

const AlertDialogFooter = ({
	className,
	...props
}: React.HTMLAttributes<HTMLDivElement>) => (
	<div
		data-dialog-footer=""
		className={cn(
			"flex flex-wrap items-center justify-end gap-2 [&>button]:h-8",
			className,
		)}
		{...props}
	/>
);
AlertDialogFooter.displayName = "AlertDialogFooter";

const AlertDialogTitle = React.forwardRef<
	React.ElementRef<typeof AlertDialogPrimitive.Title>,
	React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Title>
>(({ className, ...props }, ref) => (
	<AlertDialogPrimitive.Title
		ref={ref}
		className={cn("text-[15px] leading-6 font-semibold", className)}
		{...props}
	/>
));
AlertDialogTitle.displayName = AlertDialogPrimitive.Title.displayName;

const AlertDialogDescription = React.forwardRef<
	React.ElementRef<typeof AlertDialogPrimitive.Description>,
	React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Description>
>(({ className, ...props }, ref) => (
	<AlertDialogPrimitive.Description
		ref={ref}
		className={cn("text-muted-foreground text-sm", className)}
		{...props}
	/>
));
AlertDialogDescription.displayName =
	AlertDialogPrimitive.Description.displayName;

const AlertDialogAction = React.forwardRef<
	React.ElementRef<typeof AlertDialogPrimitive.Action>,
	React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Action>
>(({ className, ...props }, ref) => (
	<AlertDialogPrimitive.Action
		ref={ref}
		data-dialog-confirm=""
		className={cn(buttonVariants(), className)}
		{...props}
	/>
));
AlertDialogAction.displayName = AlertDialogPrimitive.Action.displayName;

const AlertDialogCancel = React.forwardRef<
	React.ElementRef<typeof AlertDialogPrimitive.Cancel>,
	React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Cancel>
>(({ className, ...props }, ref) => (
	<AlertDialogPrimitive.Cancel
		ref={ref}
		className={cn(
			buttonVariants({ variant: "outline" }),
			"mt-2 sm:mt-0",
			className,
		)}
		{...props}
	/>
));
AlertDialogCancel.displayName = AlertDialogPrimitive.Cancel.displayName;

export {
	AlertDialog,
	AlertDialogPortal,
	AlertDialogOverlay,
	AlertDialogTrigger,
	AlertDialogContent,
	AlertDialogHeader,
	AlertDialogFooter,
	AlertDialogTitle,
	AlertDialogDescription,
	AlertDialogAction,
	AlertDialogCancel,
};
