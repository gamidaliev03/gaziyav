import { HugeiconsIcon } from "@/components/ui/icon";
import { Upload04Icon } from "@hugeicons/core-free-icons";
import { Progress } from "@/components/ui/progress";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";

interface MediaDragOverlayProps {
	isVisible: boolean;
	isProcessing?: boolean;
	progress?: number;
	/** Files are being dragged over the panel right now. */
	isDragOver?: boolean;
	onClick?: () => void;
}

/**
 * Empty Media, and the drop target while files are dragged in. Studio 1.0.110 drop card with icon badge,
 * clear call-to-action, format hint, and accessible focus ring.
 */
export function MediaDragOverlay({
	isVisible,
	isProcessing = false,
	progress = 0,
	isDragOver = false,
	onClick,
}: MediaDragOverlayProps) {
	const t = useT();
	if (!isVisible) return null;

	const handleClick = ({
		event,
	}: {
		event: React.MouseEvent<HTMLButtonElement>;
	}) => {
		if (isProcessing || !onClick) return;
		event.preventDefault();
		event.stopPropagation();
		onClick();
	};

	return (
		<button
			className={cn(
				"group focus-visible:ring-primary flex w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-5 py-8 text-center transition-colors outline-none focus-visible:ring-2",
				isDragOver
					? "border-primary bg-primary/10"
					: "border-border bg-foreground/[0.03] hover:border-foreground/25 hover:bg-foreground/[0.05]",
			)}
			type="button"
			data-media-empty
			disabled={isProcessing || !onClick}
			onClick={(event) => handleClick({ event })}
		>
			<span
				className={cn(
					"flex size-10 items-center justify-center rounded-xl border transition-transform duration-200",
					isDragOver
						? "border-primary/35 bg-primary/15 text-primary -translate-y-0.5"
						: "border-primary/20 bg-primary/10 text-primary motion-safe:group-hover:-translate-y-0.5",
				)}
			>
				<HugeiconsIcon icon={Upload04Icon} className="size-5" aria-hidden="true" />
			</span>

			{isProcessing ? (
				<p className="text-muted-foreground text-xs tabular-nums">{progress}%</p>
			) : (
				<div className="flex flex-col items-center gap-1">
					<p className={cn("text-xs font-medium", isDragOver ? "text-foreground" : "text-foreground/90")} data-empty-line>
						{isDragOver ? t("Drop files") : t("Drop media or press ⌘I")}
					</p>
					<p className="text-muted-foreground text-[11px]">{t("Supports MP4, MOV, PNG, MP3…")}</p>
				</div>
			)}

			{isProcessing && (
				<Progress value={progress} className="w-full max-w-xs" />
			)}
		</button>
	);
}
