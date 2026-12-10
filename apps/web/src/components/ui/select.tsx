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

function Select({
	open,
	onOpenChange,
	...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
	const handleOpenChange = useOverlayOpenChange({
		open,
		onOpenChange,
	});
	return (
		<SelectPrimitive.Root
			open={open}
			onOpenChange={handleOpenChange}
			{...props}
		/>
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
	"relative flex cursor-pointer select-none items-center gap-1.5 rounded-sm px-2 py-1 text-sm text-foreground/85 outline-hidden data-[highlighted]:bg-popover-hover data-disabled:pointer-events-none data-disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0",
	{
		variants: {
			variant: {
				default: "",
				destructive:
					"text-destructive data-[highlighted]:bg-destructive/5 data-[highlighted]:text-destructive",
			},
		},
		defaultVariants: {
			variant: "default",
		},
	},
);

const selectTriggerVariants = cva(
	"border-border ring-offset-background placeholder:text-muted-foreground flex h-7 w-auto cursor-pointer items-center justify-between gap-1 rounded-md border px-2.5 text-sm whitespace-nowrap transition-none focus:border-primary focus:ring-0 focus:ring-primary/10 focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1",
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
>(({ className, children, position = "popper", collisionPadding, ...props }, ref) => {
	const chat = useChatInset();
	return (
	<SelectPortalHere>
		<SelectPrimitive.Content
			ref={ref}
			data-gz-surface="popover"
			collisionPadding={withChatPadding(collisionPadding, chat)}
			// with the chat column open a floating thing may leave its trigger's side to stay out of the column
			sticky={chat ? "always" : undefined}
			className={cn(
				"bg-popover text-popover-foreground z-[300] max-h-(--radix-select-content-available-height) min-w-32 overflow-hidden rounded-md border p-1 shadow-lg",
				className,
			)}
			position={position}
			onCloseAutoFocus={(e) => {
				e.preventDefault();
				e.stopPropagation();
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
});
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
		<span className="absolute left-1.5 flex size-3.5 items-center justify-center">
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
