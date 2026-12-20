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
				"group focus-visible:ring-ring flex min-h-[11rem] w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-5 py-8 text-center outline-none transition-colors duration-[var(--gz-dur-fast)] ease-[var(--gz-ease-out)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
				isDragOver
					? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)]"
					: "border-[var(--gz-line)] bg-[var(--gz-s2)] hover:border-[var(--gz-input-border-hover)] hover:bg-[var(--gz-hover)]",
			)}
			type="button"
			data-media-empty
			data-gz-empty=""
			disabled={isProcessing || !onClick}
			onClick={(event) => handleClick({ event })}
		>
			<span
				className={cn(
					"flex size-10 items-center justify-center rounded-xl border transition-transform duration-[var(--gz-dur-fast)] ease-[var(--gz-ease-out)] motion-reduce:transition-none motion-reduce:translate-y-0 [[data-gz-motion=reduced]_&]:transition-none [[data-gz-motion=reduced]_&]:translate-y-0 [[data-gz-motion=reduced]_&]:group-hover:translate-y-0",
					isDragOver
						? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-primary motion-safe:-translate-y-0.5"
						: "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-primary motion-safe:group-hover:-translate-y-0.5",
				)}
			>
				<HugeiconsIcon icon={Upload04Icon} className="size-5" aria-hidden="true" />
			</span>

			{isProcessing ? (
				<div className="flex w-full max-w-xs flex-col items-center gap-2">
					<p className="text-muted-foreground text-xs font-medium tabular-nums" data-timecode="">
						{progress}%
					</p>
					<Progress value={progress} className="w-full" />
				</div>
			) : (
				<div className="flex flex-col items-center gap-1.5">
					<p className={cn("text-xs font-medium", isDragOver ? "text-foreground" : "text-foreground/90")} data-empty-line>
						{isDragOver ? t("Drop files") : t("Drop media or press ⌘I")}
					</p>
					<p className="text-muted-foreground text-[11px]">{t("Supports MP4, MOV, PNG, MP3…")}</p>
					{!isDragOver && (
						<span className="border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-primary mt-1 inline-flex items-center rounded-md border px-2.5 py-1 text-[11px] font-medium">
							{t("Import files…")}
						</span>
					)}
				</div>
			)}
		</button>
	);
}
