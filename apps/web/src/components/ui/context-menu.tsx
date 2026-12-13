"use client";

import * as React from "react";
import { ContextMenu as ContextMenuPrimitive } from "radix-ui";
import { useDisplayPortalContainer } from "@/displays/host";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/ui";
import { useChatInset, withChatPadding } from "./chat-inset";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	Tick02Icon,
	ArrowRight01Icon,
	CircleIcon,
} from "@hugeicons/core-free-icons";
import { useOverlayOpenChange } from "./use-overlay-open-change";

function ContextMenu({
	onOpenChange,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
	const handleOpenChange = useOverlayOpenChange({
		onOpenChange,
	});
	return (
		<ContextMenuPrimitive.Root onOpenChange={handleOpenChange} {...props} />
	);
}

const ContextMenuTrigger = ContextMenuPrimitive.Trigger;

const ContextMenuGroup = ContextMenuPrimitive.Group;

// (inside a second display's window it opens there: src/displays/host.ts; the hook runs only while rendering)
function ContextMenuPortal(props: React.ComponentProps<typeof ContextMenuPrimitive.Portal>) {
	const here = useDisplayPortalContainer();
	return <ContextMenuPrimitive.Portal {...props} container={props.container ?? here} />;
}

const ContextMenuSub = ContextMenuPrimitive.Sub;

const ContextMenuRadioGroup = ContextMenuPrimitive.RadioGroup;

const contextMenuItemVariants = cva(
	"relative flex cursor-pointer select-none items-center gap-2 rounded-sm px-3 py-1.5 text-sm text-foreground/90 outline-hidden transition-[background-color,color] duration-100 ease-out data-disabled:cursor-default data-disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0",
	{
		variants: {
			variant: {
				default:
					"focus:bg-accent focus:text-accent-foreground [&_svg]:text-muted-foreground",
				destructive:
					"text-destructive focus:bg-destructive/10 focus:text-destructive [&_svg]:text-destructive",
			},
		},
		defaultVariants: {
			variant: "default",
		},
	},
);

const ContextMenuSubTrigger = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.SubTrigger>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.SubTrigger> & {
		inset?: boolean;
		variant?: VariantProps<typeof contextMenuItemVariants>["variant"];
		icon?: React.ReactNode;
	}
>(
	(
		{ className, inset, children, variant = "default", icon, ...props },
		ref,
	) => (
		<ContextMenuPrimitive.SubTrigger
			ref={ref}
			className={cn(
				contextMenuItemVariants({ variant }),
				"data-[state=open]:bg-accent data-[state=open]:text-accent-foreground",
				(inset || icon) && "pl-8",
				className,
			)}
			{...props}
		>
			{/* The icon in the same column as the items' icons, so a submenu's label lines up with theirs. */}
			{icon && (
				<span className="absolute left-3 flex size-3.5 items-center justify-center text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
					{icon}
				</span>
			)}
			{children}
			<HugeiconsIcon
				icon={ArrowRight01Icon}
				className="ml-auto text-muted-foreground/80"
			/>
		</ContextMenuPrimitive.SubTrigger>
	),
);
ContextMenuSubTrigger.displayName = ContextMenuPrimitive.SubTrigger.displayName;

const ContextMenuSubContent = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.SubContent>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.SubContent>
>(({ className, collisionPadding = 8, onEscapeKeyDown, ...props }, ref) => {
	const chat = useChatInset();
	return (
	// In a portal: inside the parent menu (overflow-hidden) the submenu was clipped away — open but invisible.
	<ContextMenuPortal>
		<ContextMenuPrimitive.SubContent
			ref={ref}
			data-gz-surface="popover"
			collisionPadding={withChatPadding(collisionPadding, chat)}
			sticky={chat ? "always" : undefined}
			onEscapeKeyDown={(e) => {
				e.stopPropagation();
				onEscapeKeyDown?.(e);
			}}
			className={cn(
				// A long submenu is cut off by the window's edge without this: it scrolls instead (the same room the
				// menu itself gets — Radix hands it over as --radix-context-menu-content-available-height).
				"bg-popover text-popover-foreground z-[300] min-w-48 max-w-[calc(100vw-var(--gz-chat-w,0px)-1rem)] max-h-(--radix-context-menu-content-available-height) overflow-x-hidden overflow-y-auto rounded-md border shadow-xl p-1",
				className,
			)}
			{...props}
		/>
	</ContextMenuPortal>
	);
});
ContextMenuSubContent.displayName = ContextMenuPrimitive.SubContent.displayName;

const ContextMenuContent = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Content> & {
		container?: HTMLElement | null;
	}
>(({ className, container, collisionPadding = 8, onEscapeKeyDown, ...props }, ref) => {
	const chat = useChatInset();
	return (
	<ContextMenuPortal container={container ?? undefined}>
		{/* 8 px from the window's edges, and never taller than the room there: a long clip menu scrolls instead of
		    touching the bottom edge. */}
		<ContextMenuPrimitive.Content
			ref={ref}
			data-gz-surface="popover"
			collisionPadding={withChatPadding(collisionPadding, chat)}
			// with the chat column open a floating thing may leave its trigger's side to stay out of the column
			sticky={chat ? "always" : undefined}
			onEscapeKeyDown={(e) => {
				e.stopPropagation();
				onEscapeKeyDown?.(e);
			}}
			className={cn(
				"bg-popover text-popover-foreground z-[300] min-w-48 max-w-[calc(100vw-var(--gz-chat-w,0px)-1rem)] max-h-(--radix-context-menu-content-available-height) overflow-x-hidden overflow-y-auto rounded-md border shadow-xl p-1",
				className,
			)}
			{...props}
		/>
	</ContextMenuPortal>
	);
});
ContextMenuContent.displayName = ContextMenuPrimitive.Content.displayName;

const ContextMenuItem = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.Item>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Item> & {
		inset?: boolean;
		variant?: VariantProps<typeof contextMenuItemVariants>["variant"];
		icon?: React.ReactNode;
		textRight?: string;
	}
>(
	(
		{
			className,
			inset,
			variant = "default",
			icon,
			children,
			textRight,
			...props
		},
		ref,
	) => {
		const shouldInsetContent = inset || Boolean(icon);

		return (
			<ContextMenuPrimitive.Item
				ref={ref}
				className={cn(
					contextMenuItemVariants({ variant }),
					shouldInsetContent && "pl-8",
					className,
				)}
				{...props}
			>
				{icon && (
					<span className="absolute left-3 flex size-3.5 items-center justify-center text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
						{icon}
					</span>
				)}
				{children}
				{textRight && (
					<span className="ml-auto pl-4 text-[11px] tracking-widest text-muted-foreground tabular-nums">
						{textRight}
					</span>
				)}
			</ContextMenuPrimitive.Item>
		);
	},
);
ContextMenuItem.displayName = ContextMenuPrimitive.Item.displayName;

const ContextMenuCheckboxItem = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.CheckboxItem>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.CheckboxItem> & {
		variant?: VariantProps<typeof contextMenuItemVariants>["variant"];
		icon?: React.ReactNode;
	}
>(
	(
		{ className, children, checked, variant = "default", icon, ...props },
		ref,
	) => (
		<ContextMenuPrimitive.CheckboxItem
			ref={ref}
			className={cn(
				contextMenuItemVariants({ variant }),
				"pr-2 pl-8",
				className,
			)}
			checked={checked}
			{...props}
		>
			<span className="text-primary absolute left-3 [&_svg]:text-primary! flex size-3.5 items-center justify-center">
				<ContextMenuPrimitive.ItemIndicator>
					<HugeiconsIcon icon={Tick02Icon} className="size-4 text-primary!" />
				</ContextMenuPrimitive.ItemIndicator>
			</span>
			{icon && (
				<span className="size-4 shrink-0 text-muted-foreground">{icon}</span>
			)}
			{children}
		</ContextMenuPrimitive.CheckboxItem>
	),
);
ContextMenuCheckboxItem.displayName =
	ContextMenuPrimitive.CheckboxItem.displayName;

const ContextMenuRadioItem = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.RadioItem>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.RadioItem> & {
		variant?: VariantProps<typeof contextMenuItemVariants>["variant"];
		icon?: React.ReactNode;
	}
>(({ className, children, variant = "default", icon, ...props }, ref) => (
	<ContextMenuPrimitive.RadioItem
		ref={ref}
		className={cn(contextMenuItemVariants({ variant }), "pr-2 pl-8", className)}
		{...props}
	>
		<span className="text-primary absolute left-2 [&_svg]:text-primary! flex size-3.5 items-center justify-center">
			<ContextMenuPrimitive.ItemIndicator>
				<HugeiconsIcon icon={CircleIcon} className="size-2 fill-current text-primary!" />
			</ContextMenuPrimitive.ItemIndicator>
		</span>
		{icon && (
			<span className="size-4 shrink-0 text-muted-foreground">{icon}</span>
		)}
		{children}
	</ContextMenuPrimitive.RadioItem>
));
ContextMenuRadioItem.displayName = ContextMenuPrimitive.RadioItem.displayName;

const ContextMenuLabel = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.Label>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Label> & {
		inset?: boolean;
		icon?: React.ReactNode;
	}
>(({ className, inset, icon, children, ...props }, ref) => (
	<ContextMenuPrimitive.Label
		ref={ref}
		className={cn(
			"flex items-center gap-2 px-3 py-1.5 text-sm font-semibold text-foreground",
			inset && "pl-8",
			className,
		)}
		{...props}
	>
		{icon && (
			<span className="size-4 shrink-0 text-muted-foreground">{icon}</span>
		)}
		{children}
	</ContextMenuPrimitive.Label>
));
ContextMenuLabel.displayName = ContextMenuPrimitive.Label.displayName;

const ContextMenuSeparator = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.Separator>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
	<ContextMenuPrimitive.Separator
		ref={ref}
		className={cn("bg-border mx-1 my-1.5 h-px", className)}
		{...props}
	/>
));
ContextMenuSeparator.displayName = ContextMenuPrimitive.Separator.displayName;

const ContextMenuShortcut = ({
	className,
	...props
}: React.HTMLAttributes<HTMLSpanElement>) => {
	return (
		<span
			className={cn(
				// Shortcuts are read, not decoration: full secondary colour (at 60 % they fell to about 2.6:1).
				"ml-auto pl-4 text-xs tracking-widest text-muted-foreground tabular-nums",
				className,
			)}
			{...props}
		/>
	);
};
ContextMenuShortcut.displayName = "ContextMenuShortcut";

export {
	ContextMenu,
	ContextMenuTrigger,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuCheckboxItem,
	ContextMenuRadioItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuShortcut,
	ContextMenuGroup,
	ContextMenuPortal,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
	ContextMenuRadioGroup,
};
