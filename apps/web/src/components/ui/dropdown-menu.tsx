"use client";

import * as React from "react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { useDisplayPortalContainer } from "@/displays/host";
import { ArrowRight01Icon, CircleIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/ui";
import { useChatInset, withChatPadding } from "./chat-inset";
import { useOverlayOpenChange } from "./use-overlay-open-change";

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta"]);
const OPEN_FOCUS_SURFACE_SELECTOR =
	'[role="dialog"][data-state="open"]:not([data-gz-surface="popover"]), [role="alertdialog"][data-state="open"]:not([data-gz-surface="popover"]), [data-gz-surface="window"]';

function listOpenFocusSurfaces(): HTMLElement[] {
	if (typeof document === "undefined") return [];
	return [...document.querySelectorAll<HTMLElement>(OPEN_FOCUS_SURFACE_SELECTOR)].filter(
		(el) => !el.closest("[data-radix-popper-content-wrapper]"),
	);
}

interface DropdownMenuFocusContextValue {
	surfacesAtOpenRef: React.MutableRefObject<Set<HTMLElement>>;
	closedByEscapeRef: React.MutableRefObject<boolean>;
	closedByPointerRef: React.MutableRefObject<boolean>;
}

const DropdownMenuFocusContext = React.createContext<DropdownMenuFocusContextValue | null>(null);

function DropdownMenu({
	open,
	onOpenChange,
	...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
	const surfacesAtOpenRef = React.useRef<Set<HTMLElement>>(new Set());
	const closedByEscapeRef = React.useRef(false);
	const closedByPointerRef = React.useRef(false);
	const prevOpenRef = React.useRef(false);
	const didInitRef = React.useRef(false);
	const isControlled = open !== undefined;
	const isOpen = isControlled ? open : props.defaultOpen ?? false;
	if ((isControlled || !didInitRef.current) && isOpen && !prevOpenRef.current) {
		surfacesAtOpenRef.current = new Set(listOpenFocusSurfaces());
		closedByEscapeRef.current = false;
		closedByPointerRef.current = false;
	}
	if (isControlled || !didInitRef.current) {
		prevOpenRef.current = Boolean(isOpen);
		didInitRef.current = true;
	}

	const handleOpenChange = useOverlayOpenChange({
		open,
		onOpenChange,
	});
	const handleMenuOpenChange = React.useCallback(
		(nextOpen: boolean) => {
			if (nextOpen && !prevOpenRef.current) {
				surfacesAtOpenRef.current = new Set(listOpenFocusSurfaces());
				closedByEscapeRef.current = false;
				closedByPointerRef.current = false;
			}
			prevOpenRef.current = nextOpen;
			handleOpenChange(nextOpen);
		},
		[handleOpenChange],
	);
	const focusCtx = React.useMemo(
		() => ({ surfacesAtOpenRef, closedByEscapeRef, closedByPointerRef }),
		[],
	);
	return (
		<DropdownMenuFocusContext.Provider value={focusCtx}>
			<DropdownMenuPrimitive.Root
				open={open}
				onOpenChange={handleMenuOpenChange}
				{...props}
			/>
		</DropdownMenuFocusContext.Provider>
	);
}

// (inside a second display's window it opens there: src/displays/host.ts; the hook runs only while rendering)
function DropdownMenuPortalHere(props: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
	const here = useDisplayPortalContainer();
	return <DropdownMenuPrimitive.Portal {...props} container={props.container ?? here} />;
}
const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;

const DropdownMenuGroup = DropdownMenuPrimitive.Group;

const DropdownMenuPortal = DropdownMenuPrimitive.Portal;

const DropdownMenuSub = DropdownMenuPrimitive.Sub;

const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;

const dropdownMenuItemVariants = cva(
	"relative flex cursor-pointer select-none items-center gap-2 rounded-sm px-2.5 py-1.5 text-sm text-foreground/90 outline-hidden transition-[background-color,color] duration-100 ease-out data-[highlighted]:bg-popover-hover data-[highlighted]:text-foreground data-disabled:cursor-default data-disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0",
	{
		variants: {
			variant: {
				default: "",
				destructive:
					"text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive",
			},
		},
		defaultVariants: {
			variant: "default",
		},
	},
);

const DropdownMenuSubTrigger = React.forwardRef<
	React.ElementRef<typeof DropdownMenuPrimitive.SubTrigger>,
	React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.SubTrigger> & {
		inset?: boolean;
		variant?: VariantProps<typeof dropdownMenuItemVariants>["variant"];
	}
>(({ className, inset, children, variant = "default", ...props }, ref) => (
	<DropdownMenuPrimitive.SubTrigger
		ref={ref}
		className={cn(
			dropdownMenuItemVariants({ variant }),
			"data-[state=open]:bg-muted data-[state=open]:text-foreground",
			inset && "pl-8",
			className,
		)}
		{...props}
	>
		{children}
		<HugeiconsIcon icon={ArrowRight01Icon} className="ml-auto" />
	</DropdownMenuPrimitive.SubTrigger>
));
DropdownMenuSubTrigger.displayName =
	DropdownMenuPrimitive.SubTrigger.displayName;

const DropdownMenuSubContent = React.forwardRef<
	React.ElementRef<typeof DropdownMenuPrimitive.SubContent>,
	React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.SubContent>
>(
	(
		{
			className,
			collisionPadding = 8,
			onEscapeKeyDown,
			onKeyDown,
			onPointerDown,
			onPointerDownOutside,
			onPointerUp,
			...props
		},
		ref,
	) => {
		const chat = useChatInset();
		const focusCtx = React.useContext(DropdownMenuFocusContext);
		return (
			// In a portal: inside the parent menu (overflow-hidden) the submenu was clipped away — open but invisible.
			<DropdownMenuPortalHere>
				<DropdownMenuPrimitive.SubContent
					ref={ref}
					data-gz-surface="popover"
					collisionPadding={withChatPadding(collisionPadding, chat)}
					sticky={chat ? "always" : undefined}
					onPointerDown={(e) => {
						if (focusCtx) {
							focusCtx.closedByPointerRef.current = true;
							focusCtx.closedByEscapeRef.current = false;
						}
						onPointerDown?.(e);
					}}
					onPointerUp={(e) => {
						if (focusCtx && !e.defaultPrevented && (e.pointerType === "mouse" || e.pointerType === "touch" || e.pointerType === "pen")) {
							focusCtx.closedByPointerRef.current = true;
							focusCtx.closedByEscapeRef.current = false;
						}
						onPointerUp?.(e);
					}}
					onPointerDownOutside={(e) => {
						if (focusCtx) {
							focusCtx.closedByPointerRef.current = true;
							focusCtx.closedByEscapeRef.current = false;
						}
						onPointerDownOutside?.(e);
					}}
					onKeyDown={(e) => {
						if (focusCtx && !MODIFIER_KEYS.has(e.key)) {
							focusCtx.closedByPointerRef.current = false;
						}
						onKeyDown?.(e);
					}}
					onEscapeKeyDown={(e) => {
						if (focusCtx) {
							focusCtx.closedByEscapeRef.current = true;
							focusCtx.closedByPointerRef.current = false;
						}
						e.stopPropagation();
						onEscapeKeyDown?.(e);
					}}
					className={cn(
						"group/menu bg-popover text-popover-foreground z-[300] max-h-(--radix-dropdown-menu-content-available-height) min-w-32 max-w-[calc(100vw-var(--gz-chat-w,0px)-1rem)] overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-lg",
						className,
					)}
					{...props}
				/>
			</DropdownMenuPortalHere>
		);
	},
);
DropdownMenuSubContent.displayName =
	DropdownMenuPrimitive.SubContent.displayName;

const DropdownMenuContent = React.forwardRef<
	React.ElementRef<typeof DropdownMenuPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>
>(
	(
		{
			className,
			sideOffset = 4,
			collisionPadding = 8,
			onCloseAutoFocus,
			onEscapeKeyDown,
			onKeyDown,
			onPointerDown,
			onPointerDownOutside,
			onPointerUp,
			...props
		},
		ref,
	) => {
		const chat = useChatInset();
		const focusCtx = React.useContext(DropdownMenuFocusContext);
		const localEscapeRef = React.useRef(false);
		const localPointerRef = React.useRef(false);
		const closedByEscapeRef = focusCtx?.closedByEscapeRef ?? localEscapeRef;
		const closedByPointerRef = focusCtx?.closedByPointerRef ?? localPointerRef;
		return (
			<DropdownMenuPortalHere>
				<DropdownMenuPrimitive.Content
					ref={ref}
					data-gz-surface="popover"
					sideOffset={sideOffset}
					collisionPadding={withChatPadding(collisionPadding, chat)}
					// with the chat column open a floating thing may leave its trigger's side to stay out of the column
					sticky={chat ? "always" : undefined}
					onPointerDown={(e) => {
						closedByPointerRef.current = true;
						closedByEscapeRef.current = false;
						onPointerDown?.(e);
					}}
					onPointerUp={(e) => {
						if (!e.defaultPrevented && (e.pointerType === "mouse" || e.pointerType === "touch" || e.pointerType === "pen")) {
							closedByPointerRef.current = true;
							closedByEscapeRef.current = false;
						}
						onPointerUp?.(e);
					}}
					onPointerDownOutside={(e) => {
						closedByPointerRef.current = true;
						closedByEscapeRef.current = false;
						onPointerDownOutside?.(e);
					}}
					onKeyDown={(e) => {
						if (!MODIFIER_KEYS.has(e.key)) {
							closedByPointerRef.current = false;
						}
						onKeyDown?.(e);
					}}
					onEscapeKeyDown={(e) => {
						closedByEscapeRef.current = true;
						closedByPointerRef.current = false;
						e.stopPropagation();
						onEscapeKeyDown?.(e);
					}}
					onCloseAutoFocus={(e) => {
						e.stopPropagation();
						if (onCloseAutoFocus) {
							closedByEscapeRef.current = false;
							closedByPointerRef.current = false;
							onCloseAutoFocus(e);
							return;
						}
						const byEscape = closedByEscapeRef.current;
						const byPointer = closedByPointerRef.current;
						closedByEscapeRef.current = false;
						closedByPointerRef.current = false;
						// Escape and keyboard item activation return focus cleanly to the trigger unless a new modal or window opened.
						const newlyOpenedSurface = listOpenFocusSurfaces()
							.filter((el) => !focusCtx?.surfacesAtOpenRef.current.has(el))
							.at(-1);
						if (newlyOpenedSurface) {
							e.preventDefault();
							if (
								newlyOpenedSurface.getAttribute("data-gz-surface") === "window" &&
								!newlyOpenedSurface.contains(document.activeElement)
							) {
								newlyOpenedSurface.focus({ preventScroll: true });
							}
							return;
						}
						if (byEscape || !byPointer) return;
						e.preventDefault();
					}}
					className={cn(
						"group/menu bg-popover text-popover-foreground z-[300] max-h-(--radix-dropdown-menu-content-available-height) min-w-32 max-w-[calc(100vw-var(--gz-chat-w,0px)-1rem)] overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-lg",
						className,
					)}
					{...props}
				/>
			</DropdownMenuPortalHere>
		);
	},
);
DropdownMenuContent.displayName = DropdownMenuPrimitive.Content.displayName;

const DropdownMenuItem = React.forwardRef<
	React.ElementRef<typeof DropdownMenuPrimitive.Item>,
	React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item> & {
		inset?: boolean;
		icon?: React.ReactNode;
		variant?: VariantProps<typeof dropdownMenuItemVariants>["variant"];
	}
>(
	(
		{
			className,
			inset,
			icon,
			variant = "default",
			children,
			asChild,
			...props
		},
		ref,
	) => {
		const iconSlot = (
			<span className="hidden size-4 shrink-0 items-center justify-center group-has-data-has-icon/menu:flex">
				{icon}
			</span>
		);

		const renderedChildren =
			asChild && React.isValidElement(children) ? (
				React.cloneElement(
					children as React.ReactElement<{ children?: React.ReactNode }>,
					{},
					iconSlot,
					(children as React.ReactElement<{ children?: React.ReactNode }>).props
						.children,
				)
			) : (
				<>
					{iconSlot}
					{children}
				</>
			);

		return (
			<DropdownMenuPrimitive.Item
				ref={ref}
				asChild={asChild}
				data-has-icon={icon ? "" : undefined}
				className={cn(
					dropdownMenuItemVariants({ variant }),
					inset && "pl-8",
					className,
				)}
				{...props}
			>
				{renderedChildren}
			</DropdownMenuPrimitive.Item>
		);
	},
);
DropdownMenuItem.displayName = DropdownMenuPrimitive.Item.displayName;

const DropdownMenuCheckboxItem = React.forwardRef<
	React.ElementRef<typeof DropdownMenuPrimitive.CheckboxItem>,
	React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.CheckboxItem> & {
		variant?: VariantProps<typeof dropdownMenuItemVariants>["variant"];
	}
>(({ className, children, checked, variant = "default", ...props }, ref) => (
	<DropdownMenuPrimitive.CheckboxItem
		ref={ref}
		className={cn(
			dropdownMenuItemVariants({ variant }),
			"pr-8 pl-2",
			className,
		)}
		checked={checked}
		onSelect={(e) => {
			e.preventDefault();
		}}
		{...props}
	>
		{children}
		<span className="text-primary absolute right-2 flex size-3.5 items-center justify-center">
			<DropdownMenuPrimitive.ItemIndicator>
				<HugeiconsIcon icon={Tick02Icon} className="size-4" />
			</DropdownMenuPrimitive.ItemIndicator>
		</span>
	</DropdownMenuPrimitive.CheckboxItem>
));

DropdownMenuCheckboxItem.displayName =
	DropdownMenuPrimitive.CheckboxItem.displayName;

const DropdownMenuRadioItem = React.forwardRef<
	React.ElementRef<typeof DropdownMenuPrimitive.RadioItem>,
	React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.RadioItem> & {
		variant?: VariantProps<typeof dropdownMenuItemVariants>["variant"];
	}
>(({ className, children, variant = "default", ...props }, ref) => (
	<DropdownMenuPrimitive.RadioItem
		ref={ref}
		className={cn(
			dropdownMenuItemVariants({ variant }),
			"pr-2 pl-8",
			className,
		)}
		{...props}
	>
		<span className="text-primary absolute left-2 flex size-3.5 items-center justify-center">
			<DropdownMenuPrimitive.ItemIndicator>
				<HugeiconsIcon icon={CircleIcon} className="size-2 fill-current" />
			</DropdownMenuPrimitive.ItemIndicator>
		</span>
		{children}
	</DropdownMenuPrimitive.RadioItem>
));
DropdownMenuRadioItem.displayName = DropdownMenuPrimitive.RadioItem.displayName;

const DropdownMenuLabel = React.forwardRef<
	React.ElementRef<typeof DropdownMenuPrimitive.Label>,
	React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label> & {
		inset?: boolean;
	}
>(({ className, inset, ...props }, ref) => (
	<DropdownMenuPrimitive.Label
		ref={ref}
		className={cn(
			"px-2 pb-1 pt-0.5 text-xs font-semibold text-muted-foreground",
			inset && "pl-8",
			className,
		)}
		{...props}
	/>
));
DropdownMenuLabel.displayName = DropdownMenuPrimitive.Label.displayName;

const DropdownMenuSeparator = React.forwardRef<
	React.ElementRef<typeof DropdownMenuPrimitive.Separator>,
	React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
	<DropdownMenuPrimitive.Separator
		ref={ref}
		className={cn("bg-border mx-1 my-1.5 h-px", className)}
		{...props}
	/>
));
DropdownMenuSeparator.displayName = DropdownMenuPrimitive.Separator.displayName;

const DropdownMenuShortcut = ({
	className,
	...props
}: React.HTMLAttributes<HTMLSpanElement>) => {
	return (
		<span
			className={cn("text-muted-foreground ml-auto pl-4 text-xs tracking-widest tabular-nums", className)}
			{...props}
		/>
	);
};
DropdownMenuShortcut.displayName = "DropdownMenuShortcut";

export {
	DropdownMenu,
	DropdownMenuTrigger,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuCheckboxItem,
	DropdownMenuRadioItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuGroup,
	DropdownMenuPortal,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuRadioGroup,
};
