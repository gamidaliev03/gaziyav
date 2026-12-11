"use client";

import * as React from "react";
import { Select as SelectPrimitive } from "radix-ui";
import { useDisplayPortalContainer } from "@/displays/host";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { ArrowUp01Icon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/ui";
import { useChatInset, withChatPadding } from "./chat-inset";
import { HugeiconsIcon } from "@/components/ui/icon";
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

interface SelectFocusContextValue {
	surfacesAtOpenRef: React.MutableRefObject<Set<HTMLElement>>;
	closedByEscapeRef: React.MutableRefObject<boolean>;
	closedByPointerRef: React.MutableRefObject<boolean>;
}

const SelectFocusContext = React.createContext<SelectFocusContextValue | null>(null);

function Select({
	open,
	onOpenChange,
	...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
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
	const handleSelectOpenChange = React.useCallback(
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
		<SelectFocusContext.Provider value={focusCtx}>
			<SelectPrimitive.Root
				open={open}
				onOpenChange={handleSelectOpenChange}
				{...props}
			/>
		</SelectFocusContext.Provider>
	);
}

// (inside a second display's window it opens there: src/displays/host.ts; the hook runs only while rendering)
function SelectPortalHere(props: React.ComponentProps<typeof SelectPrimitive.Portal>) {
	const here = useDisplayPortalContainer();
	return <SelectPrimitive.Portal {...props} container={props.container ?? here} />;
}
const SelectGroup = SelectPrimitive.Group;

const SelectValue = SelectPrimitive.Value;

const selectItemVariants = cva(
	"relative flex cursor-pointer select-none items-center gap-1.5 rounded-sm px-2 py-1.5 text-sm text-foreground/90 outline-hidden transition-[background-color,color] duration-100 ease-out data-[highlighted]:bg-popover-hover data-[highlighted]:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0",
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

const selectTriggerVariants = cva(
	"border-border ring-offset-background placeholder:text-muted-foreground flex h-7 w-auto cursor-pointer items-center justify-between gap-1 rounded-md border px-2.5 text-sm whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-100 ease-out focus:border-primary focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1",
	{
		variants: {
			variant: {
				default: "bg-accent",
				outline: "bg-background hover:bg-accent/50",
			},
			size: {
				default: "",
				sm: "rounded-sm",
			},
		},
		defaultVariants: {
			variant: "default",
			size: "default",
		},
	},
);

const SelectTrigger = React.forwardRef<
	React.ElementRef<typeof SelectPrimitive.Trigger>,
	React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> &
		VariantProps<typeof selectTriggerVariants> & {
			icon?: React.ReactNode;
		}
>(({ className, children, icon, variant, size, ...props }, ref) => (
	<SelectPrimitive.Trigger
		ref={ref}
		className={cn(selectTriggerVariants({ variant, size }), className)}
		{...props}
	>
		<div className="flex min-w-0 items-center gap-1.5 [&>span]:truncate">
			{icon && (
				<span className="text-muted-foreground [&_svg]:size-3.5 shrink-0">
					{icon}
				</span>
			)}
			{children}
		</div>
		<SelectPrimitive.Icon asChild>
			<HugeiconsIcon icon={ArrowDown01Icon} className="size-4" />
		</SelectPrimitive.Icon>
	</SelectPrimitive.Trigger>
));
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
	React.ElementRef<typeof SelectPrimitive.ScrollUpButton>,
	React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
	<SelectPrimitive.ScrollUpButton
		ref={ref}
		className={cn(
			"flex cursor-default items-center justify-center py-1",
			className,
		)}
		{...props}
	>
		<HugeiconsIcon icon={ArrowUp01Icon} className="size-4" />
	</SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
	React.ElementRef<typeof SelectPrimitive.ScrollDownButton>,
	React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
	<SelectPrimitive.ScrollDownButton
		ref={ref}
		className={cn(
			"flex cursor-default items-center justify-center py-1",
			className,
		)}
		{...props}
	>
		<HugeiconsIcon icon={ArrowDown01Icon} className="size-4" />
	</SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName =
	SelectPrimitive.ScrollDownButton.displayName;

const SelectContent = React.forwardRef<
	React.ElementRef<typeof SelectPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(
	(
		{
			className,
			children,
			position = "popper",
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
		const focusCtx = React.useContext(SelectFocusContext);
		const localEscapeRef = React.useRef(false);
		const localPointerRef = React.useRef(false);
		const closedByEscapeRef = focusCtx?.closedByEscapeRef ?? localEscapeRef;
		const closedByPointerRef = focusCtx?.closedByPointerRef ?? localPointerRef;
		return (
			<SelectPortalHere>
				<SelectPrimitive.Content
					ref={ref}
					data-gz-surface="popover"
					collisionPadding={withChatPadding(collisionPadding, chat)}
					// with the chat column open a floating thing may leave its trigger's side to stay out of the column
					sticky={chat ? "always" : undefined}
					className={cn(
						"bg-popover text-popover-foreground z-[300] max-h-(--radix-select-content-available-height) min-w-32 max-w-[calc(100vw-var(--gz-chat-w,0px)-1rem)] overflow-hidden rounded-md border p-1 shadow-lg",
						className,
					)}
					position={position}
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
					{...props}
				>
					{/* A list under its field (popper) scrolls by wheel, trackpad and keys with a thin scrollbar of its own. Radix's
					    scroll arrows are left out there: the up arrow appears as soon as the list leaves the top and, on appearing,
					    scrolls the focused row (the picked one) back into view and pushes every row down by its height — the card
					    under the pointer was no longer the one clicked (v63j: «MiniMax · Vietnamese» after scrolling, kept «Viral narrator»). */}
					{position !== "popper" && <SelectScrollUpButton />}
					<SelectPrimitive.Viewport
						className={cn(
							position === "popper" &&
								"h-(--radix-select-trigger-height) w-full min-w-(--radix-select-trigger-width) [scrollbar-width:thin]!",
						)}
					>
						{children}
					</SelectPrimitive.Viewport>
					{position !== "popper" && <SelectScrollDownButton />}
				</SelectPrimitive.Content>
			</SelectPortalHere>
		);
	},
);
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef<
	React.ElementRef<typeof SelectPrimitive.Label>,
	React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
	<SelectPrimitive.Label
		ref={ref}
		className={cn(
			"px-2 pb-1 pt-0.5 text-xs font-semibold text-muted-foreground",
			className,
		)}
		{...props}
	/>
));
SelectLabel.displayName = SelectPrimitive.Label.displayName;

const SelectItem = React.forwardRef<
	React.ElementRef<typeof SelectPrimitive.Item>,
	React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & {
		variant?: VariantProps<typeof selectItemVariants>["variant"];
		/** A line under the item in the list only (not in the closed select). */
		note?: React.ReactNode;
		/** A control in ONE fixed column at the row's right edge, centred on the row (▶ of a voice…): never right after
		 */
		trailing?: React.ReactNode;
	}
>(({ className, children, variant = "default", note, trailing, ...props }, ref) => (
	<SelectPrimitive.Item
		ref={ref}
		className={cn(selectItemVariants({ variant }), "pl-6 pr-2", className)}
		{...props}
	>
		<span className="text-primary absolute left-1.5 flex size-3.5 items-center justify-center">
			<SelectPrimitive.ItemIndicator>
				<HugeiconsIcon icon={Tick02Icon} className="size-3.5" />
			</SelectPrimitive.ItemIndicator>
		</span>
		{note ? (
			<span className={cn("flex flex-col", trailing && "min-w-0 flex-1")}>
				<SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
				<span className="text-muted-foreground text-[11px] leading-tight">{note}</span>
			</span>
		) : trailing ? (
			<span className="min-w-0 flex-1">
				<SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
			</span>
		) : (
			<SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
		)}
		{trailing && (
			<span className="ml-2 flex shrink-0 items-center self-center" data-select-trailing>
				{trailing}
			</span>
		)}
	</SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;

const SelectSeparator = React.forwardRef<
	React.ElementRef<typeof SelectPrimitive.Separator>,
	React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
	<SelectPrimitive.Separator
		ref={ref}
		className={cn("bg-border mx-1 my-1 h-px", className)}
		{...props}
	/>
));
SelectSeparator.displayName = SelectPrimitive.Separator.displayName;

export {
	Select,
	SelectGroup,
	SelectValue,
	SelectTrigger,
	SelectContent,
	SelectLabel,
	SelectItem,
	SelectSeparator,
	SelectScrollUpButton,
	SelectScrollDownButton,
};
