"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown01Icon, CloudIcon, FlashIcon, Search01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { useChangePulse } from "@/generate/components/value-pulse";
import { smartFilter } from "@/search/smart";
import { cn } from "@/utils/ui";

export interface ModelOption {
	id: string;
	title: string;
	detail?: string;
	note?: string;
	provider?: string;
	usd?: number;
	recommended?: boolean;
	maker?: string;
	priceLabel?: string;
}

export function providerBadgeLabel(provider: string | undefined, t: ReturnType<typeof useT>): string {
	if (provider === "wavespeed") return "WaveSpeed";
	if (provider === "modal") return "Modal";
	if (provider === "own") return t("On this Mac");
	return "";
}

function splitModelMeta(row: ModelOption): { maker: string; price: string } {
	if (row.maker !== undefined || row.priceLabel !== undefined) {
		return { maker: row.maker ?? "", price: row.priceLabel ?? "" };
	}
	const detail = row.detail?.trim() ?? "";
	if (!detail) return { maker: "", price: "" };
	const parts = detail.split(" · ").map((part) => part.trim()).filter(Boolean);
	if (parts.length >= 2) {
		const last = parts[parts.length - 1];
		if (/[$€£]/.test(last)) return { maker: parts.slice(0, -1).join(" · "), price: last };
	}
	if (/^[$€£]/.test(detail)) return { maker: "", price: detail };
	return { maker: detail, price: "" };
}

