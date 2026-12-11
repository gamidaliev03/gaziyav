"use client";

import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { useDisplayPortalContainer } from "@/displays/host";
import { cn } from "@/utils/ui";
import { useChatInset, withChatPadding } from "./chat-inset";
import { useOverlayOpenChange } from "./use-overlay-open-change";

function Popover({
	open,
	onOpenChange,
	...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
	const handleOpenChange = useOverlayOpenChange({
		open,
		onOpenChange,
	});
	return (
		<PopoverPrimitive.Root
			open={open}
			onOpenChange={handleOpenChange}
			{...props}
		/>
	);
}

// (inside a second display's window it opens there: src/displays/host.ts; the hook runs only while rendering)
function PopoverPortalHere(props: React.ComponentProps<typeof PopoverPrimitive.Portal>) {
	const here = useDisplayPortalContainer();
	return <PopoverPrimitive.Portal {...props} container={props.container ?? here} />;
}
const PopoverTrigger = PopoverPrimitive.Trigger;

const PopoverAnchor = PopoverPrimitive.Anchor;

const PopoverClose = PopoverPrimitive.Close;

const PopoverContent = React.forwardRef<
	React.ElementRef<typeof PopoverPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = "center", sideOffset = 4, collisionPadding = 8, onEscapeKeyDown, ...props }, ref) => {
	const chat = useChatInset();
	return (
	<PopoverPortalHere>
		<PopoverPrimitive.Content
			ref={ref}
			data-gz-surface="popover"
			align={align}
			sideOffset={sideOffset}
			collisionPadding={withChatPadding(collisionPadding, chat)}
			// with the chat column open a floating thing may leave its trigger's side to stay out of the column
			sticky={chat ? "always" : undefined}
			onEscapeKeyDown={(e) => {
				e.stopPropagation();
				onEscapeKeyDown?.(e);
			}}
			className={cn(
				"bg-popover text-popover-foreground z-[300] max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-var(--gz-chat-w,0px)-1rem)] overflow-y-auto rounded-md border p-4 shadow-[var(--gz-shadow-float,0_10px_28px_-10px_rgba(0,0,0,0.35))] outline-hidden",
				className,
			)}
			{...props}
		/>
	</PopoverPortalHere>
	);
});
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor, PopoverClose };
