import { cva, type VariantProps } from "class-variance-authority";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { useDisplayPortalContainer } from "@/displays/host";
import * as React from "react";

import { cn } from "@/utils/ui";
import { useChatInset, withChatPadding } from "./chat-inset";

// (inside a second display's window it opens there: src/displays/host.ts; the hook runs only while rendering)
function TooltipPortalHere(props: React.ComponentProps<typeof TooltipPrimitive.Portal>) {
	const here = useDisplayPortalContainer();
	return <TooltipPrimitive.Portal {...props} container={props.container ?? here} />;
}
const TooltipProvider = TooltipPrimitive.Provider;

const Tooltip = TooltipPrimitive.Root;

/**
 * Hover only, like macOS: a tooltip that Tab focus opened took the first Esc, so a window needed two to close.
 * (Radix skips its own focus handler when ours prevents the event.)
 */
const TooltipTrigger = React.forwardRef<
	React.ElementRef<typeof TooltipPrimitive.Trigger>,
	React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Trigger>
>(({ onFocus, ...props }, ref) => (
	<TooltipPrimitive.Trigger
		ref={ref}
		onFocus={(event) => {
			onFocus?.(event);
			event.preventDefault();
		}}
		{...props}
	/>
));
TooltipTrigger.displayName = TooltipPrimitive.Trigger.displayName;

const tooltipVariants = cva(
	"z-[5000] overflow-visible rounded-sm text-sm shadow-md",
	{
		variants: {
			variant: {
				default: "bg-popover text-popover-foreground border px-3 py-1.5",
				destructive:
					"bg-destructive/10 text-destructive dark:bg-destructive/20 border-destructive [border-width:0.5px]",
				outline: "border-border",
			},
		},
		defaultVariants: {
			variant: "default",
		},
	},
);

interface TooltipContentProps
	extends React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>,
		VariantProps<typeof tooltipVariants> {}

const TooltipContent = React.forwardRef<
	React.ElementRef<typeof TooltipPrimitive.Content>,
	TooltipContentProps
>(({ className, sideOffset = 4, variant, collisionPadding = 8, ...props }, ref) => {
	const chat = useChatInset();
	// in a portal (on the page, over everything): a tooltip is never cut by a panel's overflow (design-owners.md)
	return (
	<TooltipPortalHere>
	<TooltipPrimitive.Content
		ref={ref}
		data-gz-surface="tooltip"
		sideOffset={sideOffset}
		collisionPadding={withChatPadding(collisionPadding, chat)}
		// with the chat column open a floating thing may leave its trigger's side to stay out of the column
		sticky={chat ? "always" : undefined}
		className={cn(tooltipVariants({ variant }), className)}
		{...props}
	>
		{props.children}
	</TooltipPrimitive.Content>
	</TooltipPortalHere>
	);
});
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

/**
 * One control's tooltip, the native way (design review 05.11: the browser's yellow `title` boxes read as a web page):
 * the label, then its shortcut when it has one, after 400 ms. The child keeps its aria-label; nothing to show = no
 * tooltip. A disabled button gets no pointer events, so it shows none (keep a `title` where a disabled one must explain).
 */
function Hint({
	label,
	shortcut,
	side,
	children,
}: {
	label?: React.ReactNode;
	shortcut?: string;
	side?: React.ComponentProps<typeof TooltipPrimitive.Content>["side"];
	children: React.ReactElement;
}) {
	if (!label) return children;
	return (
		<Tooltip delayDuration={400}>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent side={side} className="flex max-w-72 items-baseline gap-2 px-2 py-1 text-xs leading-snug">
				<span className="whitespace-pre-line">{label}</span>
				{shortcut && (
					<kbd className="bg-foreground/[0.08] border-foreground/10 text-muted-foreground shrink-0 rounded border px-1 py-px font-sans text-[10.5px] leading-none tabular-nums">
						{shortcut}
					</kbd>
				)}
			</TooltipContent>
		</Tooltip>
	);
}

export { Hint, Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