export function ModelPicker({
	models,
	value,
	onChange,
	kind,
}: {
	models: ModelOption[];
	value?: string;
	onChange: (id: string) => void;
	kind: "image" | "video";
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const list = useRef<HTMLDivElement>(null);
	const listId = useId();
	const picked = models.find((row) => row.id === value);
	const pickedMeta = picked ? splitModelMeta(picked) : { maker: "", price: "" };
	const pickedProvider = picked ? providerBadgeLabel(picked.provider, t) : "";
	const selectionPulse = useChangePulse(picked ? `${picked.id}|${pickedMeta.price}` : "");
	const shown = smartFilter({
		items: models,
		query,
		fields: (row) => [
			row.title,
			row.maker ?? "",
			row.detail ?? "",
			row.note ?? "",
			t(row.note ?? ""),
			row.id,
			row.provider ?? "",
		],
	});
	const choose = (id: string) => {
		onChange(id);
		setOpen(false);
	};
	const move = (event: KeyboardEvent) => {
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		const options = Array.from(list.current?.querySelectorAll<HTMLButtonElement>("[role=option]") ?? []);
		if (!options.length) return;
		event.preventDefault();
		const index = options.findIndex((option) => option === option.ownerDocument.activeElement);
		const next = event.key === "ArrowDown"
			? Math.min(options.length - 1, index + 1)
			: index <= 0 ? options.length - 1 : index - 1;
		options[next]?.focus();
	};
	return (
		<Popover open={open} onOpenChange={(active) => { setOpen(active); if (active) setQuery(""); }}>
			<PopoverTrigger asChild>
				<Button
					type="button"
					variant="outline"
					size="sm"
					role="combobox"
					aria-label={t("Model")}
					aria-expanded={open}
					aria-controls={open ? listId : undefined}
					data-video-field={kind === "video" ? "model" : undefined}
					data-point-field="model"
					data-point-models={models.length}
					className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] hover:border-[var(--gz-ai-border)] hover:bg-accent/60 h-auto min-h-10 w-full min-w-0 justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left shadow-2xs transition-colors motion-reduce:transition-none"
				>
					<span key={selectionPulse} className={cn("flex min-w-0 flex-1 flex-col gap-0.5", selectionPulse > 0 && "gz-value-pulse")}>
						<span className="text-foreground line-clamp-2 text-xs leading-snug font-semibold whitespace-normal">
							{picked?.title ?? t("Select model")}
						</span>
						{(pickedProvider || pickedMeta.maker) && (
							<span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] leading-tight">
								{pickedProvider && (
									<span
										className={cn(
											"inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-medium",
											picked?.provider === "wavespeed"
												? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive"
												: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]",
										)}
										data-model-provider={picked?.provider}
									>
										<HugeiconsIcon icon={picked?.provider === "wavespeed" ? FlashIcon : CloudIcon} className="!size-2.5 shrink-0" />
										{pickedProvider}
									</span>
								)}
								{pickedMeta.maker && <span className="truncate">{pickedMeta.maker}</span>}
							</span>
						)}
					</span>
					<span className="flex shrink-0 items-center gap-1.5">
						{pickedMeta.price && (
							<span
								key={`p-${selectionPulse}`}
								className={cn(
									"border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground rounded-md border px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
									selectionPulse > 0 && "gz-value-pulse",
								)}
								data-model-price-badge
							>
								{pickedMeta.price}
							</span>
						)}
						<HugeiconsIcon
							icon={ArrowDown01Icon}
							className={cn("text-muted-foreground size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")}
						/>
					</span>
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				collisionPadding={8}
				className="border-border/80 flex w-[max(var(--radix-popover-trigger-width),min(22rem,84vw))] flex-col gap-2 overflow-hidden rounded-xl p-2 shadow-xl"
				onKeyDown={move}
			>
				<div className="relative">
					<HugeiconsIcon icon={Search01Icon} className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
					<Input
						type="search"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={t("Search models")}
						aria-label={t("Search models")}
						className="h-8 rounded-lg pl-8 text-xs"
						onKeyDown={(event) => { if (event.key === "Enter" && shown.length === 1) { event.preventDefault(); choose(shown[0].id); } }}
					/>
				</div>
				<div id={listId} ref={list} role="listbox" aria-label={t("Model")} className="max-h-[min(21rem,48vh)] space-y-1 overflow-y-auto pr-0.5">
					{shown.map((row) => {
						const meta = splitModelMeta(row);
						const provider = providerBadgeLabel(row.provider, t);
						const selected = row.id === value;
						return (
							<button
								key={row.id}
								type="button"
								role="option"
								aria-selected={selected}
								data-video-model={kind === "video" ? row.id : undefined}
								data-point-model={kind === "image" ? row.id : undefined}
								data-model-row={row.provider}
								data-model-usd={row.usd ?? ""}
								className={cn(
									"flex w-full cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none",
									selected
										? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]"
										: "hover:bg-accent/80 focus-visible:bg-accent border-transparent",
								)}
								onClick={() => choose(row.id)}
							>
								<span className="min-w-0 flex-1">
									<span className="flex min-w-0 flex-wrap items-center gap-1.5">
										<span className="text-foreground text-xs leading-snug font-semibold [overflow-wrap:anywhere]">{row.title}</span>
										{row.recommended && (
											<span className="shrink-0 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]">
												{t("Recommended")}
											</span>
										)}
									</span>
									{(provider || meta.maker) && (
										<span className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
											{provider && (
												<span
													className={cn(
														"inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 py-px text-[10px] font-medium",
														row.provider === "wavespeed"
															? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive"
															: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]",
													)}
												>
													{provider}
												</span>
											)}
											{meta.maker && <span className="truncate">{meta.maker}</span>}
										</span>
									)}
									{row.note && (
										<span className="text-muted-foreground mt-1 line-clamp-2 text-[11px] leading-snug">
											{t(row.note)}
										</span>
									)}
								</span>
								<span className="flex shrink-0 flex-col items-end gap-1">
									{meta.price && (
										<span className="bg-[var(--gz-well,var(--accent))] text-foreground/90 rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums">
											{meta.price}
										</span>
									)}
									{selected && <HugeiconsIcon icon={Tick02Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />}
								</span>
							</button>
						);
					})}
					{!shown.length && (
						<p className="text-muted-foreground px-2.5 py-4 text-center text-xs">
							{t(models.length ? "No matching models" : "Models are loading…")}
						</p>
					)}
				</div>
			</PopoverContent>
		</Popover>
	);
}
