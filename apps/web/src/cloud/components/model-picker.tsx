"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { smartFilter } from "@/search/smart";

export interface ModelOption {
	id: string;
	title: string;
	detail?: string;
	note?: string;
	provider?: string;
	usd?: number;
	recommended?: boolean;
}

export function ModelPicker({ models, value, onChange, kind }: { models: ModelOption[]; value: string; onChange: (id: string) => void; kind: "image" | "video" }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const list = useRef<HTMLDivElement>(null);
	const listId = useId();
	const picked = models.find((row) => row.id === value);
	const shown = smartFilter({
		items: models,
		query,
		fields: (row) => [row.title, row.detail ?? "", row.note ?? "", t(row.note ?? ""), row.id, row.provider ?? ""],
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
					type="button" variant="outline" size="sm" role="combobox"
					aria-label={t("Model")} aria-expanded={open} aria-controls={open ? listId : undefined}
					data-video-field={kind === "video" ? "model" : undefined}
					data-point-field="model" data-point-models={models.length}
					className="h-8 w-full min-w-0 justify-between text-xs"
				>
					<span className="truncate">{picked?.title ?? t("Select model")}</span>
					<HugeiconsIcon icon={ArrowDown01Icon} className="size-3.5" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start" className="flex w-[max(var(--radix-popover-trigger-width),min(20rem,80vw))] flex-col gap-1.5 overflow-hidden p-2"
				onKeyDown={move}
			>
				<Input
					type="search" value={query} onChange={(event) => setQuery(event.target.value)}
					placeholder={t("Search models")} aria-label={t("Search models")} className="h-8 text-xs"
					onKeyDown={(event) => { if (event.key === "Enter" && shown.length === 1) { event.preventDefault(); choose(shown[0].id); } }}
				/>
				<div id={listId} ref={list} role="listbox" aria-label={t("Model")} className="max-h-[min(19rem,45vh)] overflow-y-auto">
					{shown.map((row) => (
						<button
							key={row.id} type="button" role="option" aria-selected={row.id === value}
							data-video-model={kind === "video" ? row.id : undefined} data-point-model={kind === "image" ? row.id : undefined}
							data-model-row={row.provider} data-model-usd={row.usd ?? ""}
							className="hover:bg-accent focus-visible:bg-accent flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left outline-none"
							onClick={() => choose(row.id)}
						>
							<span className="min-w-0 grow">
								<span className="block text-xs font-medium">{row.title}</span>
								{row.detail && <span className="text-muted-foreground block text-[11px]">{row.detail}</span>}
								{row.note && <span className="text-muted-foreground mt-0.5 block text-[11px] leading-snug">{t(row.note)}</span>}
							</span>
							{row.id === value ? <HugeiconsIcon icon={Tick02Icon} className="text-primary size-3.5 shrink-0" /> :
								row.recommended && <span className="text-primary shrink-0 text-[10px]">{t("Recommended")}</span>}
						</button>
					))}
					{!shown.length && <p className="text-muted-foreground px-2 py-3 text-xs">{t(models.length ? "No matching models" : "Models are loading…")}</p>}
				</div>
			</PopoverContent>
		</Popover>
	);
}
